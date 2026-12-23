// One generator of a running pipeline: an operator's, or the source's.
import { doneResult, isDoneResult } from "../utils/iterable.ts";
import { ignoreError } from "../utils/error.ts";
import { asYieldedResult, isReadResult, isWriteResult } from "./result.ts";
import { type IYieldedResult, type IYieldedOperator } from "../protocol.ts";

/** One generator, with what it said last and its call that hasn't answered. */
export class PipelineJob {
  /** Its place in `jobs`: 0 is the last operator's, and the source is last. */
  readonly index: number;
  readonly isSource: boolean;
  /**
   * What it said last: it wants an item (READ), it holds one for the job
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

  closeAbove(above: PipelineJob[]): Promise<void> {
    const closing = PipelineJob.closeInOrder(above); // closing them is waited for
    this.#closingAbove = closing;
    return (this.#promise = this.#call(closing.then(doneResult))); // its own call: a close that fails is this job's failure, thrown once no item is ahead of it
  }

  /** Nobody needs what it has. Its closing is waited for, the source and an operator alike, so its error is not lost. */
  close(): Promise<unknown> | undefined {
    if (this.#closed) return undefined;
    this.#closed = true;
    return Promise.all([this.#closeOperator(), this.#closingAbove]); // with what it closed itself: a step further down that has enough too waits for that, and fails with it
  }

  /** In the middle of a call it closes once that has answered: the language queues the return behind it. */
  async #closeOperator() {
    for (;;) {
      const answer = await this.#generator.return(); // one that yields in a `finally` block takes more than one return
      if (answer.done) return;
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

  // What the runners ask about a job, or about what it said last.

  static isThrown(job: PipelineJob) {
    return !!job.error;
  }

  static isDone(job: PipelineJob): boolean {
    return isDoneResult(job.result);
  }
  static isWrite(job: PipelineJob): boolean {
    return isWriteResult(job.result);
  }
  static isRead(job: PipelineJob): boolean {
    return isReadResult(job.result);
  }
  static isNotRead(job: PipelineJob): boolean {
    return !PipelineJob.isRead(job);
  }
  static isIdle(job: PipelineJob): boolean {
    return !job.result && !job.promise && !job.error; // its item is on the way to the reader, or it is the source waiting to be read
  }
  /** Tells it to close and waits for nothing: its error is dropped. */
  static closeAtOnce(job: PipelineJob) {
    job.close()?.catch(ignoreError);
  }

  /**
   * Closes them one after another, as `Iterator.from(…)` closes its helpers:
   * from the reader's end up to the source, each closed before the next is
   * told to close.
   */
  static async closeInOrder(jobs: PipelineJob[]) {
    const errors: unknown[] = [];
    for (const job of jobs) {
      await job.close()?.catch((error) => errors.push(error)); // the rest are closed too
    }
    if (errors.length) throw errors[0]; // the one nearest the reader is the caller's
  }
}
