// One generator of a running pipeline: an operator's, or the source's.
import { isDoneResult } from "../utils/iterable.ts";
import { ignoreError } from "../utils/error.ts";
import { asYieldedResult, isReadResult, isWriteResult } from "./result.ts";
import type { IYieldedResult, IYieldedOperator } from "../protocol.ts";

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
  #promise?: Promise<void>;
  #generator: IYieldedOperator<any>;
  #closing?: Promise<void>;
  #controller: AbortController;
  #onAnswer: (job: PipelineJob) => void;

  constructor(
    index: number,
    generator: IYieldedOperator<any>,
    controller: AbortController,
    onAnswer: (job: PipelineJob) => void,
    isSource = false,
  ) {
    this.index = index;
    this.#generator = generator;
    this.isSource = isSource;
    this.#controller = controller;
    this.#onAnswer = onAnswer;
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

  /** Nobody needs what it has. */
  close(): Promise<void> {
    return (this.#closing ??= this.#closeGenerator()); // one close, whoever asks: each waits for the same one
  }

  /** In the middle of a call it closes once that has answered: the language queues the return behind it. */
  async #closeGenerator() {
    for (;;) {
      const answer = await this.#generator.return(); // one that yields in a `finally` block takes more than one return
      if (answer.done) return;
    }
  }

  /**
   * Keeps what the generator answers. If it fails, the pipeline is stopped
   * with its error. An answer that is no READ, WRITE or end is a failure
   * too, a `TypeError`. Either way the pipeline is told that the call
   * has answered.
   */
  async #call(
    answering: Promise<IteratorResult<IYieldedResult<unknown>, void>>,
  ) {
    this.result = undefined;
    try {
      this.result = asYieldedResult(await answering);
      this.#promise = undefined;
    } catch (error) {
      if (!this.#closing) this.#controller.abort({ error }); // one that fails after it was closed is nobody's error
    }
    this.#onAnswer(this);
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
  static isCalling(job: PipelineJob): boolean {
    return !!job.promise;
  }
  static isIdle(job: PipelineJob): boolean {
    return !job.result && !job.promise; // its item is on the way to the reader, or it is the source waiting to be read
  }

  /** Tells it to close and waits for nothing: its error is dropped. */
  static closeAtOnce(job: PipelineJob) {
    job.close().catch(ignoreError);
  }

  /**
   * Closes them one after another, as `Iterator.from(…)` closes its helpers:
   * from the reader's end up to the source, each closed before the next is
   * told to close.
   */
  static async closeInOrder(jobs: PipelineJob[]) {
    const errors: unknown[] = [];
    for (const job of jobs) {
      await job.close().catch((error) => errors.push(error)); // the rest are closed too
    }
    if (errors.length) throw errors[0]; // the one nearest the reader is the caller's
  }
}
