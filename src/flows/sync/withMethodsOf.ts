/**
 * Gives `target` the `return()` and `throw()` of `iterator`, bound to it,
 * where `iterator` has them, and nothing where it hasn't: what closes or
 * throws into `target` reaches `iterator`, and finds no method where it
 * would find none on `iterator`. The language looks them up the same way
 * (its `GetMethod`), so a sync pipeline has those of its last step (#411):
 * with no steps, those of `Iterator.from(source)`.
 */
export function withMethodsOf<TTarget extends object>(
  target: TTarget,
  iterator: Iterator<unknown>,
): TTarget {
  for (const name of ["return", "throw"] as const) {
    const method = iterator[name];
    if (method == null) continue;
    Object.defineProperty(target, name, {
      value: method.bind(iterator),
      configurable: true,
      writable: true,
    });
  }
  return target;
}
