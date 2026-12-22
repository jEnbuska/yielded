// What the runners of more than one order ask of the works.
import { PipelineWork } from "./PipelineWork.ts";

export function findWork(
  works: PipelineWork[][],
  predicate: (work: PipelineWork) => boolean,
) {
  for (let i = 0; i < works.length; i++) {
    const group = works[i]!;
    for (let j = 0; j < group.length; j++) {
      const work = group[j]!;
      if (predicate(work)) return work; // the first one: the furthest down
    }
  }
}

export function findRead(group: PipelineWork[]): PipelineWork | undefined {
  return group.find(PipelineWork.isRead); // a copy of the step that waits for an item
}

export function isNotNil<T>(data: T): data is NonNullable<T> {
  return data != null;
}
