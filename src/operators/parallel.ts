import { END, type IYieldedHandleNext } from "../runner/protocol.ts";
import { startSteps, type IAnyOperator } from "../runner/step.ts";
import { toParallelCount } from "../utils/count.ts";

type IMessage = IYieldedHandleNext<unknown, boolean>;
type ISettled = { value: unknown; failed: boolean };

/** What one of the block's operators has in flight. */
type IFlight = {
  /** Its awaited outputs that haven't settled. None of these rejects. */
  pending: Set<Promise<void>>;
  /** The ones that have, in the order they settled. */
  settled: ISettled[];
  /** What the operator itself waits for, as a block inside the block does. */
  waiting?: Promise<void>;
  waited?: ISettled;
};

// The block's first message: it reads nothing and gives nothing, and says
// the runner has to await for this operator.
const START: IMessage = { more: false, awaited: true };
const READ: IMessage = { more: true, awaited: true, end: true };

/**
 * `Yielded.parallel(count, …operators)`: an operator like any other, made of
 * its own. They run as they would outside it, except that each
 * `Yielded.await()` among them has up to `count` items in flight at once and
 * gives each on as it settles, so not in the source's order. It makes the
 * pipeline async, with or without an await inside it.
 *
 * It runs its operators with the runner's loop (`runner/pipeline.ts`), from
 * its last one back. Where that loop would await, the block keeps the
 * promise and goes on, and it asks the runner to wait only when nothing else
 * can move. An item is read while others are in flight, and one that has
 * settled is given on once that read is back.
 */
export function* parallel(
  parallelCount: number,
  ...operators: unknown[]
): IAnyOperator {
  const count = toParallelCount(parallelCount);
  const steps = startSteps("Yielded.parallel(count, …operators)", operators);
  const flights = steps.map((): IFlight => ({
    pending: new Set(),
    settled: [],
  }));
  const last = steps.length - 1;

  /** Tells the runner to wait until anything in flight settles. */
  const settling = (): IMessage => {
    const racing: Promise<void>[] = [];
    for (const { pending, waiting } of flights) {
      racing.push(...pending);
      if (waiting) racing.push(waiting);
    }
    return { more: false, awaited: true, wait: Promise.race(racing) };
  };
  const taken = ({ value, failed }: ISettled) => {
    if (failed) throw value;
    return value;
  };
  const closeBefore = (index: number) => {
    for (let at = index - 1; at >= 0; at--) {
      steps[at]!.close();
      flights[at]!.pending.clear();
    }
  };

  try {
    yield START;
    if (last < 0) {
      // No operators: every item goes on as it is.
      for (let item = yield READ; item !== END; item = yield READ) {
        yield { more: false, awaited: false, output: { value: item } };
      }
      return;
    }
    let index = last;
    while (true) {
      const step = steps[index]!;
      const flight = flights[index]!;
      // What an operator gives next, if it has anything to give.
      let given: { value: unknown } | undefined;

      const settled = flight.settled.shift();
      if (settled) given = { value: taken(settled) };
      else if (flight.waiting && !flight.waited) {
        yield settling();
        index = last;
      } else if (flight.waited) {
        const waited = flight.waited;
        flight.waiting = flight.waited = undefined;
        step.give(taken(waited));
      } else if (flight.pending.size >= count) {
        yield settling();
        index = last;
      } else {
        const action = step.read();
        if (action === "read") {
          if (index > 0) index--;
          else {
            const item = yield READ;
            if (item === END) step.end();
            else step.give(item);
          }
        } else if (action === "done") {
          if (flight.pending.size > 0) {
            yield settling();
            index = last;
          } else {
            if (step.close()) closeBefore(index);
            if (index === last) return;
            steps[++index]!.end();
          }
        } else if (action.wait) {
          flight.waiting = Promise.resolve(action.value).then(
            (value) => {
              flight.waited = { value, failed: false };
            },
            (error: unknown) => {
              flight.waited = { value: error, failed: true };
            },
          );
        } else if (action.awaited) {
          const promise: Promise<void> = Promise.resolve(action.value)
            .then(
              (value) => ({ value, failed: false }),
              (error: unknown) => ({ value: error, failed: true }),
            )
            .then((result) => {
              // Dropped when the operator was closed meanwhile.
              if (flight.pending.delete(promise)) flight.settled.push(result);
            });
          flight.pending.add(promise);
        } else given = { value: action.value };
      }

      if (!given) continue;
      if (index < last) steps[++index]!.give(given.value);
      else yield { more: false, awaited: false, output: given };
    }
  } finally {
    for (let at = last; at >= 0; at--) steps[at]!.close();
  }
}
