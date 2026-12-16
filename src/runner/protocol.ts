// What an operator says to the runner, and what it gets back for it.

/** Read the next item for me. I get it back. */
type ReadOperator = { type: "READ" };
/** Give `data` to the next operator. I'm resumed when it asks for more. */
type WriteOperator<T> = { type: "WRITE"; data: T };
/** Await `data`. I get back what it resolves to. */
type ResolveOperator<T> = { type: "RESOLVE"; data: T };
/**
 * `data` is what a callback gave me. I get it back as it is, or what it
 * resolves to when I'm inside `Yielded.resolve(operator)`.
 */
type TapOperator = { type: "TAP"; data: unknown };

/** What an operator yields to the runner. */
export type IYieldedHandleNext<TOut> =
  | ReadOperator
  | WriteOperator<TOut>
  | ResolveOperator<any>
  | TapOperator;

/**
 * One step of a pipeline, running: a sync generator that yields what it needs
 * next. It is finished when it returns.
 *
 * When the source ends, the generator is returned at its `READ`, so a
 * `finally` block is where it gives what it still holds: by returning a last
 * `WRITE`, or by yielding. When the pipeline fails, the error is thrown at
 * its `yield` instead.
 */
export type IYieldedOperator<TIn, TOut = TIn> = Generator<
  IYieldedHandleNext<TOut>,
  void | WriteOperator<TOut>,
  TIn
>;

/**
 * What `Yielded(…)` takes as an operator: a function that starts one. A
 * pipeline calls it once, and `Yielded.parallel(count, …)` up to `count`
 * times, once for each item it has in flight.
 */
export type ICreateOperator<TIn, TOut = TIn> = () => IYieldedOperator<
  TIn,
  TOut
>;
