// Runs operators one after another: those of a pipeline, or one copy of those
// in a block.
import {
  close,
  fail,
  unexpectedMessage,
  type IAnyOperator,
  type IOperatorInput,
  type IOperatorResult,
  type IOperatorSelf,
  type IRunOperator,
} from "./protocol.ts";

/** An operator, and what it is doing. */
type IStep = {
  generator: IAnyOperator;
  /**
   * - `paused`: it gave an item, and goes on when the next operator asks;
   * - `ready`: it can go on, with `resume`;
   * - `waiting`: for an item, or a block also for something in it to go on;
   * - `awaiting`: an answer, and nothing else can let it go on;
   * - `done`: it has returned, or was closed.
   */
  state: "paused" | "ready" | "waiting" | "awaiting" | "done";
  resume: () => IOperatorResult;
  /** It has been asked for an item. Nothing in it runs before that. */
  isStarted: boolean;
  /** The operator before it has been asked for an item. */
  isAsked: boolean;
  /** The item that came, or the end, until the operator takes it. */
  arrived?: IOperatorInput;
  /** It waits for an item, and has none in work. */
  isIdle: boolean;
  /** A block: something in one of its copies can go on. */
  isInsideReady: boolean;
  self: IOperatorSelf;
};

/** What a runner tells whoever runs it. */
export type IRunnerEvents = {
  /** Something can go on that couldn't before. */
  onReady(): void;
  /** The first operator needs an item: `give` it one. */
  onWant(): void;
  /** The last operator gave an item, or the end. */
  onOutput(output: IOperatorInput): void;
  /** Everything is read that will be. Awaited if it gives a `Promise`. */
  onEnd?(): Promise<unknown> | undefined;
};

export type IRunner = {
  /** Asks the last operator for an item, which `onOutput` gets. */
  ask(): void;
  /** Gives the first operator the item it wanted. */
  give(input: IOperatorInput): void;
  /** Whether it has nothing in work, and only waits for an item. */
  isIdle(): boolean;
  /** The furthest down that can go on, or -1. */
  furthest(): number;
  /** Lets that one go on, until it waits or gives an item. */
  goOn(): void;
  close(): void;
  fail(error: unknown): void;
};

/** Starts a copy of each operator, up to its first message. */
export function createRunner(
  operators: IRunOperator<any>[],
  events: IRunnerEvents,
): IRunner {
  const steps = operators.map((run) => {
    const step = {
      state: "paused",
      isStarted: false,
      isAsked: false,
      isInsideReady: false,
    } as IStep;
    step.self = {
      onReady() {
        step.isInsideReady = true;
        // Before that there is nothing to tell, and maybe nobody to tell it.
        if (step.isStarted) events.onReady();
      },
    };
    step.generator = run(step.self);
    // One that checks something in its generator throws here.
    const first = step.generator.next();
    step.resume = () => first;
    return step;
  });
  const last = steps.length - 1;

  /** Asks operator `index` for an item, for the one after it. */
  const ask = (index: number) => {
    const step = steps[index];
    if (!step) return events.onWant();
    step.isStarted = true;
    if (step.state === "paused") step.state = "ready";
    else if (step.state === "done") giveTo(index + 1, end());
  };

  /** Gives operator `index` an item, or the end. After the last, it's out. */
  const giveTo = (index: number, input: IOperatorInput) => {
    const step = steps[index];
    if (!step) return events.onOutput(input);
    step.arrived = input;
    step.isAsked = false;
    // A block can be busy with something else, and takes it after that.
    if (step.state === "waiting") step.state = "ready";
  };

  /** Waits for an item for operator `index`, and asks for one if need be. */
  const waitForItem = (index: number) => {
    const step = steps[index]!;
    step.state = step.arrived ? "ready" : "waiting";
    if (step.arrived || step.isAsked) return;
    step.isAsked = true;
    ask(index - 1);
  };

  /** Waits for `data`, and then goes on with what `resume` makes of it. */
  const waitForAnswer = (
    step: IStep,
    data: unknown,
    resume: (answer: any) => IOperatorResult,
  ) => {
    const goOnWith = (next: IStep["resume"]) => {
      // It may have been closed in the meantime.
      if (step.state !== "awaiting") return;
      step.state = "ready";
      step.resume = next;
      events.onReady();
    };
    step.state = "awaiting";
    Promise.resolve(data).then(
      (answer) => goOnWith(() => resume(answer)),
      (error: unknown) =>
        goOnWith(() => {
          throw error;
        }),
    );
  };

  /** Operator `index` has returned: closes what is before it. */
  const finish = (index: number) => {
    const step = steps[index]!;
    closeSteps(index);
    const closing = events.onEnd?.();
    // First, so the source is closed before any later callback runs. Then it
    // gets here again, with nothing left to close.
    if (closing) return waitForAnswer(step, closing, () => returned);
    step.state = "done";
    giveTo(index + 1, end());
  };

  /** Closes the operators before `index`, the nearest first. */
  const closeSteps = (index: number) => {
    for (const step of steps.slice(0, index).reverse()) {
      if (step.state === "done") continue;
      step.state = "done";
      step.isInsideReady = false;
      close(step.generator);
    }
  };

  /** Does what operator `index` asks for. */
  const handle = (index: number, result: IOperatorResult) => {
    const step = steps[index]!;
    const { generator } = step;
    while (!result.done && result.value?.type === "TAP") {
      result = generator.next(result.value.data);
    }
    if (result.done) return finish(index);
    // Optional, for a bare `yield`.
    const message = result.value;
    switch (message?.type) {
      case "READ":
        step.resume = () => {
          const input = take(step)!;
          // The end is a return(), so a `finally` block can give what it holds.
          return input.done ? generator.return() : generator.next(input.value);
        };
        step.isIdle = true;
        return waitForItem(index);
      case "WAIT":
        step.isIdle = message.isIdle;
        step.resume = () => generator.next(take(step));
        if (message.wantsItem) return waitForItem(index);
        step.state = "waiting";
        return;
      case "WRITE":
        step.state = "paused";
        step.resume = () => generator.next(undefined);
        return giveTo(index + 1, { done: false, value: message.data });
      case "RESOLVE":
        return waitForAnswer(step, message.data, (answer) =>
          generator.next(answer),
        );
      default:
        throw unexpectedMessage(message);
    }
  };

  const furthest = () =>
    steps.findLastIndex(
      (step) =>
        step.state === "ready" || (step.isInsideReady && step.isStarted),
    );

  return {
    ask: () => ask(last),
    give: (input) => giveTo(0, input),
    // One that is paused may have more to give.
    isIdle: () =>
      steps.every(
        (step) =>
          step.state === "done" || (step.state === "waiting" && step.isIdle),
      ),
    furthest,
    goOn() {
      const index = furthest();
      const step = steps[index]!;
      if (step.state === "ready") return handle(index, step.resume());
      // Its copies go on, whether or not the block itself is asked for an item.
      step.isInsideReady = false;
      if (step.self.goOn!() && step.state === "waiting") step.state = "ready";
    },
    close: () => closeSteps(steps.length),
    fail(error) {
      for (const step of steps.toReversed()) {
        step.state = "done";
        step.isInsideReady = false;
        fail(step.generator, error);
      }
    },
  };
}

const returned: IOperatorResult = { done: true, value: undefined };
const end = (): IOperatorInput => ({ done: true, value: undefined });

function take(step: IStep): IOperatorInput | undefined {
  const { arrived } = step;
  step.arrived = undefined;
  return arrived;
}
