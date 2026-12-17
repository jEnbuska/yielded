import {
  fail,
  unexpectedMessage,
  type IAnyOperator,
  type ICreateOperator,
  type IYieldedOperator,
} from "../runner/protocol.ts";
import { isPromiseLike } from "../utils/isPromiseLike.ts";

/** Runs `generator` on from `result`, and awaits each `Promise` it gives. */
function* resolving(
  generator: IAnyOperator,
  result: ReturnType<IAnyOperator["next"]>,
): IYieldedOperator<any, any> {
  while (true) {
    const { done, value: message } = result;
    if (!message) {
      if (!done) throw unexpectedMessage(message);
      return;
    }
    switch (message.type) {
      // For the runner, which awaits a RESOLVE itself.
      case "READ":
      case "RESOLVE":
        result = generator.next(yield message);
        break;
      case "WRITE":
      case "TAP": {
        let data: unknown = message.data;
        if (isPromiseLike(data)) data = yield { type: "RESOLVE", data };
        if (message.type === "WRITE") yield { type: "WRITE", data };
        result = generator.next(data);
        break;
      }
      default:
        throw unexpectedMessage(message);
    }
  }
}

/**
 * `Yielded.resolve(operator)`: the same operator, with its callback's
 * `Promise`s awaited. What it gives is awaited before the next operator gets
 * it, and so is the answer of a predicate. It's the one thing that awaits an
 * item. One is awaited at a time, in order, unless it's inside
 * `Yielded.parallel(count, …)`.
 */
export function* resolve<TIn, TOut = TIn>(
  signal: AbortSignal,
  operator: ICreateOperator<TIn, TOut>,
): IYieldedOperator<TIn, Awaited<TOut>> {
  const generator = operator(signal);
  try {
    yield* resolving(generator, generator.next());
  } catch (error) {
    fail(generator, error);
    throw error;
  } finally {
    // The source ended at a READ: the operator may hold something to give.
    // After an error it is closed already, and gives nothing.
    yield* resolving(generator, generator.return());
  }
}
