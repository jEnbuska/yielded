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

export type NotEmptyArray<T> = [T, ...T[]];

function assertIsNotEmptyArray<T>(arr: T[]): asserts arr is NotEmptyArray<T> {
  if (isNotEmptyArray(arr)) return;
  throw new Error("Expected array to not be empty");
}
export function isNotEmptyArray<T>(arr: T[]): arr is NotEmptyArray<T> {
  return !!arr.length;
}

export function asNotEmptyArray<T>(arr: T[]): NotEmptyArray<T> {
  assertIsNotEmptyArray(arr);
  return arr;
}
export function removeAt(arr: any[], index: number) {
  if (!(index in arr)) {
    throw new TypeError(
      `Index ${index} does not exists in array with length ${arr.length}`,
    );
  }
  arr.splice(index, 1);
}
