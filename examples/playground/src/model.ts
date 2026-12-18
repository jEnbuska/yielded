// The pipeline the playground shows as code, and how it is run: with the real
// `Yielded`, and every callback wrapped so that its calls are written down.
import { Yielded } from "@jenbuska/yielded";
import { sleep, type Fn, type FnKind } from "./functions";

export type OperatorName =
  | "map"
  | "filter"
  | "tap"
  | "takeWhile"
  | "flatMap"
  | "mapPairwise"
  | "batch"
  | "take"
  | "drop"
  | "dropLast"
  | "flat"
  | "compose";
export type Order = "many-per-step" | "one-per-step" | "unordered";
export const orders: Order[] = ["many-per-step", "one-per-step", "unordered"];

/** One line of the pipeline: an operator, and what it is given. */
export type Step = {
  id: string;
  operator: OperatorName;
  /** The name of its function. */
  fn?: string;
  /** Of `take`, `drop` and `dropLast`. */
  count?: number;
  /** Of `compose`. */
  steps?: Step[];
  concurrent?: number;
  order?: Order | "";
};

export const sources = {
  ids: "numbers from 1",
  pairs: "pairs of numbers",
  slowIds: "numbers from 1, 15 ms apart (an async source)",
};
export type SourceName = keyof typeof sources;
export const resolvers = [
  "toArray",
  "first",
  "last",
  "count",
  "toSet",
  "toReversed",
  "consume",
] as const;

export type Pipeline = {
  source: SourceName;
  size: number;
  steps: Step[];
  concurrent: number;
  order: Order | "";
  resolver: (typeof resolvers)[number];
};

/** The kinds of function each operator takes. */
export const accepts: Record<OperatorName, FnKind[]> = {
  map: ["mapper", "predicate", "flatMapper"],
  tap: ["mapper", "predicate"],
  filter: ["predicate"],
  takeWhile: ["predicate"],
  flatMap: ["flatMapper"],
  mapPairwise: ["pairwise"],
  batch: ["batcher"],
  take: [],
  drop: [],
  dropLast: [],
  flat: [],
  compose: [],
};
/**
 * Whether an operator takes a function. `takeWhile` doesn't await its
 * predicate, so it takes no async one: a Promise would always be truthy.
 */
export const takes = (operator: OperatorName, fn: Fn) =>
  accepts[operator].includes(fn.kind) &&
  !(fn.isAsync && operator === "takeWhile");
/** The operator a function gets when it's dropped into the pipeline. */
const operatorOf: Record<FnKind, OperatorName> = {
  mapper: "map",
  predicate: "filter",
  flatMapper: "flatMap",
  pairwise: "mapPairwise",
  batcher: "batch",
};

let nextId = Date.now();
export const newId = () => `s${nextId++}`;

export const stepOfFn = (fn: Fn): Step => ({
  id: newId(),
  operator: operatorOf[fn.kind],
  fn: fn.name,
});
export const stepOfOperator = (operator: OperatorName): Step => ({
  id: newId(),
  operator,
  ...(operator === "compose" ? { steps: [], concurrent: 2, order: "" } : {}),
  ...(accepts[operator].length === 0 && operator !== "flat"
    ? { count: 2 }
    : {}),
});

/** The `concurrent` option as it is written. */
const concurrentCode = (count = 1, order: Order | "" = "") =>
  order ? `[${count}, "${order}"]` : `${count}`;
const concurrentOf = (count = 1, order: Order | "" = "") =>
  order ? ([count, order] as const) : count;

/** A step as the code it stands for, on one line. */
function stepCode(step: Step): string {
  const { operator, fn, count } = step;
  if (operator === "compose") {
    return `compose(…, { concurrent: ${concurrentCode(step.concurrent, step.order)} })`;
  }
  return `${operator}(${fn ?? (operator === "flat" ? "" : count)})`;
}

// --- Changing the tree of steps ---

const mapSteps = (steps: Step[], change: (step: Step) => Step): Step[] =>
  steps.map((step) =>
    change(
      step.steps ? { ...step, steps: mapSteps(step.steps, change) } : step,
    ),
  );
export const updateStep = (steps: Step[], id: string, patch: Partial<Step>) =>
  mapSteps(steps, (step) => (step.id === id ? { ...step, ...patch } : step));
export const findStep = (steps: Step[], id: string): Step | undefined => {
  for (const step of steps) {
    const found = step.id === id ? step : findStep(step.steps ?? [], id);
    if (found) return found;
  }
  return undefined;
};
export const removeStep = (steps: Step[], id: string): Step[] =>
  steps
    .filter((step) => step.id !== id)
    .map((step) =>
      step.steps ? { ...step, steps: removeStep(step.steps, id) } : step,
    );
/** Puts `step` at `index` of the steps of `parent`, or of the pipeline. */
export const insertStep = (
  steps: Step[],
  parent: string | null,
  index: number,
  step: Step,
): Step[] => {
  if (parent === null) return steps.toSpliced(index, 0, step);
  return mapSteps(steps, (one) =>
    one.id === parent
      ? { ...one, steps: (one.steps ?? []).toSpliced(index, 0, step) }
      : one,
  );
};

// --- Running it ---

/** One call of a callback, or one read of the source, or one item given. */
export type Call = {
  lane: string;
  item: unknown;
  /** Milliseconds from the start of the run. */
  start: number;
  end: number;
  /** Its place among everything that happened, for when time says little. */
  startSeq: number;
  endSeq: number;
  isSync: boolean;
  isRunning: boolean;
  failed: boolean;
  /** What it passed on, to find where each of those went next. */
  outputs: unknown[];
};
type Lane = {
  id: string;
  label: string;
  /** How many `compose` it is in. */
  depth: number;
  /** The option of the `compose` it is in. */
  inside?: string;
};
export type Run = {
  lanes: Lane[];
  calls: Call[];
  duration: number;
  seqEnd: number;
  result?: { value: unknown };
  error?: unknown;
};

