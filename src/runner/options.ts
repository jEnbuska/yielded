// The options of `Yielded(source, …operators, options?)` and of
// `Yielded.compose(…operators, options?)`.
import type { ICreateOperator } from "./protocol.ts";
import { isIterator } from "./source.ts";

/**
 * The options are the last argument, when it isn't an operator. A generator
 * isn't either: it's an operator that was started, which can't be started.
 */
export function splitOptions<TOptions>(rest: unknown[]) {
  const last = rest.at(-1);
  const hasOptions =
    rest.length > 0 && typeof last !== "function" && !isIterator(last);
  return {
    operators: (hasOptions
      ? rest.slice(0, -1)
      : rest) as ICreateOperator<any>[],
    options: (hasOptions ? last : undefined) as TOptions | undefined,
  };
}
