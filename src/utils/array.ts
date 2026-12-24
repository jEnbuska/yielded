// Reading an array where a missing item is a bug: these throw, where an
// index gives `undefined`.

export function getFirst<Arr extends any[]>(arr: Arr): Arr[number] {
  if (arr.length === 0) throw new TypeError("Empty array passed to first");
  return arr[0]!;
}

export function getLast<Arr extends any[]>(arr: Arr): Arr[number] {
  if (arr.length === 0) throw new TypeError("Empty array passed to last");
  return arr.at(-1);
}

export function getAt<Arr extends any[]>(arr: Arr, index: number): Arr[number] {
  if (index in arr) return arr[index]!;
  throw new TypeError(
    `Index ${index} does not exists in array with length ${arr.length}`,
  );
}

export type NonEmptyArray<T> = [T, ...T[]];

export function isNonEmptyArray<T>(arr: T[]): arr is NonEmptyArray<T> {
  return !!arr.length;
}
