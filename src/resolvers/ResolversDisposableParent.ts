import type { IDisposableParent } from "../generators/types.ts";

export class ResolversDisposableParent<
  T extends IteratorObject<any> | AsyncGenerator<any>,
> {
  protected readonly generator: Disposable & T;

  protected readonly parent: IDisposableParent;

  protected readonly signal?: AbortSignal;

  #removeAbortListener = () => {};

  constructor(parent: IDisposableParent, generator: T, signal?: AbortSignal) {
    this.parent = parent;
    this.signal = signal;
    this.generator = Object.assign(generator, {
      [Symbol.dispose]() {
        void parent?.[Symbol.dispose]();
      },
    });
    if (signal?.aborted) {
      void generator.return?.(undefined);
      void parent?.[Symbol.dispose]();
    } else if (signal) {
      const onAbort = () => {
        void this.parent?.return?.(undefined);
        this.generator[Symbol.dispose]();
      };
      signal.addEventListener("abort", onAbort, { once: true });
      this.#removeAbortListener = () =>
        signal.removeEventListener("abort", onAbort);
    }
  }

  /** Called once the resolver has settled, so the signal doesn't keep the
   * pipeline reachable. */
  protected removeAbortListener() {
    this.#removeAbortListener();
  }
}
