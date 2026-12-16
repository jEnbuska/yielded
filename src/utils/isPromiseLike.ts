/** Whether `value` is something `await` waits for, as `Awaited<T>` reads it. */
export function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    ((typeof value === "object" && value !== null) ||
      typeof value === "function") &&
    typeof (value as PromiseLike<unknown>).then === "function"
  );
}
