import type { IYieldedOperator } from "../runner/protocol.ts";
import { started, startSteps, unknownMessage } from "../runner/step.ts";
import { isPromiseLike } from "../utils/isPromiseLike.ts";

function* resolving(operator: unknown): IYieldedOperator<any, any> {
  const [step] = startSteps("Yielded.resolve(operator)", [operator]);
  function* run(): IYieldedOperator<any, any> {
    let message;
    while ((message = step!.read())) {
      switch (message.type) {
        case "READ":
        case "RESOLVE":
          step!.resume(yield message);
          break;
        case "WRITE":
        case "TAP": {
          let data: unknown = message.data;
          if (isPromiseLike(data)) data = yield { type: "RESOLVE", data };
          if (message.type === "TAP") step!.resume(data);
          else yield { type: "WRITE", data };
          break;
        }
        default:
          throw unknownMessage(message);
      }
    }
  }
  try {
    yield started;
    yield* run();
  } catch (error) {
    step!.fail(error);
    throw error;
  } finally {
    // The source ended at a READ: the operator may hold something to give.
    step!.end();
    yield* run();
  }
}

// What `parallel` runs in place of a resolved operator: see there.
const resolved = new WeakMap<object, unknown>();

/** The operator inside a `Yielded.resolve(operator)`, or `undefined`. */
export const insideResolve = (operator: unknown) =>
  resolved.get(operator as object);

/**
 * `Yielded.resolve(operator)`: the same operator, with its callback's
 * `Promise`s awaited. What it gives is awaited before the next operator gets
 * it, and so is the answer of a predicate. It's the one thing that awaits an
 * item. One is awaited at a time, in order, unless it's inside
 * `Yielded.parallel(count, …)`.
 */
export function resolve<TIn, TOut = TIn>(
  operator: IYieldedOperator<TIn, TOut>,
): IYieldedOperator<TIn, Awaited<TOut>> {
  const operatorThatResolves = resolving(operator);
  resolved.set(operatorThatResolves, operator);
  return operatorThatResolves;
}
