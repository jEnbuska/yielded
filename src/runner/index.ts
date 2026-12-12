// A prototype of Yielded as a runner (#421): `Y(source, …operators)`. Every
// operator is a sync generator that tells the runner what it needs next, and
// the runner reads the source, passes items from one operator to the next and
// awaits where `awaited()` says so. Nothing here is exported from the library.

// ---- protocol ----

/** Given to an operator that asked for it (`end: true`) when the source ends. */
const END = Symbol("end");
export type End = typeof END;

/** What an operator yields to the runner. It gets the next item back. */
type HandleNext<TAwaited extends boolean, TOut> = {
  /**
   * true: read the next item from the source and give it to me.
   * false: take my output and resume me without reading.
   */
  more: boolean;
  /** true: the runner awaits this operator's output. Only `await` sets it. */
  awaited: TAwaited;
  /** One item for the next operator. */
  output?: { value: TOut };
  /** Give me `END` when the source ends, instead of closing me. */
  end?: true;
};

/**
 * Every operator is a sync generator. `TOut` is what it gives as it is. It is
 * finished when it returns.
 */
export type YieldedOperator<TIn, TAwaited extends boolean, TOut> = Generator<
  HandleNext<TAwaited, TOut>,
  void,
  TIn
>;

const ready = { more: true, awaited: false } as const;

// ---- operators ----

export function* map<TIn, TOut>(
  mapper: (next: TIn, index: number) => TOut,
): YieldedOperator<TIn, false, TOut> {
  let index = 0;
  let next = yield { more: true, awaited: false };
  while (true) {
    const value = mapper(next, index++);
    next = yield { more: true, awaited: false, output: { value } };
  }
}

export function* filter<T>(
  predicate: (next: T, index: number) => unknown,
): YieldedOperator<T, false, T> {
  let index = 0;
  let next = yield ready;
  while (true) {
    next = predicate(next, index++)
      ? yield { more: true, awaited: false, output: { value: next } }
      : yield ready;
  }
}

export function* tap<T>(
  callback: (next: T, index: number) => unknown,
): YieldedOperator<T, false, T> {
  let index = 0;
  let next = yield ready;
  while (true) {
    callback(next, index++);
    next = yield { more: true, awaited: false, output: { value: next } };
  }
}

export function* take<T>(count: number): YieldedOperator<T, false, T> {
  if (count <= 0) return;
  let next = yield ready;
  for (let left = count; left > 1; left--) {
    next = yield { more: true, awaited: false, output: { value: next } };
  }
  yield { more: false, awaited: false, output: { value: next } };
}

export function* takeWhile<T>(
  fn: (next: T) => unknown,
): YieldedOperator<T, false, T> {
  let next = yield ready;
  while (fn(next)) {
    next = yield { more: true, awaited: false, output: { value: next } };
  }
}

export function* drop<T>(count: number): YieldedOperator<T, false, T> {
  let next = yield ready;
  for (let left = count; left > 0; left--) next = yield ready;
  while (true) {
    next = yield { more: true, awaited: false, output: { value: next } };
  }
}

export function* dropLast<T>(count: number): YieldedOperator<T, false, T> {
  const held: T[] = [];
  let next = yield ready;
  while (true) {
    held.push(next);
    next =
      held.length > count
        ? yield {
            more: true,
            awaited: false,
            output: { value: held.shift() as T },
          }
        : yield ready;
  }
}

export function* flatMap<TIn, TOut>(
  mapper: (next: TIn, index: number) => Iterable<TOut>,
): YieldedOperator<TIn, false, TOut> {
  let index = 0;
  let next = yield ready;
  while (true) {
    for (const value of mapper(next, index++)) {
      yield { more: false, awaited: false, output: { value } };
    }
    next = yield ready;
  }
}

export function* flat<T, const Depth extends number = 1>(
  depth?: Depth,
): YieldedOperator<T, false, FlatArray<T[], Depth>> {
  const flatDepth = depth ?? 1;
  let next = yield ready;
  while (true) {
    const items: any[] =
      Array.isArray(next) && flatDepth > 0 ? next.flat(flatDepth - 1) : [next];
    for (const value of items) {
      yield { more: false, awaited: false, output: { value } };
    }
    next = yield ready;
  }
}

export function* mapPairwise<T, TOut>(
  mapper: (previous: T, next: T) => TOut,
): YieldedOperator<T, false, TOut> {
  let previous = yield ready;
  let next = yield ready;
  while (true) {
    const value = mapper(previous, next);
    previous = next;
    next = yield { more: true, awaited: false, output: { value } };
  }
}

