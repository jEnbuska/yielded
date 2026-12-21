import { getAt, getFirst, getLast, notEmptyArray } from "../../utils/array.ts";
import {
  assertIsWriteResult,
  isReadResult,
} from "../../utils/iteratorResult.ts";
import { PipelineWork } from "./PipelineWork.ts";

/**
 * One runner of a "many-per-step" pipeline: `startWork`, for an operator
 * that has several copies whose items stay in order. `runWorks` starts
 * `concurrent` of them over the same `works`.
 *
 * What it does differently:
 *
 * - Only a step's oldest item goes on (`oldestWrite`): a step's copies are
 *   kept in the order they got their items (`toEnd`).
 * - A runner whose item waits for an older one stays with it: nothing new
 *   is read meanwhile (`isHeldBack`), so the pipeline holds `concurrent`
 *   items.
 * - After a failure, an earlier item of the failed step also comes out
 *   before the error.
 * - An item on its way to the reader counts as a call (`give`), so the
 *   other runners wait for it and don't end.
 * - A copy that is done ends its step: what is above it is closed, and its
 *   copies that still wait for an item are told the end.
 */
export async function* startWork2(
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

  /**
   * Of each step, the work whose item may go on: its oldest. A step's
   * copies are in the order they got their items (`toEnd`), so that is the
   * first one that doesn't wait for an item. While it is still in its
   * call, nothing of its step goes on.
   */
  function oldestWrite(): PipelineWork[][] {
    return works.map((group) => {
      const oldest = group.find((work) => !PipelineWork.isRead(work));
      return oldest && PipelineWork.isWrite(oldest) ? [oldest] : [];
    });
  }
  /**
   * Whether a step holds an item that waits for an older one of the same
   * step. The runner that brought it stays with it: nothing new is read.
   */
  function isHeldBack() {
    return works.some((group) => {
      const oldest = group.find((work) => !PipelineWork.isRead(work));
      return (
        !!oldest &&
        !PipelineWork.isWrite(oldest) &&
        group.some(PipelineWork.isWrite)
      );
    });
  }
  /** Behind the copies of its step that already have an item. */
  function toEnd(work: PipelineWork) {
    const group = getAt(works, work.index);
    group.push(...group.splice(group.indexOf(work), 1));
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
        // Its step takes no more items, so nothing above it is needed any
        // more. Its copies that still wait for an item are now last, and
        // are told the end (below).
        const above = works.splice(doneWork.index + 1);
        if (group.length === 0) works.splice(doneWork.index);
        await Promise.all(above.flat().map(PipelineWork.closeWork));
        continue;
      }
    }
    const writeWork = oldestWrite();
    {
      const writeGroup = getAt(writeWork, 0);
      if (writeGroup.length) {
        const write = getAt(writeGroup, 0);
        assertIsWriteResult(write.result);
        const data = write.result.value.data;
        write.result = undefined;
        write.give();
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
      // A last operator's item is on the way to the reader.
      const isGiving = getAt(works, 0).some((work) => work.isGiving);
      // An operator after the failed one has an item unless it waits for
      // one, and so does a copy of the failed one's own step that got its
      // item earlier.
      const group = getAt(works, thrownWork.index);
      const earlier = group.slice(0, group.indexOf(thrownWork));
      const isAhead = [
        ...flatWork(works, 0, thrownWork.index),
        ...earlier,
      ].some((work) => !PipelineWork.isRead(work));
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
        toEnd(read);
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
          toEnd(tail);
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
        if (isWanted && !isHeldBack()) {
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
