import {
  asNotEmptyArray,
  getAt,
  getFirst,
  getLast,
  type NotEmptyArray,
} from "../utils/array.ts";
import { PipelineWork } from "./PipelineWork.ts";
import { isNotNil } from "./runnerUtils.ts";
import { asWriteResult, isWriteResult } from "./result.ts";

export async function* createOnePerStepRunner(
  workMatrix: NotEmptyArray<NotEmptyArray<PipelineWork>>,
): AsyncGenerator<unknown, void, void> {
  const works = asNotEmptyArray(workMatrix.map(getFirst)); // each step has one copy
  while (works.length) {
    const done = works.find(PipelineWork.isDone);
    if (done) {
      const above = works.splice(done.index + 1); // what is above a done step isn't needed
      if (above.length) {
        await done.closeAbove(above); // it is done again once they are closed, or it has failed
        continue;
      }
      works.splice(done.index);
      continue;
    }

    const [head] = works; // the last operator
    if (isWriteResult(head.result)) {
      const data = head.result.value.data;
      head.result = undefined;
      yield data;
      await head.next(); // waited for: a `take` that has enough ends the pipeline before another read
      continue;
    }

    const thrown = works.find(PipelineWork.isThrown);
    if (thrown) {
      if (!PipelineWork.isIdle(head)) {
        // its item is on the way to the reader
        const isAhead = works
          .slice(0, thrown.index)
          .some(PipelineWork.isNotRead); // an operator after the failed one has an item
        if (!isAhead) throw thrown.error!.reason; // only after the items that are further down
      }
    }

    const limit = thrown?.index ?? works.length - 1; // after a failure, only what is after the failed one
    const read = works
      .slice(0, limit)
      .find(
        (work, index) =>
          PipelineWork.isRead(work) &&
          PipelineWork.isWrite(getAt(works, index + 1)),
      );
    if (read) {
      const given = getAt(works, read.index + 1);
      const { data } = asWriteResult(given.result).value;
      given.result = undefined;
      if (!given.isSource) void given.next(); // the source is read only when its item has a place
      await read.next(data);
      continue;
    }

    if (!thrown) {
      const tail = getLast(works); // after a failure no end is told and the source isn't read
      if (PipelineWork.isRead(tail)) {
        void tail.return(); // nothing is above it anymore: it is told the end
        continue;
      }
      const source = getLast(works);
      if (
        source.isSource &&
        !source.result &&
        !source.promise &&
        PipelineWork.isRead(getAt(works, source.index - 1)) // read only when the step after it waits for an item
      ) {
        void source.next();
        continue;
      }
    }
    const calls = works.map((work) => work.promise).filter(isNotNil);
    if (calls.length === 0) return; // no call to wait for: the runner ends
    await Promise.race(calls); // nothing to do before a call has answered
  }
}
