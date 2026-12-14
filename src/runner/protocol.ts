// What an operator and a resolver say to the runner, and get back from it.

/** Given to an operator that asked for it, and to a resolver, when the source has ended. */
export const END: unique symbol = Symbol("Yielded.END");
export type IYieldedEnd = typeof END;

/** What an operator yields to the runner. It gets the next item back. */
export type IYieldedHandleNext<TOut, TAwaited extends boolean = false> = {
  /**
   * `true`: read the next item from the source and give it to me.
   * `false`: take my output and resume me without reading.
   */
  more: boolean;
  /**
   * `true`: await my output before giving it on. In an operator's first
   * message it also makes the pipeline async. `await` and `parallel` set it.
   */
  awaited: TAwaited;
  /** One item for the next operator. */
  output?: { value: TOut };
  /** Give me `Yielded.END` when the source ends, instead of closing me. */
  end?: true;
  /**
   * Await this, and resume me with what it resolves to. Nothing is read and
   * nothing is given on. Only an operator that says `awaited: true` from its
   * first message may wait: `parallel` does, for what it has in flight.
   */
  wait?: PromiseLike<unknown>;
};

/**
 * One step of a pipeline: a sync generator that yields what it needs next and
 * gets the next item back. It is finished when it returns, and works in one
 * pipeline only.
 */
export type IYieldedOperator<
  TIn,
  TOut = TIn,
  TAwaited extends boolean = false,
> = Generator<IYieldedHandleNext<TOut, TAwaited>, void, TIn>;

/**
 * The last step of a pipeline: a sync generator that asks for an item with
 * each `yield`, gets `END` when there are no more, and returns the result.
 * Returning early closes the source.
 */
export type IYieldedResolver<TIn, TResult> = Generator<
  undefined,
  TResult,
  TIn | IYieldedEnd
>;

/** Read the next item for me. */
export const READ = { more: true, awaited: false } as const;

/** Take this item, then read the next one for me. */
export function giveAndRead<TOut>(value: TOut): IYieldedHandleNext<TOut> {
  return { more: true, awaited: false, output: { value } };
}

/** Take this item and resume me without reading. */
export function give<TOut>(value: TOut): IYieldedHandleNext<TOut> {
  return { more: false, awaited: false, output: { value } };
}