type ILoose = (source: unknown, ...rest: unknown[]) => IPipelineResult;
type IPipelineResult = {
  next(): Promise<IteratorResult<unknown, undefined>>;
  return(): Promise<IteratorResult<unknown, undefined>>;
};
const run = Yielded as unknown as ILoose;
const operators = Yielded as unknown as Record<
  string,
  (...args: unknown[]) => unknown
>;

const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  typeof (value as PromiseLike<unknown> | null)?.then === "function";

/** What a call passed on to the next operator. */
const outputsOf = (
  operator: OperatorName,
  item: unknown,
  value: unknown,
): unknown[] => {
  if (operator === "map" || operator === "mapPairwise") return [value];
  if (operator === "tap") return [item];
  if (operator === "filter" || operator === "takeWhile") {
    return value ? [item] : [];
  }
  if (operator === "flatMap" && Array.isArray(value)) return value;
  return [];
};

/**
 * Runs the pipeline to its end and gives what happened in it. `signal` stops
 * it, for when another run takes its place.
 */
export async function runPipeline(
  pipeline: Pipeline,
  fns: Map<string, Fn>,
  signal: AbortSignal,
): Promise<Run> {
  const lanes: Lane[] = [{ id: "source", label: pipeline.source, depth: 0 }];
  const calls: Call[] = [];
  const began = performance.now();
  let seq = 0;

  const begin = (lane: string, item: unknown): Call => {
    const call: Call = {
      lane,
      item,
      start: performance.now() - began,
      end: 0,
      startSeq: seq++,
      endSeq: 0,
      isSync: true,
      isRunning: true,
      failed: false,
      outputs: [],
    };
    calls.push(call);
    return call;
  };
  const finish = (call: Call, outputs: unknown[], failed = false) => {
    call.end = performance.now() - began;
    call.endSeq = seq++;
    call.isRunning = false;
    call.failed = failed;
    call.outputs = outputs;
  };
  const instant = (lane: string, item: unknown, outputs: unknown[]) =>
    finish(begin(lane, item), outputs);

  /** The function of a step, with each call written down. */
  const recorded = (step: Step, fn: Fn) => {
    const { operator } = step;
    // `mapPairwise` and `batch` are asked about the item that just came.
    const itemAt = operator === "mapPairwise" || operator === "batch" ? 1 : 0;
    return (...args: unknown[]) => {
      const item = args[itemAt];
      const call = begin(step.id, item);
      let value: unknown;
      try {
        value = fn.call(...args);
      } catch (error) {
        finish(call, [], true);
        throw error;
      }
      if (!isThenable(value)) {
        finish(call, outputsOf(operator, item, value));
        return value;
      }
      call.isSync = false;
      // The runner awaits it, so what goes on is what it resolves to.
      value.then(
        (answer) => finish(call, outputsOf(operator, item, answer)),
        () => finish(call, [], true),
      );
      return value;
    };
  };

  const build = (steps: Step[], depth: number, inside?: string): unknown[] =>
    steps.map((step) => {
      const { operator } = step;
      if (operator === "compose") {
        const option = concurrentCode(step.concurrent, step.order);
        return operators.compose!(
          ...build(step.steps ?? [], depth + 1, `compose, ${option}`),
          { concurrent: concurrentOf(step.concurrent, step.order) },
        );
      }
      let created: unknown;
      if (accepts[operator].length > 0) {
        const fn = fns.get(step.fn ?? "");
        if (!fn) throw new Error(`There is no function named ${step.fn}`);
        lanes.push({ id: step.id, label: stepCode(step), depth, inside });
        created = operators[operator]!(recorded(step, fn));
      } else {
        created = operators[operator]!(
          ...(operator === "flat" ? [] : [step.count]),
        );
      }
      return created;
    });

  const numbers = Array.from({ length: pipeline.size }, (_, n) => n + 1);
  const items =
    pipeline.source === "pairs"
      ? numbers.map((n) => [n * 2 - 1, n * 2])
      : numbers;
  function* syncSource() {
    for (const item of items) {
      instant("source", item, [item]);
      yield item;
    }
  }
  async function* asyncSource() {
    for (const item of items) {
      const call = begin("source", item);
      call.isSync = false;
      await sleep(15);
      finish(call, [item]);
      yield item;
    }
  }

  const finished = (rest: Pick<Run, "result" | "error">): Run => {
    const duration = performance.now() - began;
    // One that is still running, such as a Promise nobody awaited.
    for (const call of calls) {
      if (call.isRunning) Object.assign(call, { end: duration, endSeq: seq });
    }
    return { lanes, calls, duration, seqEnd: seq, ...rest };
  };

  try {
    const built = build(pipeline.steps, 0);
    lanes.push({ id: "result", label: `${pipeline.resolver}()`, depth: 0 });
    const result = run(
      pipeline.source === "slowIds" ? asyncSource() : syncSource(),
      ...built,
      {
        concurrent: concurrentOf(pipeline.concurrent, pipeline.order),
        signal,
      },
    );
    // The same pipeline, with each item it gives written down.
    const watched = Object.assign(
      Object.create(Object.getPrototypeOf(result)),
      {
        async next() {
          const input = await result.next();
          if (!input.done) instant("result", input.value, []);
          return input;
        },
        return: () => result.return(),
      },
    ) as Record<string, () => Promise<unknown>>;
    const value = await watched[pipeline.resolver]!();
    return finished({ result: { value } });
  } catch (error) {
    return finished({ error });
  }
}
