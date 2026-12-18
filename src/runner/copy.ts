// One copy of an operator: its generator, and what that is doing.
import {
  close,
  fail,
  unexpectedMessage,
  type IOperatorInput,
  type IOperatorResult,
  type IOperatorSelf,
  type IRunOperator,
} from "./protocol.ts";
import { isPromiseLike } from "../utils/isPromiseLike.ts";

export type ICopy = {
  /**
   * - `paused`: it gave its item away, or hasn't begun, and can go on;
   * - `ready`: it got what it waited for, and can go on;
   * - `waiting`: for an item, or in a block for something in it to go on;
   * - `awaiting`: a `Promise`, an answer or an item it gives, and nothing
   *   else can let it go on;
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
  /** While it waits: it takes an item. */
  wantsItem: boolean;
  /** While it waits: it has nothing in work. */
  isIdle: boolean;
  /** It goes on with an item it just got, not with an answer. */
  hasNewItem: boolean;
  /** It has given something for the item it has, so what it holds is more. */
  hasGiven: boolean;
  /**
   * The answer it awaited has come, and it hasn't given what it has since.
   * It goes on with that before anything else does: nobody looks for other
   * work between an operator's RESOLVE and what it says next.
   */
  hasAnswer: boolean;
  /** It has asked for an item before. */
  hasBegun: boolean;
  /** It can want an item while it has others in work. */
  isBlock: boolean;
  /** A block: something in it can go on, whatever the block itself does. */
  isInsideReady: boolean;
  data?: unknown;
  error?: unknown;
  /** Goes on until it has to wait, or has something to give. */
  goOn(): void;
  /** Lets something in a block go on. */
  goOnInside(): void;
  /** Gives it the item it waits for, or the end. */
  give(input: IOperatorInput): void;
  /** A block that holds an item to give: whether it takes one now. */
  takesMore(): boolean;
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
  const self: IOperatorSelf = {
    onReady() {
      copy.isInsideReady = true;
      onReady();
    },
  };
  const generator = run(self);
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
    isAnswer = true,
  ) => {
    const settle = (settled: typeof resume) => {
      // It may have been closed in the meantime.
      if (copy.state !== "awaiting") return;
      goOnWith(settled);
      copy.hasAnswer = isAnswer;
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
      copy.isInsideReady = false;
      return;
    }
    // Optional, for a bare `yield`.
    const message = result.value;
    switch (message?.type) {
      case "READ":
        copy.state = "waiting";
        copy.hasBegun = true;
        copy.wantsItem = true;
        copy.isIdle = true;
        // The end is a return(), so a `finally` block can give what it holds.
        accept = (input) =>
          input.done ? generator.return() : generator.next(input.value);
        return;
      case "WAIT":
        copy.state = "waiting";
        copy.hasBegun = true;
        copy.isBlock = true;
        copy.wantsItem = message.wantsItem;
        copy.isIdle = message.isIdle;
        accept = (input) => generator.next(input);
        return;
      case "WRITE":
        // A Promise is awaited here, so the next operator never reads one. It
        // is this operator's work until then, as an answer it awaits is.
        if (isPromiseLike(message.data)) {
          return awaitAnswer(message.data, (data) => ({
            done: false,
            value: { type: "WRITE", data },
          }));
        }
        copy.state = "holding";
        copy.data = message.data;
        return;
      case "RESOLVE":
        // Only a Promise is waited for. Anything else goes straight back, so
        // a callback that answers at once costs no turn.
        if (!isPromiseLike(message.data)) {
          return goOnWith(() => generator.next(message.data));
        }
        return awaitAnswer(message.data, (answer) => generator.next(answer));
      default:
        throw unexpectedMessage(message);
    }
  };

  const copy: ICopy = {
    state: "paused",
    wantsItem: false,
    isIdle: false,
    hasNewItem: true,
    hasGiven: false,
    hasAnswer: false,
    hasBegun: false,
    isBlock: false,
    isInsideReady: false,
    goOn() {
      try {
        handle(resume());
      } catch (error) {
        copy.state = "failed";
        copy.error = error;
        copy.isInsideReady = false;
        fail(generator, error);
      }
      // It keeps its turn while it has something to say or to give.
      if (copy.state !== "ready" && copy.state !== "holding") {
        copy.hasAnswer = false;
      }
    },
    goOnInside() {
      copy.isInsideReady = false;
      const hasNews = self.goOn!();
      // It only listens while it waits. Otherwise it finds out later.
      if (hasNews && copy.state === "waiting") {
        goOnWith(() => generator.next(undefined));
      }
    },
    give(input) {
      // A block that holds an item isn't resumed for another.
      if (copy.state === "holding") return self.accept!(input);
      goOnWith(() => accept(input));
      copy.hasNewItem = true;
      copy.hasGiven = false;
    },
    takesMore: () => !!self.canTake?.(),
    take() {
      copy.state = "paused";
      copy.hasNewItem = false;
      copy.hasGiven = true;
      copy.hasAnswer = false;
      resume = () => generator.next(undefined);
      return copy.data;
    },
    finishAfter(closing) {
      awaitAnswer(closing, () => ({ done: true, value: undefined }), false);
    },
    close() {
      copy.state = "done";
      copy.isInsideReady = false;
      copy.hasAnswer = false;
      close(generator);
    },
    fail(error) {
      copy.state = "done";
      copy.isInsideReady = false;
      copy.hasAnswer = false;
      fail(generator, error);
    },
  };
  return copy;
}

/** Whether it can go on by itself. */
export const isReady = ({ state }: ICopy) =>
  state === "ready" || state === "paused";

/** Whether it takes an item now. A block may while it holds one to give. */
export const wantsItem = (copy?: ICopy) =>
  copy?.state === "waiting"
    ? copy.wantsItem
    : copy?.state === "holding" && copy.takesMore();

/** Whether it only waits for an item, with nothing in work. */
export const isIdle = (copy: ICopy) =>
  copy.state === "done" || (copy.state === "waiting" && copy.isIdle);
