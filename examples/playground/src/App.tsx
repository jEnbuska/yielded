import { useEffect, useMemo, useState, type DragEvent } from "react";
import {
  compile,
  kindLabels,
  loadCustomFns,
  presetFns,
  saveCustomFns,
  type Fn,
  type FnKind,
} from "./functions";
import {
  accepts,
  takes,
  findStep,
  insertStep,
  newId,
  orders,
  removeStep,
  resolvers,
  runPipeline,
  sources,
  stepOfFn,
  stepOfOperator,
  updateStep,
  type OperatorName,
  type Order,
  type Pipeline,
  type Run,
  type SourceName,
  type Step,
} from "./model";
import { Timeline, type Axis } from "./Timeline";

/** What is being dragged: something new from the palette, or a line. */
type IDragged = { fn: string } | { operator: OperatorName } | { move: string };
let dragged: IDragged | undefined;

const fnStep = (operator: OperatorName, fn: string): Step => ({
  id: newId(),
  operator,
  fn,
});
const composeStep = (
  concurrent: number,
  order: Order | "",
  steps: Step[],
): Step => ({ id: newId(), operator: "compose", concurrent, order, steps });

const base = {
  source: "ids",
  size: 6,
  concurrent: 1,
  order: "",
  resolver: "toArray",
} as const;
/** An example of docs/concurrency-decisions.md: check, fetch, save. */
const traced = (
  size: number,
  concurrent: number,
  fetches: number,
  save = "save",
): Pipeline => ({
  ...base,
  size,
  concurrent,
  steps: [
    fnStep("filter", "check"),
    composeStep(fetches, "", [fnStep("map", "fetch")]),
    fnStep("map", save),
  ],
});
const examples: Record<string, () => Pipeline> = {
  "Filter, fetch 2 at once, enrich": () => ({
    ...base,
    concurrent: 2,
    steps: [
      fnStep("filter", "checkIsExistingUserId"),
      composeStep(2, "", [fnStep("map", "fetchUser")]),
      fnStep("map", "enrichUserDetails"),
    ],
  }),
  "Decisions: concurrent 2": () => traced(6, 2, 4),
  "Decisions: concurrent 3": () => traced(6, 3, 4),
  "Decisions: concurrent 4, and 9 items": () => traced(9, 4, 4),
  "Decisions: concurrent 2, and a slow save": () => traced(6, 2, 4, "slowSave"),
  "Decisions: concurrent 3, and a slow save": () => traced(6, 3, 4, "slowSave"),
  "Only sync operators": () => ({
    ...base,
    size: 8,
    steps: [
      fnStep("filter", "isOdd"),
      fnStep("map", "double"),
      { id: newId(), operator: "take", count: 3 },
    ],
  }),
  "Unordered: the quickest comes out first": () => ({
    ...base,
    concurrent: 3,
    order: "unordered",
    steps: [fnStep("map", "slowerForSmall"), fnStep("map", "double")],
  }),
  "Many per step: 3 at once, in order": () => ({
    ...base,
    concurrent: 3,
    steps: [fnStep("map", "slowerForSmall"), fnStep("filter", "isOnline")],
  }),
  // A count above 1 needs more than one runner around it, in an order
  // other than "unordered": `Yielded(…)` throws otherwise.
  "A composed operator in another: 2 inside 3": () => ({
    ...base,
    size: 12,
    concurrent: 2,
    steps: [
      composeStep(3, "", [composeStep(2, "", [fnStep("map", "slowDouble")])]),
    ],
  }),
  "take(2) stops the source early": () => ({
    ...base,
    source: "slowIds",
    steps: [
      fnStep("map", "quickSquare"),
      { id: newId(), operator: "take", count: 2 },
    ],
  }),
  "An error in the middle": () => ({
    ...base,
    concurrent: 2,
    steps: [fnStep("map", "failingFetch"), fnStep("map", "double")],
  }),
};

const pipelineKey = "yielded-playground-pipeline";
function loadPipeline(): Pipeline {
  try {
    const stored = localStorage.getItem(pipelineKey);
    if (stored) return JSON.parse(stored) as Pipeline;
  } catch {
    // What is stored can't be read: start from the first example.
  }
  return Object.values(examples)[0]!();
}

