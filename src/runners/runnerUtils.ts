// What the runners of more than one order ask of the jobs.
import { PipelineJob } from "./PipelineJob.ts";

export function findJob(
  jobs: PipelineJob[][],
  predicate: (job: PipelineJob) => boolean,
) {
  for (let i = 0; i < jobs.length; i++) {
    const group = jobs[i]!;
    for (let j = 0; j < group.length; j++) {
      const job = group[j]!;
      if (predicate(job)) return job; // the first one: the furthest down
    }
  }
}

export function findRead(group: PipelineJob[]): PipelineJob | undefined {
  return group.find(PipelineJob.isRead); // a copy of the step that waits for an item
}

export function isNotNil<T>(data: T): data is NonNullable<T> {
  return data != null;
}
