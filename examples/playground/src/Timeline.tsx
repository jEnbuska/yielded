// What happened in a run, as a row of bars for each callback.
import { useEffect, useRef, useState } from "react";
import type { Call, Pipeline, Run } from "./model";

export type Axis = "time" | "order";

const labelWidth = 250;
const rowHeight = 22;
const rowGap = 3;
const lanePad = 7;
/** A gap shorter than this isn't shown as waiting, in milliseconds. */
const shortestWait = 1.5;

/** A short name for an item, to fit in a bar. */
function itemLabel(item: unknown): string {
  if (typeof item === "number") return `${item}`;
  if (item instanceof Promise) return "Promise";
  if (Array.isArray(item)) return `[${item.map(itemLabel).join(",")}]`;
  if (item && typeof item === "object" && "id" in item) return `#${item.id}`;
  return String(item);
}

type IBar = {
  call: Call;
  row: number;
  /** When the next operator took what it gave, if that took a while. */
  waitUntil?: { time: number; seq: number };
};

/**
 * Finds for each call when the next lane took what it passed on, and puts the
 * calls of a lane on as few rows as they fit on.
 */
function layOut(run: Run) {
  const byLane = new Map(run.lanes.map(({ id }) => [id, [] as IBar[]]));
  for (const call of run.calls) byLane.get(call.lane)?.push({ call, row: 0 });

  run.lanes.forEach(({ id }, index) => {
    const next = run.lanes[index + 1];
    if (!next) return;
    const taken = new Set<Call>();
    const later = byLane.get(next.id)!;
    for (const bar of byLane.get(id)!) {
      for (const output of bar.call.outputs) {
        const taker = later.find(
          ({ call }) =>
            !taken.has(call) &&
            call.startSeq > bar.call.endSeq &&
            Object.is(call.item, output),
        )?.call;
        if (!taker) continue;
        taken.add(taker);
        if (taker.start - bar.call.end < shortestWait) continue;
        bar.waitUntil = { time: taker.start, seq: taker.startSeq };
      }
    }
  });

  return run.lanes.map((lane) => {
    const bars = byLane.get(lane.id)!;
    /** Where the last bar of each row ends. */
    const rowEnds: number[] = [];
    for (const bar of bars.toSorted(
      (a, b) => a.call.startSeq - b.call.startSeq,
    )) {
      const row = rowEnds.findIndex((end) => end <= bar.call.startSeq);
      bar.row = row === -1 ? rowEnds.length : row;
      rowEnds[bar.row] = bar.waitUntil?.seq ?? bar.call.endSeq;
    }
    return { lane, bars, rows: Math.max(1, rowEnds.length) };
  });
}

/** Steps for the time axis that give 5 to 10 ticks. */
function tickStep(duration: number) {
  for (const step of [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000]) {
    if (duration / step <= 10) return step;
  }
  return 5000;
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(960);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.max(480, entry!.contentRect.width)),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

