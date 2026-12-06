/**
 * Does nothing with the error it's given, for a promise whose rejection has
 * no caller left to reach, or that's only ever raced: `promise.catch(
 * ignoreError)` keeps it from being reported as unhandled.
 */
export function ignoreError(_error: unknown): void {}
