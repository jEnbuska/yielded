// One copy of an operator: its generator, and what that is doing.
import {
  close,
  fail,
  unexpectedMessage,
  type IOperatorInput,
  type IOperatorResult,
  type IRunOperator,
} from "./protocol.ts";
import { isPromiseLike } from "../utils/isPromiseLike.ts";

export type ICopy = {
  /**
   * - `running`: a call of its generator hasn't answered: it is starting, in
   *   a callback, or going on after its item was taken;
   * - `free`: it wants an item;
   * - `holding`: it has an item to give, `data`;
   * - `failed`: with `error`;
   * - `done`: it has returned, or was closed.
   */
  state: "running" | "free" | "holding" | "failed" | "done";
  /** It has asked for an item before. */
  hasBegun: boolean;
  /** It has given something for the item it has, so what it holds is more. */
  hasGiven: boolean;
  data?: unknown;
  error?: unknown;
  /** Gives it the item it wants, or the end. */
  give(input: IOperatorInput): void;
  /** Takes the item it holds, and it goes on. */
  take(): unknown;
  close(): void;
  fail(error: unknown): void;
};

/**
 * Starts a copy of an operator, which runs up to its first message. `onChange`
 * is called each time a call of its generator has answered, and never after
 * it was closed.
 */
export function startCopy(
  run: IRunOperator<any>,
  onChange: (copy: ICopy) => void,
): ICopy {
  const generator = run();
  /** It was closed, so what its generator still answers is nobody's. */
  let isClosed = false;

  /** What its message says it is doing now. */
  const read = async (result: IOperatorResult) => {
    if (result.done) return void (copy.state = "done");
    // Optional, for a bare `yield`.
    const message = result.value;
    if (message?.type === "READ") {
      copy.hasBegun = true;
      copy.state = "free";
    } else if (message?.type === "WRITE") {
      // A Promise is awaited here, so the next operator never reads one.
      const data = isPromiseLike(message.data)
        ? await message.data
        : message.data;
      if (isClosed) return;
      copy.data = data;
      copy.state = "holding";
    } else throw unexpectedMessage(message);
  };
  /** Calls its generator, and waits for its next message. */
  const call = async (next: () => Promise<IOperatorResult>) => {
    copy.state = "running";
    try {
      const result = await next();
      if (!isClosed) await read(result);
    } catch (error) {
      if (!isClosed) {
        copy.state = "failed";
        copy.error = error;
        void fail(generator, error);
      }
    }
    if (!isClosed) onChange(copy);
  };

  const copy: ICopy = {
    state: "running",
    hasBegun: false,
    hasGiven: false,
    give(input) {
      copy.hasGiven = false;
      // The end is a return(), so a `finally` block can give what it holds.
      void call(() =>
        input.done ? generator.return() : generator.next(input.value),
      );
    },
    take() {
      copy.hasGiven = true;
      void call(() => generator.next());
      return copy.data;
    },
    close() {
      isClosed = true;
      copy.state = "done";
      void close(generator);
    },
    fail(error) {
      isClosed = true;
      copy.state = "done";
      void fail(generator, error);
    },
  };
  void call(() => generator.next());
  return copy;
}
