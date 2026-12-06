import type { IAsyncYielded, IYieldedAsyncGenerator } from "./async/types.ts";
import type {
  IParallelYielded,
  IYieldedParallelGenerator,
} from "./parallel/types.ts";
import type { IYielded, IYieldedSyncGenerator } from "./sync/types.ts";

export type IYieldedFlow = "sync" | "async" | "parallel";

/** What an iterator returns when it's done, and what its `next` takes. */
export type INoValue = void | undefined;

export type IMaybeAsync<T> = Promise<T> | T;

export type IMaybeAwaited<T, TFlow extends IYieldedFlow> = TFlow extends "sync"
  ? T
  : Awaited<T>;

export type IYieldedOf<T, TFlow extends IYieldedFlow> = TFlow extends "async"
  ? IAsyncYielded<T>
  : TFlow extends "parallel"
    ? IParallelYielded<T>
    : IYielded<T>;

export type IYieldedGenerator<
  T,
  TFlow extends IYieldedFlow,
> = TFlow extends "async"
  ? IYieldedAsyncGenerator<T>
  : TFlow extends "parallel"
    ? IYieldedParallelGenerator<T>
    : IYieldedSyncGenerator<T>;

export type ICallbackResult<
  T,
  TFlow extends IYieldedFlow,
> = TFlow extends "sync" ? T : IMaybeAsync<T>;

export type IYieldedIterableSource<
  T,
  TFlow extends IYieldedFlow,
> = TFlow extends "sync"
  ? Iterable<T, INoValue, INoValue> | Iterator<T, INoValue, INoValue>
  : | Iterable<IMaybeAsync<T>, INoValue, INoValue>
    | Iterator<IMaybeAsync<T>, INoValue, INoValue>
    | AsyncIterable<IMaybeAsync<T>, INoValue, INoValue>
    | AsyncIterator<IMaybeAsync<T>, INoValue, INoValue>;
