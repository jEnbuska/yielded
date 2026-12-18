// One copy of an operator: its generator, and what that is doing.
import {
  close,
  fail,
  unexpectedMessage,
  type IOperatorInput,
  type IOperatorResult,
  type IRunOperator,
} from "./protocol.ts";

export type ICopy = {
  /**
   * - `paused`: it gave its item away, or hasn't begun, and can go on;
   * - `ready`: it got what it waited for, and can go on;
   * - `waiting`: for an item;
   * - `awaiting`: an answer;
   * - `holding`: it has an item to give, `data`;
   * - `failed`: with `error`;
   * - `done`: it has returned, or was closed.
   */
  state:
    | "paused"
    | "ready"
    | "waiting"
    | "awaiting"
    | "holding"
    | "failed"
    | "done";
  /** It goes on with an item it just got, not with an answer. */
  hasNewItem: boolean;
  /** It has asked for an item before. */
  hasBegun: boolean;
  data?: unknown;
  error?: unknown;
  /** Goes on until it has to wait, or has something to give. */
  goOn(): void;
  /** Gives it the item it waits for, or the end. */
  give(input: IOperatorInput): void;
  /** Takes the item it holds. */
  take(): unknown;
  /** It has returned, but isn't done before `closing` is. */
  finishAfter(closing: Promise<unknown>): void;
  close(): void;
  fail(error: unknown): void;
};

/**
 * Starts a copy of an operator, up to its first message. `onReady` is called
 * at once when it can go on after waiting.
 */
export function startCopy(run: IRunOperator<any>, onReady: () => void): ICopy {
  const generator = run();
  // One that checks something in its generator throws here.
  const first = generator.next();
  /** What lets it go on. */
  let resume = (): IOperatorResult => first;
  /** Gives it an item. */
  let accept: (input: IOperatorInput) => IOperatorResult;

  const goOnWith = (next: typeof resume) => {
    copy.state = "ready";
    copy.hasNewItem = false;
    resume = next;
  };
  const awaitAnswer = (
    data: unknown,
    next: (answer: any) => IOperatorResult,
  ) => {
    const settle = (settled: typeof resume) => {
      // It may have been closed in the meantime.
      if (copy.state !== "awaiting") return;
      goOnWith(settled);
      onReady();
    };
    copy.state = "awaiting";
    Promise.resolve(data).then(
      (answer) => settle(() => next(answer)),
      (error: unknown) =>
        settle(() => {
          throw error;
        }),
    );
  };

  /** Does what its message says. */
  const handle = (result: IOperatorResult) => {
    if (result.done) {
      copy.state = "done";
      return;
    }
    // Optional, for a bare `yield`.
    const message = result.value;
    switch (message?.type) {
      case "READ":
        copy.state = "waiting";
        copy.hasBegun = true;
        // The end is a return(), so a `finally` block can give what it holds.
        accept = (input) =>
          input.done ? generator.return() : generator.next(input.value);
        return;
      case "WRITE":
        copy.state = "holding";
        copy.data = message.data;
        return;
      case "TAP":
        return goOnWith(() => generator.next(message.data));
      case "RESOLVE":
        return awaitAnswer(message.data, (answer) => generator.next(answer));
      default:
        throw unexpectedMessage(message);
    }
  };

  const copy: ICopy = {
    state: "paused",
    hasNewItem: true,
    hasBegun: false,
    goOn() {
      try {
        handle(resume());
      } catch (error) {
        copy.state = "failed";
        copy.error = error;
        fail(generator, error);
      }
    },
    give(input) {
      goOnWith(() => accept(input));
      copy.hasNewItem = true;
    },
    take() {
      copy.state = "paused";
      copy.hasNewItem = false;
      resume = () => generator.next(undefined);
      return copy.data;
    },
    finishAfter(closing) {
      awaitAnswer(closing, () => ({ done: true, value: undefined }));
    },
    close() {
      copy.state = "done";
      close(generator);
    },
    fail(error) {
      copy.state = "done";
      fail(generator, error);
    },
  };
  return copy;
}

/** Whether it can go on by itself. */
export const isReady = ({ state }: ICopy) =>
  state === "ready" || state === "paused";

/** Whether it takes an item now. */
export const wantsItem = (copy?: ICopy) => copy?.state === "waiting";

/** Whether it only waits for an item, with nothing in work. */
export const isIdle = (copy: ICopy) =>
  copy.state === "done" || copy.state === "waiting";