export function Timeline(props: { run: Run; pipeline: Pipeline; axis: Axis }) {
  const { run, pipeline, axis } = props;
  const [ref, width] = useWidth();
  const laid = layOut(run);
  const plotWidth = width - labelWidth - 12;
  const total = axis === "time" ? Math.max(run.duration, 1) : run.seqEnd;
  const x = (value: number) => labelWidth + (value / total) * plotWidth;

  let y = 8;
  const lanes = laid.map((one) => {
    const top = y;
    const height = one.rows * (rowHeight + rowGap) - rowGap + lanePad * 2;
    y += height;
    return { ...one, top, height };
  });
  const axisY = y + 4;
  const step = tickStep(run.duration);
  const ticks =
    axis === "time"
      ? Array.from(
          { length: Math.floor(run.duration / step) + 1 },
          (_, index) => index * step,
        )
      : [];
  const own =
    pipeline.concurrent === 1
      ? "one at a time"
      : `up to ${pipeline.concurrent}`;

  return (
    <div ref={ref} className="timeline">
      <svg width={width} height={axisY + 24} role="img">
        <title>When each callback of the pipeline ran</title>
        {ticks.map((tick) => (
          <g key={tick}>
            <line
              className="tick"
              x1={x(tick)}
              x2={x(tick)}
              y1={4}
              y2={axisY}
            />
            <text className="tick-label" x={x(tick)} y={axisY + 14}>
              {tick}
              {tick === ticks.at(-1) ? " ms" : ""}
            </text>
          </g>
        ))}
        {axis === "order" && (
          <text className="tick-label left" x={labelWidth} y={axisY + 14}>
            In the order things happened, not to scale in time
          </text>
        )}
        {lanes.map(({ lane, bars, top, height }, index) => {
          const kind =
            lane.id === "source" || lane.id === "result"
              ? "edge"
              : lane.depth > 0
                ? "inside"
                : "own";
          return (
            <g key={lane.id} className={`lane ${kind}`}>
              {index % 2 === 0 && (
                <rect
                  className="stripe"
                  x={0}
                  y={top}
                  width={width}
                  height={height}
                />
              )}
              {lane.depth > 0 && (
                <rect
                  className="depth"
                  x={4}
                  y={top + 3}
                  width={3}
                  height={height - 6}
                />
              )}
              <text
                className="lane-label"
                x={14 + lane.depth * 10}
                y={top + lanePad + 15}
              >
                {lane.label.length > 30
                  ? `${lane.label.slice(0, 29)}…`
                  : lane.label}
                <title>{lane.label}</title>
              </text>
              {lane.inside && height > 44 && (
                <text
                  className="lane-note"
                  x={14 + lane.depth * 10}
                  y={top + lanePad + 31}
                >
                  {lane.inside}
                </text>
              )}
              {bars.map(({ call, row, waitUntil }) => {
                const from = x(axis === "time" ? call.start : call.startSeq);
                const to = x(axis === "time" ? call.end : call.endSeq);
                const barWidth = Math.max(to - from, 3);
                const barY = top + lanePad + row * (rowHeight + rowGap);
                const label = itemLabel(call.item);
                const waitTo = waitUntil
                  ? x(axis === "time" ? waitUntil.time : waitUntil.seq)
                  : 0;
                const waitFrom = from + barWidth;
                return (
                  <g key={call.startSeq}>
                    <rect
                      className={call.failed ? "bar failed" : "bar"}
                      x={from}
                      y={barY}
                      width={barWidth}
                      height={rowHeight}
                      rx={3}
                    >
                      <title>
                        {`${lane.label} with ${label}: ${call.start.toFixed(1)} to ${call.end.toFixed(1)} ms${call.failed ? ", failed" : ""}`}
                      </title>
                    </rect>
                    {barWidth > label.length * 7 + 6 && (
                      <text
                        className="bar-label"
                        x={from + barWidth / 2}
                        y={barY + 15}
                      >
                        {label}
                      </text>
                    )}
                    {waitUntil && waitTo - waitFrom > 2 && (
                      <rect
                        className="waiting"
                        x={waitFrom}
                        y={barY}
                        width={waitTo - waitFrom}
                        height={rowHeight}
                        rx={3}
                      >
                        <title>
                          {`${label} was ready at ${call.end.toFixed(1)} ms, and went on at ${waitUntil.time.toFixed(1)} ms`}
                        </title>
                      </rect>
                    )}
                  </g>
                );
              })}
            </g>
          );
        })}
      </svg>
      <div className="legend">
        <span>
          <i className="swatch own" />
          Pipeline's own: {own}
        </span>
        <span>
          <i className="swatch inside" />
          Inside a compose: counted with them
        </span>
        <span>
          <i className="swatch waiting" />
          Ready, but waiting
        </span>
        <span>
          <i className="swatch failed" />
          Failed
        </span>
      </div>
    </div>
  );
}
