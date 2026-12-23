// One generator of a running pipeline: an operator's, or the source's.
import { ignoreError } from "../utils/error.ts";
import { doneResult, isDoneResult } from "../utils/iterable.ts";
import { asYieldedResult, isReadResult, isWriteResult } from "./result.ts";
import { type IYieldedResult, type IYieldedOperator } from "../protocol.ts";

/** One generator, with what it said last and its call that hasn't answered. */
export class PipelineWork {
  /** Its place in `works`: 0 is the last operator's, and the source is last. */
  readonly index: number;
  readonly isSource: boolean;
  /**
   * What it said last: it wants an item (READ), it holds one for the work
   * after it (WRITE), or it is done. With nothing, it is in a call, or it is
   * the source and waits to be read.
   */
  result?: IteratorResult<IYieldedResult<unknown>, void>;
  /** What it failed with. */
  error?: { reason: unknown };
  #promise?: Promise<void>;
  #generator: IYieldedOperator<any>;
  #closed = false;
  #closingAbove?: Promise<unknown>;

  constructor(
    index: number,
    generator: IYieldedOperator<any>,
    isSource = false,
  ) {
    this.index = index;
    this.#generator = generator;
    this.isSource = isSource;
  }

  /** Its call that hasn't answered. */
  get promise(): Promise<void> | undefined {
    return this.#promise;
  }

  /** Lets it go on, with an item if it asked for one. */
  next(data?: unknown): Promise<void> {
    return (this.#promise = this.#call(this.#generator.next(data)));
  }

  /** Tells it the end, so a `finally` block can give what it holds. */
  return(): Promise<void> {
    return (this.#promise = this.#call(this.#generator.return()));
  }

  closeAbove(above: PipelineWork[]): Promise<void> {
    const closing = Promise.all(above.map(PipelineWork.closeWork)); // closing the source is waited for
    this.#closingAbove = closing;
    return (this.#promise = this.#call(closing.then(doneResult))); // its own call: a close that fails is this work's failure, thrown once no item is ahead of it
  }

  /** Nobody needs what it has. Closing the source is waited for, also in the middle of a read. */
  close(): Promise<unknown> | undefined {
    if (this.#closed) return undefined;
    this.#closed = true;
    if (this.isSource) return this.#generator.return(); // in the middle of a read it closes once that has answered: waited for too, so its error isn't lost
    // Not waited for: one in the middle of a callback closes once that
    // has answered.
    void this.#closeOperator();
    return this.#closingAbove; // what it closed itself: a step further down that has enough too waits for that, and fails with it
  }

  async #closeOperator() {
    try {
      // One that yields in a `finally` block takes more than one return.
      for (;;) {
        const answer = await this.#generator.return();
        if (answer.done) return;
      }
    } catch (error) {
      // Nobody needs what it has, its error included.
      ignoreError(error);
    }
  }

  /**
   * Keeps what the generator answers, or what it failed with. An answer
   * that is no READ, WRITE or end is its failure, a `TypeError`.
   */
  async #call(
    answering: Promise<IteratorResult<IYieldedResult<unknown>, void>>,
  ) {
    this.result = undefined;
    try {
      this.result = asYieldedResult(await answering);
    } catch (error) {
      this.error = { reason: error };
    } finally {
      // Also when it failed.
      this.#promise = undefined;
    }
  }

  // What the runners ask about a work, or about what it said last.

  static isThrown(work: PipelineWork) {
    return !!work.error;
  }

  static isDone(work: PipelineWork): boolean {
    return isDoneResult(work.result);
  }
  static isWrite(work: PipelineWork): boolean {
    return isWriteResult(work.result);
  }
  static isRead(work: PipelineWork): boolean {
    return isReadResult(work.result);
  }
  static isNotRead(work: PipelineWork): boolean {
    return !PipelineWork.isRead(work);
  }
  static isIdle(work: PipelineWork): boolean {
    return !work.result && !work.promise && !work.error; // its item is on the way to the reader, or it is the source waiting to be read
  }
  static closeWork(work: PipelineWork) {
    return work.close();
  }
}
