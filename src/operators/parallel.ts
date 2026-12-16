import type { IYieldedHandleNext } from "../runner/protocol.ts";
import {
  started,
  startSteps,
  unknownMessage,
  type IAnyOperator,
} from "../runner/step.ts";
import { toParallelCount } from "../utils/count.ts";
import { isPromiseLike } from "../utils/isPromiseLike.ts";
import { insideResolve } from "./resolve.ts";

type ISettled = { data: unknown; failed: boolean; isHeld: boolean };

/** What one of the block's operators has in flight. */
type IFlight = {
  /** Whether it was given as `Yielded.resolve(operator)`. */
  isResolved: boolean;
  /** Its promises that haven't settled. None of these rejects. */
  pending: Set<Promise<void>>;
  /** The ones that have, in the order they settled. */
  settled: ISettled[];
  /** Whether the operator can't go on before one of them has settled. */
  isHeld: boolean;
};

/**
 * `Yielded.parallel(count, …operators)`: an operator like any other, made of
 * its own. They run as they would outside it, except that what each
 * `Yielded.resolve(operator)` among them gives is awaited up to `count` items
 * at a time, and given on as it settles, so not in the source's order.
 *
 * It runs its operators with the runner's loop (`runner/pipeline.ts`), from
 * its last one back. Where that loop would await, the block keeps the
 * promise and goes on, and it asks the runner to wait only when nothing else
 * can move. So it runs the operator inside a `resolve` itself: `resolve`
 * stops at each promise, and this has to read on. An operator that needs an
 * answer before it can go on, such as a `filter`, still asks for one at a
 * time.
 */
export function* parallel(
  parallelCount: number,
  ...operators: unknown[]
): IAnyOperator {
  const count = toParallelCount(parallelCount);
  const steps = startSteps(
    "Yielded.parallel(count, …operators)",
    operators.map((operator) => insideResolve(operator) ?? operator),
  );
  const flights = operators.map((operator): IFlight => ({
    isResolved: insideResolve(operator) !== undefined,
    pending: new Set(),
    settled: [],
    isHeld: false,
  }));
  const last = steps.length - 1;
  let isReading = false;

  const track = (flight: IFlight, promise: unknown, isHeld: boolean) => {
    const tracked: Promise<void> = Promise.resolve(promise)
      .then(
        (data) => ({ data, failed: false, isHeld }),
        (error: unknown) => ({ data: error, failed: true, isHeld }),
      )
      .then((settled) => {
        flight.pending.delete(tracked);
        flight.settled.push(settled);
      });
    flight.pending.add(tracked);
    flight.isHeld ||= isHeld;
  };
  /** Tells the runner to wait until anything in flight settles. */
  const settling = (): IYieldedHandleNext<never> => ({
    type: "RESOLVE",
    data: Promise.race(flights.flatMap(({ pending }) => [...pending])),
  });

  function* run(): IAnyOperator {
    let index = last;
    while (true) {
      if (index < 0) {
        isReading = true;
        const item = yield { type: "READ" };
        isReading = false;
        // Without operators, every item goes on as it is.
        if (last < 0) yield { type: "WRITE", data: item };
        else steps[(index = 0)]!.resume(item);
        continue;
      }
      const step = steps[index]!;
      const flight = flights[index]!;
      // What the operator gives next, if it has anything to give.
      let given: { data: unknown } | undefined;

      const settled = flight.settled.shift();
      if (settled) {
        if (settled.failed) throw settled.data;
        if (settled.isHeld) {
          flight.isHeld = false;
          step.resume(settled.data);
        } else given = settled;
      } else if (flight.isHeld || flight.pending.size >= count) {
        yield settling();
        index = last;
      } else {
        const message = step.read();
        if (!message) {
          if (flight.pending.size > 0) {
            yield settling();
            index = last;
          } else {
            for (let at = index - 1; at >= 0; at--) steps[at]!.close();
            if (index === last) return;
            steps[++index]!.end();
          }
          continue;
        }
        const isAwaited =
          flight.isResolved && "data" in message && isPromiseLike(message.data);
        switch (message.type) {
          case "READ":
            index--;
            break;
          case "WRITE":
            if (isAwaited) track(flight, message.data, false);
            else given = message;
            break;
          case "TAP":
            if (isAwaited) track(flight, message.data, true);
            else step.resume(message.data);
            break;
          case "RESOLVE":
            track(flight, message.data, true);
            break;
          default:
            throw unknownMessage(message);
        }
      }

      if (!given) continue;
      if (index < last) steps[++index]!.resume(given.data);
      else yield { type: "WRITE", data: given.data };
    }
  }

  try {
    try {
      yield started;
      yield* run();
    } catch (error) {
      // The read itself failed: the source didn't end.
      isReading = false;
      throw error;
    } finally {
      // The source ended at a READ: what is in flight is still to be given.
      if (isReading && last >= 0) {
        isReading = false;
        steps[0]!.end();
        yield* run();
      }
    }
  } catch (error) {
    for (let at = last; at >= 0; at--) steps[at]!.fail(error);
    throw error;
  } finally {
    for (let at = last; at >= 0; at--) steps[at]!.close();
  }
}
