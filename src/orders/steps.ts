import {
  close,
  fail,
  unexpectedMessage,
  type IAnyOperator,
  type IOperatorInput,
  type IOperatorResult,
  type IOperatorSelf,
  type IRunBlock,
  type IRunOperator,
} from "../runner/protocol.ts";

/** A copy of an operator, with at most one item. */
type ICopy = {
  generator: IAnyOperator;
  self: IOperatorSelf;
  /**
   * - `ready`: it can go on, with `resume`;
   * - `waiting`: for an item, if `take` is there, or in a block for something
   *   in it to go on;
   * - `awaiting`: an answer, and nothing else can let it go on;
   * - `holding`: it has `data` for the next operator;
   * - `failed`: with `error`, which waits until the items before it are out;
   * - `closed`: it has returned, or nobody needs it any more.
   */
  state: "ready" | "waiting" | "awaiting" | "holding" | "failed" | "closed";
  resume: () => IOperatorResult;
  /** `resume` gives it its item, so that can be before an earlier one is done. */
  isArrival: boolean;
  /** It hasn't asked for an item yet. */
  isNew: boolean;
  take?: (input: IOperatorInput) => IOperatorResult;
  data?: unknown;
  error?: unknown;
  /** A block: something in it can go on, and nothing in it is in work. */
  isInsideReady: boolean;
  isIdle: boolean;
};

/** An operator, with as many copies as it needs. */
type IStation = {
  run: IRunOperator<any>;
  /** Copies with an item, in the order of the items. */
  busy: ICopy[];
  /** Copies that need one. */
  free: ICopy[];
  /** A block takes items while it has others, so it is there only once. */
  block?: ICopy;
  /** A copy has returned, so there is no point in starting another. */
  hasEnough: boolean;
  /** There are no more items for it. */
  isEnded: boolean;
};

/**
 * `order: "steps"`: several items can be in the same operator at once, but
 * none goes on before an earlier one has. So each operator gets the items in
 * their order, and they come out in it. An operator gets another copy only
 * when all it has are busy, and so what they share, such as what `take` has
 * left, is used in the order of the items too.
 */
