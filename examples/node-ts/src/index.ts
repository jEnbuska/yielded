import { Yielded } from "@jenbuska/yielded";

// A sync source: filter even numbers and double them
const evens = await Yielded(
  [1, 2, 3, 4, 5, 6],
  Yielded.filter((n) => n % 2 === 0),
  Yielded.map((n) => n * 2),
).toArray();

console.log("Evens x2:", evens); // [4, 8, 12]

// Several operators: take the first 3 odd numbers
const odds = await Yielded(
  [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  Yielded.filter((n) => n % 2 !== 0),
  Yielded.take(3),
).toArray();

console.log("First 3 odds:", odds); // [1, 3, 5]

// An async source: uppercase words from an async generator
const upper = await Yielded(
  (async function* () {
    yield "hello";
    yield "yielded";
    yield "world";
  })(),
  Yielded.map((s) => s.toUpperCase()),
).toArray();

console.log("Uppercased:", upper); // ["HELLO", "YIELDED", "WORLD"]

// Yielded.resolve(operator): await what the mapper returns
const lengths = await Yielded(
  ["a", "bb", "ccc"],
  Yielded.resolve(Yielded.map(async (s) => s.length)),
  Yielded.filter((length) => length > 1),
).toArray();

console.log("Lengths over 1:", lengths); // [2, 3]

// groupBy: group numbers by even/odd
const grouped = await Yielded([1, 2, 3, 4, 5]).groupBy((n) =>
  n % 2 === 0 ? "even" : "odd",
);

console.log("Grouped:", grouped); // { odd: [1, 3, 5], even: [2, 4] }

const expected = JSON.stringify([
  [4, 8, 12],
  [1, 3, 5],
  ["HELLO", "YIELDED", "WORLD"],
  [2, 3],
  { odd: [1, 3, 5], even: [2, 4] },
]);
if (JSON.stringify([evens, odds, upper, lengths, grouped]) !== expected) {
  throw new Error("A pipeline gave an unexpected result");
}

console.log("All checks passed ✓");
