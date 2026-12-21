import {
  closeLine,
  hasLineFailed,
  isLineDone,
  outputOfLine,
  startLine,
  wantsItem,
} from "./line.ts";
import {
  createLine,
  createStation,
  startGenerators,
  type ILine,
  type IPipeline,
  type IStation,
} from "./state.ts";

// --- The lines ---
//
// An ordered pipeline has one line with `concurrent` runners, where no item
// overtakes another. An "unordered" one has up to `concurrent` lines of one
// runner each, with their own generators: none waits for another, so they
// overtake each other, and what is ready goes out.

const maxLines = ({ order, concurrent }: IPipeline) =>
  order === "unordered" ? concurrent : 1;

/** A line over `stations`, whose generators are started. */
export function addLine(pipeline: IPipeline, stations: IStation[]) {
  const { order, concurrent } = pipeline;
  const isOrdered = order !== "unordered";
  const line = createLine({
    stations,
    concurrent: isOrdered ? concurrent : 1,
    copies: order === "many-per-step" ? concurrent : 1,
    // Each line of an "unordered" one has items of its own left. The source
    // is closed when all of them are done.
    closesSource: isOrdered,
    pipeline,
  });
  pipeline.lines.push(line);
  pipeline.starting.push(line);
  pipeline.started++;
  return line;
}
/**
 * Each line after the first has its own generators, which are started as
 * the first one's were.
 */
async function addAnother(pipeline: IPipeline) {
  const own = pipeline.stations.map(({ run }) => createStation(run));
  const line = addLine(pipeline, own);
  const isStopped = () => !pipeline.lines.includes(line);
  await startGenerators(own, isStopped);
  if (!isStopped()) await startLine(line);
}

/** A line that takes an item now, unless one has failed. */
export const taker = (pipeline: IPipeline) =>
  pipeline.hasFailed ? undefined : pipeline.lines.find(wantsItem);
const leave = (pipeline: IPipeline, leaving: (line: ILine) => boolean) => {
  pipeline.lines = pipeline.lines.filter((line) => !leaving(line));
};

/** Finds out what a line has since the pipeline last looked. */
function place(pipeline: IPipeline, line: ILine) {
  const { ready } = pipeline;
  if (hasLineFailed(line) && !pipeline.hasFailed) {
    // Its error goes out after what is ready, and nothing else is begun.
    pipeline.hasFailed = true;
    const stays = (other: ILine) => other === line || ready.includes(other);
    for (const other of pipeline.lines) if (!stays(other)) closeLine(other);
    leave(pipeline, (other) => !stays(other));
  }
  if (outputOfLine(line) && !ready.includes(line)) ready.push(line);
  if (hasLineFailed(line) || !isLineDone(line)) return;
  leave(pipeline, (other) => other === line);
  // An operator in it has returned by itself, so it needs no new item.
  // The lines that have one go on.
  if (pipeline.hasEnded) return;
  pipeline.hasEnded = true;
  const spare = pipeline.lines.filter(
    (other) => wantsItem(other) && !ready.includes(other),
  );
  for (const other of spare) closeLine(other);
  leave(pipeline, (other) => spare.includes(other));
}
/**
 * Looks at every line, and starts another when all of them are busy with
 * an item and nothing waits to go out.
 */
export function settle(pipeline: IPipeline) {
  for (const line of [...pipeline.lines]) {
    if (pipeline.lines.includes(line)) place(pipeline, line);
  }
  pipeline.starting = pipeline.starting.filter(
    (line) => pipeline.lines.includes(line) && !wantsItem(line),
  );
  const { hasEnded, hasFailed, started, starting, ready } = pipeline;
  const canStart = !hasEnded && !hasFailed && started < maxLines(pipeline);
  if (canStart && starting.length === 0 && !taker(pipeline) && !ready[0]) {
    void addAnother(pipeline);
  }
}