export function* runInSteps(
  copies: IRunOperator<any>[],
  count: number,
  self: IOperatorSelf,
): IRunBlock {
  const stations = copies.map((run): IStation => {
    const station: IStation = {
      run,
      busy: [],
      free: [],
      hasEnough: false,
      isEnded: false,
    };
    // One that checks something in its generator throws here.
    startCopy(station);
    return station;
  });
  const last = stations.at(-1)!;
  /** An item that came when there was no room for it any more. */
  let arrived: IOperatorInput | undefined;
  let isEnded = false;

  function startCopy(station: IStation) {
    const copy = {
      state: "ready",
      isArrival: true,
      isNew: true,
      isInsideReady: false,
      isIdle: false,
    } as ICopy;
    copy.self = {
      onReady() {
        copy.isInsideReady = true;
        self.onReady();
      },
    };
    copy.generator = station.run(copy.self);
    const first = copy.generator.next();
    copy.resume = () => first;
    station.busy.push(copy);
  }

  const wants = (copy?: ICopy) => copy?.state === "waiting" && !!copy.take;
  const isIdle = ({ busy, block }: IStation) =>
    busy.length === 0 && (!block || (block.isIdle && wants(block)));
  const isDone = ({ busy, free, block }: IStation) =>
    busy.length + free.length === 0 && !block;

  /** Whether one more item can be in work, at operator `index` or after it. */
  const hasRoom = (index: number) => {
    if (index === 0) {
      return stations.reduce((sum, { busy }) => sum + busy.length, 0) < count;
    }
    // The first one in line that only waits for the next operator to take what
    // it has doesn't count: it has to be able to, or nothing would go on.
    const inWork = stations.flatMap(({ busy }) =>
      busy.filter((copy, place) => place > 0 || copy.state !== "holding"),
    );
    return (
      inWork.length < count ||
      stations.slice(index).every(({ busy }) => busy.length === 0)
    );
  };
  const accepts = (index: number) => {
    const { block, free } = stations[index]!;
    return block ? wants(block) : free.length > 0 && hasRoom(index);
  };
  /** It has nobody for an item that is there for it, and may have one more. */
  const needsCopy = (index: number) => {
    const { busy, free, block, hasEnough, isEnded: isOver } = stations[index]!;
    if (block || hasEnough || isOver || free.length > 0) return false;
    return !busy.some((copy) => copy.isNew) && hasRoom(index);
  };

  const give = (copy: ICopy, input: IOperatorInput) => {
    const { take } = copy;
    copy.take = undefined;
    copy.isIdle = false;
    copy.state = "ready";
    copy.isArrival = true;
    copy.resume = () => take!(input);
  };
  const giveTo = (index: number, input: IOperatorInput) => {
    const { block, free, busy } = stations[index]!;
    if (block) return give(block, input);
    const copy = free.shift()!;
    busy.push(copy);
    give(copy, input);
  };

  const waitForAnswer = (copy: ICopy, data: unknown) => {
    const goOnWith = (resume: ICopy["resume"]) => {
      // It may have been closed in the meantime.
      if (copy.state !== "awaiting") return;
      copy.state = "ready";
      copy.isArrival = false;
      copy.resume = resume;
      self.onReady();
    };
    copy.state = "awaiting";
    Promise.resolve(data).then(
      (answer) => goOnWith(() => copy.generator.next(answer)),
      (error: unknown) =>
        goOnWith(() => {
          throw error;
        }),
    );
  };

  const closeCopies = (dropped: ICopy[]) => {
    for (const copy of dropped.toReversed()) {
      copy.state = "closed";
      copy.isInsideReady = false;
      close(copy.generator);
    }
  };
  /** Drops what the operators before `index` are doing: nobody wants it. */
  const closeBefore = (index: number) => {
    for (const station of stations.slice(0, index).reverse()) {
      const { busy, free, block } = station;
      closeCopies([...free.splice(0), ...busy.splice(0)]);
      if (block) closeCopies([block]);
      station.block = undefined;
      station.hasEnough = true;
    }
  };

  /** Does what a copy of operator `index` asks for. */
  const handle = (index: number, copy: ICopy, result: IOperatorResult) => {
    const station = stations[index]!;
    const { generator } = copy;
    const leave = () => {
      const place = station.busy.indexOf(copy);
      if (place !== -1) station.busy.splice(place, 1);
    };
    while (!result.done && result.value?.type === "TAP") {
      const { data } = result.value;
      if (copy !== station.block && copy !== station.busy[0]) {
        // What it does with the answer has to wait for the items before it.
        copy.state = "ready";
        copy.isArrival = false;
        copy.resume = () => generator.next(data);
        return;
      }
      result = generator.next(data);
    }
    if (result.done) {
      leave();
      copy.state = "closed";
      station.hasEnough = true;
      if (copy === station.block) station.block = undefined;
      if (isDone(station)) closeBefore(index);
      return;
    }
    // Optional, for a bare `yield`.
    const message = result.value;
    switch (message?.type) {
      case "READ":
        leave();
        station.free.push(copy);
        copy.isNew = false;
        copy.state = "waiting";
        // The end is a return(), so a `finally` block can give what it holds.
        copy.take = (input) =>
          input.done ? generator.return() : generator.next(input.value);
        return;
      case "WAIT":
        leave();
        station.block = copy;
        copy.state = "waiting";
        copy.isIdle = message.isIdle;
        if (message.wantsItem) copy.take = (input) => generator.next(input);
        return;
      case "WRITE":
        copy.state = "holding";
        copy.data = message.data;
        return;
      case "RESOLVE":
        return waitForAnswer(copy, message.data);
      default:
        throw unexpectedMessage(message);
    }
  };

  const resume = (index: number, copy: ICopy) => {
    try {
      handle(index, copy, copy.resume());
    } catch (error) {
      copy.state = "failed";
      copy.error = error;
      // Those have later items, which would never get there.
      const { busy, free } = stations[index]!;
      closeCopies([...free.splice(0), ...busy.splice(busy.indexOf(copy) + 1)]);
      stations[index]!.hasEnough = true;
      closeBefore(index);
    }
  };
  const goOnAfterWrite = (copy: ICopy) => {
    copy.state = "ready";
    copy.isArrival = false;
    copy.resume = () => copy.generator.next(undefined);
  };

  /** What operator `index` can do, if anything. */
  const turnOf = (index: number): (() => void) | undefined => {
    const station = stations[index]!;
    const { busy, free, block } = station;
    const isLast = index === stations.length - 1;
    const first = block ?? busy[0];
    if (first?.state === "holding" && !isLast) {
      if (accepts(index + 1)) {
        return () => {
          giveTo(index + 1, { done: false, value: first.data });
          goOnAfterWrite(first);
        };
      }
    }
    if (block) {
      if (block.state === "ready") return () => resume(index, block);
      if (block.isInsideReady) {
        return () => {
          block.isInsideReady = false;
          if (!block.self.goOn!() || block.state !== "waiting") return;
          block.take = undefined;
          block.isIdle = false;
          goOnAfterWrite(block);
        };
      }
      if (station.isEnded && wants(block)) {
        return () => give(block, { done: true, value: undefined });
      }
    }
    const ready = busy.find(
      (copy, place) =>
        copy.state === "ready" && (place === 0 || copy.isArrival),
    );
    if (ready) return () => resume(index, ready);
    if (station.isEnded && free.length > 0) {
      return () => giveTo(index, { done: true, value: undefined });
    }
    if (isDone(station) && !isLast && !stations[index + 1]!.isEnded) {
      return () => void (stations[index + 1]!.isEnded = true);
    }
    const before = stations[index - 1];
    const isWaitedFor =
      index === 0
        ? !isEnded
        : (before!.block ?? before!.busy[0])?.state === "holding";
    if (isWaitedFor && needsCopy(index)) return () => startCopy(station);
    return undefined;
  };
  /** The furthest down that can do something. */
  const nextTurn = () => {
    for (let index = stations.length - 1; index >= 0; index--) {
      const turn = turnOf(index);
      if (turn) return turn;
    }
    return undefined;
  };

  self.goOn = () => {
    nextTurn()?.();
    if (nextTurn()) self.onReady();
    return true;
  };

  const findFailed = () => {
    for (const [index, { busy, block }] of stations.entries()) {
      const copy = block ?? busy[0];
      if (copy?.state === "failed") {
        return stations.slice(index + 1).every(isIdle) ? copy : undefined;
      }
    }
    return undefined;
  };

  try {
    // Nothing is run before the first read.
    yield { type: "TAP", data: undefined };
    self.onReady();
    while (true) {
      const output = last.block ?? last.busy[0];
      const failed = findFailed();
      if (output?.state === "holding") {
        yield { type: "WRITE", data: output.data };
        goOnAfterWrite(output);
        self.onReady();
      } else if (isDone(last)) {
        return;
      } else if (failed) {
        throw failed.error;
      } else if (arrived && accepts(0)) {
        giveTo(0, arrived);
        arrived = undefined;
        self.onReady();
      } else {
        const input: IOperatorInput | undefined = yield {
          type: "WAIT",
          wantsItem: !isEnded && !arrived && accepts(0),
          isIdle: !arrived && stations.every(isIdle),
        };
        if (input?.done) {
          isEnded = true;
          stations[0]!.isEnded = true;
          self.onReady();
        } else if (input) arrived = input;
      }
    }
  } catch (error) {
    for (const { busy, free, block } of stations.toReversed()) {
      for (const { generator } of [...busy, ...free]) fail(generator, error);
      if (block) fail(block.generator, error);
    }
    throw error;
  } finally {
    closeBefore(stations.length);
  }
}
