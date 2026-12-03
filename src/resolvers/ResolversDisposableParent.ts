import type { IDisposableParent } from "../generators/types.ts";

export class ResolversDisposableParent<
  T extends IteratorObject<any> | AsyncGenerator<any>,
> {
  protected readonly generator: Disposable & T;

  protected readonly parent: IDisposableParent;

  /** The signal given to `Yielded.from`, carried through every step. */
  protected readonly signal?: AbortSignal;

  constructor(parent: IDisposableParent, generator: T, signal?: AbortSignal) {
    this.parent = parent;
    this.signal = signal;
    this.generator = Object.assign(generator, {
      [Symbol.dispose]() {
        void parent?.[Symbol.dispose]();
      },
    });
  }

  /**
   * Called when a resolver starts. Closes the pipeline if the signal is
   * already aborted, otherwise stops it once the signal aborts. Returns the
   * function that removes the abort listener, which the resolver calls once
   * it settles, so the signal doesn't keep a finished pipeline reachable.
   */
  protected listenToSignal(): () => void {
    const { signal, parent, generator } = this;
    if (!signal) return () => {};
    if (signal.aborted) {
      void generator.return?.(undefined);
      void parent?.[Symbol.dispose]();
      return () => {};
    }
    const onAbort = () => {
      // The parent isn't running while this step's callbacks are, so closing
      // it is safe. A pipeline straight from `Yielded.from` has no parent: its
      // only callbacks are the resolver's, which run between items, so its own
      // generator is closed instead.
      void (parent ?? generator).return?.(undefined);
      generator[Symbol.dispose]();
    };
    signal.addEventListener("abort", onAbort, { once: true });
    return () => signal.removeEventListener("abort", onAbort);
  }
}
