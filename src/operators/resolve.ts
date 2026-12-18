import {
  fail,
  unexpectedMessage,
  type IAnyOperator,
  type ICreateOperator,
  type IRunOperator,
} from "../runner/protocol.ts";
import { composedOf, createComposed } from "../crews/parts.ts";
import { assertIsCallback } from "../utils/callback.ts";
import { map } from "./map.ts";
import { isPromiseLike } from "../utils/isPromiseLike.ts";

/** Runs `generator` on from `result`, and awaits each `Promise` it gives. */
function* resolving(
  generator: IAnyOperator,
  result: ReturnType<IAnyOperator["next"]>,
): ReturnType<IRunOperator<any, any>> {
  while (!result.done) {
    // Optional, for a bare `yield`.
    const message = result.value;
    switch (message?.type) {
      // For the runner, which awaits a RESOLVE itself.
      case "READ":
      case "RESOLVE":
        result = generator.next(yield message);
        break;
      case "TAP":
        result = generator.next(
          yield isPromiseLike(message.data)
            ? { type: "RESOLVE", data: message.data }
            : message,
        );
        break;
      case "WRITE": {
        let data: unknown = message.data;
        if (isPromiseLike(data)) data = yield { type: "RESOLVE", data };
        yield { type: "WRITE", data };
        result = generator.next(undefined);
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
 * `Yielded.compose(…, { concurrent })`.
 */
export function resolve<TIn, TOut = TIn>(
  operator: ICreateOperator<TIn, TOut>,
): ICreateOperator<TIn, Awaited<TOut>> {
  assertIsCallback("resolve", "operator", operator);
  const inner = composedOf(operator);
  // A composed one has no callback of its own. What it gives is awaited by
  // one more operator in it, so with its count and order.
  if (inner) {
    const awaited = resolve(map((item: unknown) => item));
    return createComposed({
      ...inner,
      operators: [...inner.operators, awaited],
    });
  }
  return function createResolve(options) {
    const runOperator = operator(options);
    return function* runResolve() {
      const generator = runOperator();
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
    };
  };
}