export function* batch<T>(
  predicate: (acc: T[], next: T, index: number) => unknown,
): YieldedOperator<T | End, false, T[]> {
  let index = 0;
  let acc: T[] = [];
  let next = yield { ...ready, end: true };
  while (next !== END) {
    const fits = acc.length === 0 || predicate(acc, next, index);
    const full = acc;
    if (!fits) acc = [];
    acc.push(next);
    index++;
    next = fits
      ? yield { ...ready, end: true }
      : yield { ...ready, end: true, output: { value: full } };
  }
  if (acc.length > 0) {
    yield { more: false, awaited: false, output: { value: acc } };
  }
}

/** The one operator the runner awaits: `Promise<T>` in, `T` out. */
export function* awaited<T>(): YieldedOperator<T, true, Awaited<T>> {
  let next = yield { more: true, awaited: true };
  while (true) {
    // The runner awaits this output, which is what makes it `Awaited<T>`.
    const value = next as Awaited<T>;
    next = yield { more: true, awaited: true, output: { value } };
  }
}

// ---- runner ----

type AnyOperator = YieldedOperator<any, boolean, unknown>;
type AnyMessage = HandleNext<boolean, unknown>;
type First = IteratorResult<AnyMessage, void>;
const over = { done: true, value: undefined } as const;

/**
 * One operator as a step that reads from the step before it. `read` asks for
 * the next thing to do: an item to give, or the source to read. The sync and
 * the async step differ only in how they read the source and give an item.
 */
function createStep(operator: AnyOperator, first: First) {
  let current = first;
  let delivered = false;
  let sourceDone = false;
  const advance = (result: First) => {
    current = result;
    delivered = false;
  };
  return {
    /** An item to give, "read" to read the source, or "done". */
    read(): { value: unknown; awaited: boolean } | "read" | "done" {
      while (!current.done) {
        const message = current.value;
        if (!delivered) {
          delivered = true;
          if (message.output) {
            return { value: message.output.value, awaited: message.awaited };
          }
        }
        if (message.more) return sourceDone ? "done" : "read";
        advance(operator.next());
      }
      return "done";
    },
    give(result: IteratorResult<unknown>) {
      if (!result.done) return advance(operator.next(result.value));
      sourceDone = true;
      const asked = !current.done && current.value.end;
      advance(asked ? operator.next(END) : over);
    },
    /** Closes the operator, and says whether the source still needs closing. */
    close() {
      operator.return();
      return !sourceDone;
    },
  };
}

function syncStage(
  source: Iterator<unknown>,
  operator: AnyOperator,
  first: First,
): Iterator<unknown> {
  const step = createStep(operator, first);
  let done = false;
  const close = () => {
    if (!done) {
      done = true;
      if (step.close()) source.return?.();
    }
    return over;
  };
  return {
    next() {
      while (true) {
        if (done) return over;
        const action = step.read();
        if (action === "done") return close();
        if (action === "read") step.give(source.next());
        else return { done: false, value: action.value };
      }
    },
    return: close,
  };
}

function asyncStage(
  source: Iterator<unknown> | AsyncIterator<unknown>,
  operator: AnyOperator,
  first: First,
): AsyncIterableIterator<unknown> {
  const step = createStep(operator, first);
  let done = false;
  const close = async () => {
    if (!done) {
      done = true;
      if (step.close()) await source.return?.();
    }
    return over;
  };
  return {
    // Written by hand: an async generator would await every item it yields,
    // and only `await`'s output is to be awaited.
    async next() {
      while (true) {
        if (done) return over;
        const action = step.read();
        if (action === "done") return close();
        if (action === "read") step.give(await source.next());
        else {
          const value = action.awaited ? await action.value : action.value;
          return { done: false, value };
        }
      }
    },
    return: close,
    [Symbol.asyncIterator]() {
      return this;
    },
  };
}

/**
 * Starts every operator up to its first `yield`, which reads no item and
 * calls no callback, and tells whether the pipeline turns async there.
 */
export function Y(
  source: Iterable<unknown> | AsyncIterable<unknown>,
  ...operators: AnyOperator[]
): any {
  let isAsync = !(Symbol.iterator in source);
  let stream: any = isAsync
    ? (source as AsyncIterable<unknown>)[Symbol.asyncIterator]()
    : Iterator.from(source as Iterable<unknown>);
  for (const operator of operators) {
    const first = operator.next() as First;
    isAsync ||= !first.done && first.value.awaited;
    stream = isAsync
      ? asyncStage(stream, operator, first)
      : syncStage(stream, operator, first);
  }
  // Sync: the native helpers are the resolvers (toArray, reduce, find, …).
  return isAsync ? stream : Iterator.from(stream as Iterator<unknown>);
}
