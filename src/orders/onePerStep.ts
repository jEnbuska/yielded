import {
  close,
  fail,
  unexpectedMessage,
  type IAnyOperator,
  type IOperatorInput,
  type IOperatorResult,
  type IOperatorSelf,
  type IRunBlock,
  type IRunOperator,
} from "../runner/protocol.ts";

/** An operator, and what it is doing. */
type IStep = {
  generator: IAnyOperator;
  self: IOperatorSelf;
  /**
   * - `ready`: it can go on, with `resume`;
   * - `waiting`: for an item, if `take` is there, or in a block for something
   *   in it to go on;
   * - `awaiting`: an answer, and nothing else can let it go on;
   * - `holding`: it has `data` for the next one, which is busy;
   * - `failed`: with `error`, which waits until the items before it are out;
   * - `done`: it has returned, or was closed.
   */
  state: "ready" | "waiting" | "awaiting" | "holding" | "failed" | "done";
  resume: () => IOperatorResult;
  /** Gives it the item it wants, or the end. */
  take?: (input: IOperatorInput) => IOperatorResult;
  /** It wants an item, and has none in work. */
  isIdle: boolean;
  data?: unknown;
  error?: unknown;
  /** A block: something in it can go on. */
  isInsideReady: boolean;
};

/**
 * `order: "one-per-step"`: an assembly line. Each operator is there once and
 * has one item at a time, which it holds until the next one is free. So no
 * item overtakes another, and as many are in work as there are operators that
 * wait for something, or `limit` if that is less.
 */
export function* runOnePerStep(
  copies: IRunOperator<any>[],
  limit: number,
  self: IOperatorSelf,
): IRunBlock {
  const steps = copies.map((run) => {
    const step = {
      state: "ready",
      isIdle: false,
      isInsideReady: false,
    } as IStep;
    step.self = {
      onReady() {
        step.isInsideReady = true;
        self.onReady();
      },
    };
    step.generator = run(step.self);
    // One that checks something in its generator throws here.
    const first = step.generator.next();
    step.resume = () => first;
    return step;
  });
  const last = steps.at(-1)!;
  /** An item that came while the first operator was busy with something. */
  let arrived: IOperatorInput | undefined;
  let isEnded = false;

  const wants = (step?: IStep) => step?.state === "waiting" && !!step.take;
  const give = (step: IStep, input: IOperatorInput) => {
    const { take } = step;
    step.take = undefined;
    step.isIdle = false;
    step.state = "ready";
    step.resume = () => take!(input);
  };

  const waitForAnswer = (step: IStep, data: unknown) => {
    const goOnWith = (resume: IStep["resume"]) => {
      // It may have been closed in the meantime.
      if (step.state !== "awaiting") return;
      step.state = "ready";
      step.resume = resume;
      self.onReady();
    };
    step.state = "awaiting";
    Promise.resolve(data).then(
      (answer) => goOnWith(() => step.generator.next(answer)),
      (error: unknown) =>
        goOnWith(() => {
          throw error;
        }),
    );
  };

  /** Drops what the operators before `index` are doing: nobody wants it. */
  const closeBefore = (index: number) => {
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
    if (result.done) {
      step.state = "done";
      return closeBefore(index);
    }
    // Optional, for a bare `yield`.
    const message = result.value;
    switch (message?.type) {
      case "READ":
        step.state = "waiting";
        step.isIdle = true;
        // The end is a return(), so a `finally` block can give what it holds.
        step.take = (input) =>
          input.done ? generator.return() : generator.next(input.value);
        return;
      case "WAIT":
        step.state = "waiting";
        step.isIdle = message.isIdle;
        if (message.wantsItem) step.take = (input) => generator.next(input);
        return;
      case "WRITE":
        step.state = "holding";
        step.data = message.data;
        return;
      case "RESOLVE":
        return waitForAnswer(step, message.data);
      default:
        throw unexpectedMessage(message);
    }
  };

  /** It can go on by itself, or give the next one an item or the end. */
  const canGoOn = (step: IStep, index: number) =>
    step.state === "ready" ||
    step.isInsideReady ||
    ((step.state === "holding" || step.state === "done") &&
      wants(steps[index + 1]));

  const goOn = (index: number) => {
    const step = steps[index]!;
    const { generator } = step;
    if (step.state === "ready") return handle(index, step.resume());
    if (step.isInsideReady) {
      step.isInsideReady = false;
      if (!step.self.goOn!() || step.state !== "waiting") return;
      step.take = undefined;
      step.isIdle = false;
      step.state = "ready";
      step.resume = () => generator.next(undefined);
      return;
    }
    const next = steps[index + 1]!;
    if (step.state === "done") {
      return give(next, { done: true, value: undefined });
    }
    give(next, { done: false, value: step.data });
    step.state = "ready";
    step.resume = () => generator.next(undefined);
  };

  self.goOn = () => {
    const index = steps.findLastIndex(canGoOn);
    if (index !== -1) {
      try {
        goOn(index);
      } catch (error) {
        const step = steps[index]!;
        step.state = "failed";
        step.error = error;
        // Those have later items, which would never get there.
        closeBefore(index);
      }
    }
    if (steps.some(canGoOn)) self.onReady();
    return true;
  };

  try {
    // Nothing is run before the first read.
    yield { type: "TAP", data: undefined };
    self.onReady();
    while (true) {
      const first = steps[0]!;
      const failed = steps.findIndex((step) => step.state === "failed");
      if (last.state === "holding") {
        yield { type: "WRITE", data: last.data };
        last.state = "ready";
        last.resume = () => last.generator.next(undefined);
        self.onReady();
      } else if (last.state === "done") {
        return;
      } else if (
        failed !== -1 &&
        steps.slice(failed + 1).every((step) => step.isIdle)
      ) {
        throw steps[failed]!.error;
      } else if (arrived && wants(first)) {
        give(first, arrived);
        arrived = undefined;
        self.onReady();
      } else if (isEnded && wants(first)) {
        give(first, { done: true, value: undefined });
        self.onReady();
      } else {
        const inWork = steps.filter(
          (step) => step.state !== "done" && !step.isIdle,
        );
        const input: IOperatorInput | undefined = yield {
          type: "WAIT",
          wantsItem:
            !isEnded && !arrived && wants(first) && inWork.length < limit,
          isIdle: inWork.length === 0 && !arrived,
        };
        if (input?.done) isEnded = true;
        else if (input) arrived = input;
      }
    }
  } catch (error) {
    for (const { generator } of steps.toReversed()) fail(generator, error);
    throw error;
  } finally {
    closeBefore(steps.length);
  }
}
