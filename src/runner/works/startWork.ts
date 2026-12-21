import { getAt, getFirst, getLast, notEmptyArray } from "../../utils/array.ts";
import {
  assertIsWriteResult,
  isReadResult,
} from "../../utils/iteratorResult.ts";
import { PipelineWork } from "./PipelineWork.ts";

/**
 * One runner of a pipeline: `runWorks` starts `concurrent` of them over the
 * same `works`. Each time round it does the first thing it finds, the
 * furthest down first, and it yields the items that the last operator
 * writes.
 *
 * It takes no count. It waits for the call that gives a generator an item,
 * and for the last operator's answer after an item went out, and a runner
 * that waits does nothing else: so the number of runners is the limit of
 * items in work at once.
 */
export async function* startWork(
  works: PipelineWork[][],
): AsyncGenerator<unknown, void, void> {
  function* flatWork(
    matrix: PipelineWork[][] = works,
    from = 0,
    to = matrix.length,
  ): Generator<PipelineWork> {
    for (let i = from; i < to; i++) {
      for (let j = 0; j < matrix[i]!.length; j++) {
        yield matrix[i]![j]!;
      }
    }
  }
  function filterWork(
    predicate: (work: PipelineWork) => boolean,
  ): PipelineWork[][] {
    const copy: PipelineWork[][] = [];
    for (let i = 0; i < works.length; i++) {
      const group: PipelineWork[] = [];
      copy.push(group);
      for (let j = 0; j < works[i]!.length; j++) {
        const work = works[i]![j]!;
        if (predicate(work)) group.push(work);
      }
    }
    return copy;
  }

  function workPromises() {
    return flatWork().map(PipelineWork.getPromise).filter(isNotNil).toArray();
  }

  while (works.length) {
    {
      const doneWork = flatWork().find(PipelineWork.isDone);
      if (doneWork) {
        const group = getAt(works, doneWork.index);
        group.splice(group.indexOf(doneWork), 1);
        if (group.length === 0) {
          // No copy of this step is left: nothing above it is needed any more.
          const [, ...above] = works.splice(doneWork.index);
          await Promise.all(above.flat().map(PipelineWork.closeWork));
        }
        continue;
      }
    }
    const writeWork = filterWork(PipelineWork.isWrite);
    {
      const writeGroup = getAt(writeWork, 0);
      if (writeGroup.length) {
        const write = getAt(writeGroup, 0);
        assertIsWriteResult(write.result);
        const data = write.result.value.data;
        write.result = undefined;
        yield data;
        // Waited for, so that this runner reads nothing new before the
        // last operator has answered: a `take` that has enough ends the
        // pipeline before another item is read.
        await write.next();
        continue;
      }
    }
    // After a failure nothing new is begun. What is further down than it
    // goes on, and the error comes after those items, as it does with one
    // item at a time.
    const thrownWork = flatWork().find(PipelineWork.isThrown);
    if (thrownWork) {
      // A last operator with no result, no call and no failure has its item
      // on the way to the reader.
      const isGiving = getAt(works, 0).some(
        (work) => !work.result && !work.promise && !work.error,
      );
      // An operator after the failed one has an item unless it waits for one.
      const isAhead = flatWork(works, 0, thrownWork.index).some(
        (work) => !PipelineWork.isRead(work),
      );
      if (!isGiving && !isAhead) throw thrownWork.error!.reason;
    }
    const readWork = filterWork(PipelineWork.isRead);
    {
      // After a failure, only an operator after the failed one is given an item.
      const read = flatWork(
        readWork,
        0,
        thrownWork ? thrownWork.index : works.length - 1,
      ).find((work) => {
        if (!isReadResult(work.result)) return false;
        const writeGroup = getAt(writeWork, work.index + 1);
        return writeGroup.length > 0;
      });
      if (read) {
        const writeGroup = getAt(writeWork, read.index + 1);
        const write = getAt(writeGroup, 0);
        assertIsWriteResult(write.result);
        const { data } = write.result.value;
        write.result = undefined;

        // The source is read again only when its item has a place (below).
        if (!write.isSource) void write.next();
        await read.next(data);
        continue;
      }
    }
    if (thrownWork) {
      // Nothing to do before a call has answered. With no call to wait for,
      // the runner ends.
      const calls = workPromises();
      if (calls.length === 0) return;
      await Promise.race(calls);
      continue;
    }
    {
      // Nothing is above it anymore: it is told the end.
      const tailGroup = getLast(readWork);
      if (tailGroup.length) {
        const tail = getFirst(tailGroup);
        if (!tail.isSource && isReadResult(tail.result)) {
          void tail.return();
          continue;
        }
      }
    }
    {
      // The source is read only when its item has a place: a copy of the
      // operator right after it waits for one. So only what is asked for
      // is read.
      const source = getFirst(getLast(works));
      if (source.isSource && !source.result && !source.promise) {
        const isWanted = notEmptyArray(getAt(readWork, source.index - 1));
        if (isWanted) {
          void source.next();
          continue;
        }
      }
    }
    // Nothing to do before a call has answered. With no call to wait for,
    // the runner ends.
    const calls = workPromises();
    if (calls.length === 0) return;
    await Promise.race(calls);
  }
}

function isNotNil<T>(data: T): data is NonNullable<T> {
  return data != null;
}