export default function App() {
  const [pipeline, setPipeline] = useState(loadPipeline);
  const [customFns, setCustomFns] = useState(loadCustomFns);
  const [run, setRun] = useState<Run>();
  const [isRunning, setIsRunning] = useState(false);
  const [runCount, setRunCount] = useState(0);
  const [axis, setAxis] = useState<Axis | "auto">("auto");
  const [isDragging, setIsDragging] = useState(false);

  const fns = useMemo(() => [...presetFns, ...customFns], [customFns]);
  const byName = useMemo(() => new Map(fns.map((fn) => [fn.name, fn])), [fns]);

  useEffect(() => {
    localStorage.setItem(pipelineKey, JSON.stringify(pipeline));
    const controller = new AbortController();
    // A moment later, so that a number being typed doesn't start five runs.
    const starting = setTimeout(async () => {
      setIsRunning(true);
      const tooLong = setTimeout(
        () => controller.abort(new Error("It didn't finish in 10 seconds")),
        10_000,
      );
      const finished = await runPipeline(pipeline, byName, controller.signal);
      clearTimeout(tooLong);
      // Another run has taken its place.
      if (controller.signal.reason === "replaced") return;
      setRun(finished);
      setIsRunning(false);
    }, 200);
    return () => {
      clearTimeout(starting);
      controller.abort("replaced");
    };
  }, [pipeline, byName, runCount]);

  const setSteps = (change: (steps: Step[]) => Step[]) =>
    setPipeline((current) => ({ ...current, steps: change(current.steps) }));
  const patchStep = (id: string, patch: Partial<Step>) =>
    setSteps((steps) => updateStep(steps, id, patch));

  /** Puts what is dragged at `index` of `parent`, or of the pipeline. */
  const drop = (parent: string | null, index: number) => {
    const what = dragged;
    dragged = undefined;
    setIsDragging(false);
    if (!what) return;
    setSteps((steps) => {
      if ("fn" in what) {
        const fn = byName.get(what.fn);
        return fn ? insertStep(steps, parent, index, stepOfFn(fn)) : steps;
      }
      if ("operator" in what) {
        return insertStep(steps, parent, index, stepOfOperator(what.operator));
      }
      const moved = findStep(steps, what.move);
      // A compose can't go into itself.
      if (!moved || (parent && findStep([moved], parent))) return steps;
      const siblings = parent ? findStep(steps, parent)!.steps! : steps;
      const from = siblings.findIndex(({ id }) => id === moved.id);
      const at = from !== -1 && from < index ? index - 1 : index;
      return insertStep(removeStep(steps, moved.id), parent, at, moved);
    });
  };
  const startDrag = (what: IDragged) => (event: DragEvent) => {
    dragged = what;
    event.dataTransfer.setData("text/plain", JSON.stringify(what));
    event.dataTransfer.effectAllowed = "move";
    event.stopPropagation();
    // After the browser has taken its picture of what is dragged.
    setTimeout(() => setIsDragging(true));
  };
  const endDrag = () => {
    dragged = undefined;
    setIsDragging(false);
  };

  const addFn = (fn: Fn) => {
    const others = customFns.filter(({ name }) => name !== fn.name);
    setCustomFns([...others, fn]);
    saveCustomFns([...others, fn]);
  };
  const removeFn = (name: string) => {
    const others = customFns.filter((fn) => fn.name !== name);
    setCustomFns(others);
    saveCustomFns(others);
  };

  const hasAsync = run?.calls.some(({ isSync }) => !isSync) ?? true;
  const shownAxis = axis === "auto" ? (hasAsync ? "time" : "order") : axis;

  return (
    <div className={isDragging ? "app dragging" : "app"}>
      <header>
        <h1>Yielded playground</h1>
        <select
          value=""
          onChange={(event) => setPipeline(examples[event.target.value]!())}
        >
          <option value="" disabled>
            Load an example…
          </option>
          {Object.keys(examples).map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
        <button onClick={() => setRunCount((count) => count + 1)}>
          Run again
        </button>
        <label>
          Across:{" "}
          <select
            value={axis}
            onChange={(event) => setAxis(event.target.value as Axis | "auto")}
          >
            <option value="auto">time, or order when nothing is async</option>
            <option value="time">time</option>
            <option value="order">order of what happened</option>
          </select>
        </label>
      </header>

      <main>
        <Palette
          fns={fns}
          startDrag={startDrag}
          endDrag={endDrag}
          onAdd={(what) => {
            dragged = what;
            drop(null, pipeline.steps.length);
          }}
          onAddFn={addFn}
          onRemoveFn={removeFn}
        />

        <section className="code">
          <div className="line">
            <span className="fn-name">Yielded</span>(
          </div>
          <div className="line indent">
            <select
              className="inline"
              value={pipeline.source}
              onChange={(event) =>
                setPipeline({
                  ...pipeline,
                  source: event.target.value as SourceName,
                })
              }
            >
              {Object.keys(sources).map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
            ,
            <span className="comment">
              {" // "}
              <NumberInput
                value={pipeline.size}
                min={0}
                max={30}
                onChange={(size) => setPipeline({ ...pipeline, size })}
              />{" "}
              {sources[pipeline.source]}
            </span>
          </div>
          <Steps
            steps={pipeline.steps}
            parent={null}
            fns={fns}
            drop={drop}
            patch={patchStep}
            remove={(id) => setSteps((steps) => removeStep(steps, id))}
            startDrag={startDrag}
            endDrag={endDrag}
          />
          <div className="line indent">
            <Concurrent
              count={pipeline.concurrent}
              order={pipeline.order}
              onChange={(concurrent, order) =>
                setPipeline({ ...pipeline, concurrent, order })
              }
            />
          </div>
          <div className="line">
            ).
            <select
              className="inline"
              value={pipeline.resolver}
              onChange={(event) =>
                setPipeline({
                  ...pipeline,
                  resolver: event.target.value as Pipeline["resolver"],
                })
              }
            >
              {resolvers.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
            ();
          </div>
          <Outcome run={run} isRunning={isRunning} />
        </section>
      </main>

      {run && <Timeline run={run} pipeline={pipeline} axis={shownAxis} />}
    </div>
  );
}

function Outcome({ run, isRunning }: { run?: Run; isRunning: boolean }) {
  if (!run) return <div className="outcome comment">// running…</div>;
  const text = run.result
    ? `// => ${JSON.stringify(
        run.result.value instanceof Set
          ? [...run.result.value]
          : run.result.value,
        (_, value: unknown) => (value instanceof Promise ? "Promise" : value),
      )}`
    : `// ${run.error instanceof Error ? `${run.error.name}: ${run.error.message}` : `threw ${String(run.error)}`}`;
  return (
    <div className={run.result ? "outcome comment" : "outcome error"}>
      {text}
      <span className="comment">
        {"  "}
        {isRunning ? "(running again…)" : `(${run.duration.toFixed(0)} ms)`}
      </span>
    </div>
  );
}

function NumberInput(props: {
  value: number;
  min: number;
  max: number;
  onChange(value: number): void;
}) {
  const { value, min, max, onChange } = props;
  return (
    <input
      className="inline number"
      type="number"
      value={value}
      min={min}
      max={max}
      onChange={(event) => {
        const next = Math.round(Number(event.target.value));
        if (Number.isFinite(next)) onChange(Math.min(max, Math.max(min, next)));
      }}
    />
  );
}

/** The `{ concurrent }` option: a count, and an order if one is chosen. */
function Concurrent(props: {
  count: number;
  order: Order | "";
  onChange(count: number, order: Order | ""): void;
}) {
  const { count, order, onChange } = props;
  const select = (
    <select
      className={order ? "inline string" : "inline comment"}
      value={order}
      title="The order the items go on in"
      onChange={(event) => onChange(count, event.target.value as Order | "")}
    >
      <option value="">{order ? "(no order)" : "// + order"}</option>
      {orders.map((name) => (
        <option key={name} value={name}>{`"${name}"`}</option>
      ))}
    </select>
  );
  const number = (
    <NumberInput
      value={count}
      min={1}
      max={50}
      onChange={(next) => onChange(next, order)}
    />
  );
  return order ? (
    <span>
      {"{ concurrent: ["}
      {number}
      {", "}
      {select}
      {"] },"}
    </span>
  ) : (
    <span>
      {"{ concurrent: "}
      {number}
      {" },"}
      <span className="after">{select}</span>
    </span>
  );
}

type IStepsProps = {
  steps: Step[];
  parent: string | null;
  fns: Fn[];
  drop(parent: string | null, index: number): void;
  patch(id: string, patch: Partial<Step>): void;
  remove(id: string): void;
  startDrag(what: IDragged): (event: DragEvent) => void;
  endDrag(): void;
};

/** A place between two lines where something can be dropped. */
function Slot(props: { onDrop(): void; isLast: boolean }) {
  const [isOver, setIsOver] = useState(false);
  return (
    <div
      className={`slot${isOver ? " over" : ""}${props.isLast ? " last" : ""}`}
      onDragOver={(event) => {
        event.preventDefault();
        event.stopPropagation();
        setIsOver(true);
      }}
      onDragLeave={() => setIsOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        event.stopPropagation();
        setIsOver(false);
        props.onDrop();
      }}
    >
      {props.isLast && <span>drop a function or an operator here</span>}
    </div>
  );
}

function Steps(props: IStepsProps) {
  const { steps, parent, drop } = props;
  return (
    <div className="steps">
      {steps.map((step, index) => (
        <div key={step.id}>
          <Slot onDrop={() => drop(parent, index)} isLast={false} />
          <StepLine {...props} step={step} />
        </div>
      ))}
      <Slot onDrop={() => drop(parent, steps.length)} isLast />
    </div>
  );
}

function StepLine(props: IStepsProps & { step: Step }) {
  const { step, fns, patch, remove, startDrag, endDrag } = props;
  const { operator } = step;
  const drag = {
    draggable: true,
    onDragStart: startDrag({ move: step.id }),
    onDragEnd: endDrag,
  };
  const removeButton = (
    <button className="remove" title="Remove" onClick={() => remove(step.id)}>
      ×
    </button>
  );

  if (operator === "compose") {
    return (
      <div className="block" {...drag}>
        <div className="line">
          <span className="grip">⠿</span>
          <span className="fn-name">Yielded.compose</span>({removeButton}
        </div>
        <Steps {...props} steps={step.steps ?? []} parent={step.id} />
        <div className="line indent">
          <Concurrent
            count={step.concurrent ?? 1}
            order={step.order ?? ""}
            onChange={(concurrent, order) =>
              patch(step.id, { concurrent, order })
            }
          />
        </div>
        <div className="line">),</div>
      </div>
    );
  }

  const kinds = accepts[operator];
  const fn = fns.find(({ name }) => name === step.fn);
  /** The operators that take this line's function, or need none. */
  const alternatives = (Object.keys(accepts) as OperatorName[]).filter((name) =>
    fn ? takes(name, fn) : accepts[name].length === 0 && name !== "compose",
  );
  return (
    <div className="line step" {...drag}>
      <span className="grip">⠿</span>
      <span className="fn-name">Yielded.</span>
      <select
        className="inline fn-name"
        value={operator}
        onChange={(event) => {
          const next = event.target.value as OperatorName;
          patch(step.id, {
            operator: next,
            count: next === "flat" ? undefined : (step.count ?? 2),
          });
        }}
      >
        {alternatives.map((name) => (
          <option key={name}>{name}</option>
        ))}
      </select>
      (
      {kinds.length > 0 ? (
        <select
          className="inline arg"
          value={step.fn}
          title={fn?.code}
          onChange={(event) => patch(step.id, { fn: event.target.value })}
        >
          {kinds.map((kind) => (
            <optgroup key={kind} label={kind}>
              {fns
                .filter((one) => one.kind === kind && takes(operator, one))
                .map(({ name }) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
      ) : (
        operator !== "flat" && (
          <NumberInput
            value={step.count ?? 0}
            min={0}
            max={99}
            onChange={(count) => patch(step.id, { count })}
          />
        )
      )}
      ),
      {removeButton}
    </div>
  );
}

const noFnOperators: OperatorName[] = ["take", "drop", "dropLast", "flat"];

function Palette(props: {
  fns: Fn[];
  startDrag(what: IDragged): (event: DragEvent) => void;
  endDrag(): void;
  onAdd(what: IDragged): void;
  onAddFn(fn: Fn): void;
  onRemoveFn(name: string): void;
}) {
  const { fns, startDrag, endDrag, onAdd, onAddFn, onRemoveFn } = props;
  const chip = (what: IDragged, text: string, className: string) => ({
    className: `chip ${className}`,
    draggable: true,
    onDragStart: startDrag(what),
    onDragEnd: endDrag,
    onClick: () => onAdd(what),
    children: text,
  });
  return (
    <aside className="palette">
      <p className="help">
        Drag a function into the code, or click it to add it at the end. A
        function you add yourself appears here too.
      </p>
      <h2>Operators without a function</h2>
      <div className="chips">
        <span {...chip({ operator: "compose" }, "compose(…)", "structure")} />
        {noFnOperators.map((name) => (
          <span
            key={name}
            {...chip(
              { operator: name },
              `${name}(${name === "flat" ? "" : "n"})`,
              "structure",
            )}
          />
        ))}
      </div>
      {(Object.keys(kindLabels) as FnKind[]).map((kind) => (
        <div key={kind}>
          <h2>{kindLabels[kind]}</h2>
          <div className="chips">
            {fns
              .filter((fn) => fn.kind === kind)
              .map((fn) => (
                <span
                  key={fn.name}
                  title={`${fn.name} = ${fn.code}`}
                  {...chip(
                    { fn: fn.name },
                    fn.name,
                    fn.isAsync ? "async" : "sync",
                  )}
                >
                  {fn.name}
                  {fn.isAsync && <small> async</small>}
                  {fn.isCustom && (
                    <button
                      className="remove"
                      title="Remove this function"
                      onClick={(event) => {
                        event.stopPropagation();
                        onRemoveFn(fn.name);
                      }}
                    >
                      ×
                    </button>
                  )}
                </span>
              ))}
          </div>
        </div>
      ))}
      <AddFn onAdd={onAddFn} taken={fns.filter((fn) => !fn.isCustom)} />
    </aside>
  );
}

const starters: Record<FnKind, string> = {
  mapper: "(n, index) => num(n) * 3",
  predicate: "(n, index) => num(n) % 3 === 0",
  flatMapper: "(n, index) => [n, num(n) * 100]",
  pairwise: "(previous, next) => num(previous) * num(next)",
  batcher: "(group, next, index) => group.length < 4",
};

function AddFn(props: { onAdd(fn: Fn): void; taken: Fn[] }) {
  const [name, setName] = useState("triple");
  const [kind, setKind] = useState<FnKind>("mapper");
  const [code, setCode] = useState(starters.mapper);
  const [error, setError] = useState("");
  const add = () => {
    try {
      if (props.taken.some((fn) => fn.name === name)) {
        throw new TypeError(`${name} is one of the playground's own`);
      }
      props.onAdd(compile(name, kind, code, true));
      setError("");
    } catch (thrown) {
      setError(thrown instanceof Error ? thrown.message : String(thrown));
    }
  };
  return (
    <div className="add-fn">
      <h2>Add a function of your own</h2>
      <div className="row">
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="name"
          aria-label="Name"
        />
        <select
          value={kind}
          aria-label="Kind"
          onChange={(event) => {
            const next = event.target.value as FnKind;
            // Keep what was typed, unless it is still the starting code.
            if (code === starters[kind]) setCode(starters[next]);
            setKind(next);
          }}
        >
          {(Object.keys(starters) as FnKind[]).map((one) => (
            <option key={one}>{one}</option>
          ))}
        </select>
      </div>
      <textarea
        value={code}
        rows={4}
        spellCheck={false}
        aria-label="Code"
        onChange={(event) => setCode(event.target.value)}
      />
      <p className="help">
        <code>num(item)</code> is the number an item stands for, and{" "}
        <code>await sleep(ms)</code> waits in an <code>async</code> function.
      </p>
      {error && <p className="error">{error}</p>}
      <button onClick={add}>Add function</button>
    </div>
  );
}
