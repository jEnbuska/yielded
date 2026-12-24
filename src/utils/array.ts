// Reading an array where a missing item is a bug: these throw, where an
// index gives `undefined`.

export function getFirst<Arr extends any[]>(arr: Arr): Arr[number] {
  if (arr.length === 0) throw new TypeError("getFirst: the array is empty");
  return arr[0]!;
}

export function getLast<Arr extends any[]>(arr: Arr): Arr[number] {
  if (arr.length === 0) throw new TypeError("getLast: the array is empty");
  return arr.at(-1);
}

export function getAt<Arr extends any[]>(arr: Arr, index: number): Arr[number] {
  if (index in arr) return arr[index]!;
  throw new TypeError(
    `getAt: no item at index ${index} in an array of length ${arr.length}`,
  );
}

export type NonEmptyArray<T> = [T, ...T[]];

export function isNonEmptyArray<T>(arr: T[]): arr is NonEmptyArray<T> {
  return !!arr.length;
}
