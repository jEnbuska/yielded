// The functions that can be given to an operator: the ones that come with the
// playground, and the ones its user adds. Both are code that is compiled the
// same way, so a function's tooltip shows what really runs.

/** What a function is for, which decides the operators that take it. */
export type FnKind =
  | "mapper"
  | "predicate"
  | "flatMapper"
  | "pairwise"
  | "batcher";

export type Fn = {
  name: string;
  kind: FnKind;
  code: string;
  isAsync: boolean;
  isCustom: boolean;
  call: (...args: any[]) => unknown;
};

export const kindLabels: Record<FnKind, string> = {
  mapper: "Mappers: (item, index) => value",
  predicate: "Predicates: (item, index) => boolean",
  flatMapper: "flatMap mappers: (item, index) => items",
  pairwise: "Pairwise mappers: (previous, next) => value",
  batcher: "batch predicates: (group, next, index) => boolean",
};

export const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * The number an item stands for, so that every function works with what any
 * other gives: a number is itself, an array is its sum, and an object is its
 * `id`.
 */
const num = (item: unknown): number => {
  if (typeof item === "number") return item;
  if (Array.isArray(item)) {
    return item.reduce((total: number, one) => total + num(one), 0);
  }
  if (item && typeof item === "object" && "id" in item) return num(item.id);
  return Number(item);
};

const AsyncFunction = (async () => {}).constructor;

/** Compiles a function's code. It can use `num(item)` and `sleep(ms)`. */
export function compile(
  name: string,
  kind: FnKind,
  code: string,
  isCustom: boolean,
): Fn {
  const call: unknown = new Function("num", "sleep", `return (${code}\n);`)(
    num,
    sleep,
  );
  if (typeof call !== "function") {
    throw new TypeError("The code must be a function, such as (n) => n * 2");
  }
  if (!/^[A-Za-z_$][\w$]*$/.test(name)) {
    throw new TypeError("The name must be one word, such as triple");
  }
  const isAsync = call instanceof AsyncFunction || /\bPromise\b/.test(code);
  if (isAsync && kind === "batcher") {
    // `batch` doesn't await its predicate: a Promise would always be truthy.
    throw new TypeError("A batch predicate answers at once: it can't be async");
  }
  return { name, kind, code, isCustom, isAsync, call: call as Fn["call"] };
}

const presets: Record<FnKind, Record<string, string>> = {
  mapper: {
    double: `(n) => num(n) * 2`,
    square: `(n) => num(n) ** 2`,
    addOne: `(n) => num(n) + 1`,
    negate: `(n) => -num(n)`,
    addIndex: `(n, index) => num(n) + index * 100`,
    toUser: `(n) => ({ id: num(n), name: "User " + num(n) })`,
    toPair: `(n) => [num(n), num(n) * 10]`,
    log: `(n) => console.log(n)`,
    failAtThree: `(n) => {
  if (num(n) === 3) throw new Error("failed at 3");
  return n;
}`,
    fetchUser: `async (id) => {
  await sleep(num(id) % 2 ? 50 : 30);
  return { id: num(id), name: "User " + num(id) };
}`,
    enrichUserDetails: `async (user) => {
  await sleep(30);
  return { ...user, id: num(user), posts: num(user) * 2 };
}`,
    slowDouble: `async (n) => {
  await sleep(40);
  return num(n) * 2;
}`,
    quickSquare: `async (n) => {
  await sleep(10);
  return num(n) ** 2;
}`,
    slowerForSmall: `async (n) => {
  await sleep(Math.max(5, 80 - num(n) * 10));
  return n;
}`,
    saveToDb: `async (n) => {
  await sleep(20);
}`,
    // The callbacks of docs/concurrency-decisions.md, with its times.
    fetch: `async (n) => {
  await sleep(60);
  return n;
}`,
    save: `async (n) => {
  await sleep(20);
  return n;
}`,
    slowSave: `async (n) => {
  await sleep(90);
  return n;
}`,
    failingFetch: `async (n) => {
  await sleep(25);
  if (num(n) === 3) throw new Error("fetch failed for 3");
  return n;
}`,
  },
  predicate: {
    isEven: `(n) => num(n) % 2 === 0`,
    isOdd: `(n) => num(n) % 2 !== 0`,
    isOverThree: `(n) => num(n) > 3`,
    isUnderFive: `(n) => num(n) < 5`,
    isPrime: `(n) => {
  const value = num(n);
  if (value < 2) return false;
  for (let d = 2; d * d <= value; d++) if (value % d === 0) return false;
  return true;
}`,
    isFirstThree: `(n, index) => index < 3`,
    always: `() => true`,
    never: `() => false`,
    check: `async (n) => {
  await sleep(20);
  return true;
}`,
    checkIsExistingUserId: `async (id) => {
  await sleep(15);
  return num(id) % 4 !== 0;
}`,
    isOnline: `async (n) => {
  await sleep(25);
  return num(n) % 3 !== 0;
}`,
    slowCheck: `async (n) => {
  await sleep(60);
  return true;
}`,
    slowForThree: `async (n) => {
  await sleep(num(n) === 3 ? 60 : 5);
  return true;
}`,
    isStillValid: `async (n) => {
  await sleep(15);
  return num(n) < 5;
}`,
  },
  flatMapper: {
    twice: `(n) => [n, n]`,
    withNext: `(n) => [num(n), num(n) + 1]`,
    itemsOf: `(n) => (Array.isArray(n) ? n : [n])`,
    divisors: `(n) => {
  const value = num(n);
  return Array.from({ length: value }, (_, i) => i + 1).filter(
    (d) => value % d === 0,
  );
}`,
    countUpTo: `(n) => Array.from({ length: Math.min(num(n), 5) }, (_, i) => i + 1)`,
    nothing: `() => []`,
  },
  pairwise: {
    sum: `(previous, next) => num(previous) + num(next)`,
    difference: `(previous, next) => num(next) - num(previous)`,
    toPairs: `(previous, next) => [previous, next]`,
    larger: `(previous, next) => Math.max(num(previous), num(next))`,
    isIncreasing: `(previous, next) => num(next) > num(previous)`,
    slowSum: `async (previous, next) => {
  await sleep(30);
  return num(previous) + num(next);
}`,
  },
  batcher: {
    inPairs: `(group) => group.length < 2`,
    inThrees: `(group) => group.length < 3`,
    sameParity: `(group, next) => num(group[0]) % 2 === num(next) % 2`,
    whileIncreasing: `(group, next) => num(next) > num(group.at(-1))`,
    sumUnderTen: `(group, next) => num(group) + num(next) < 10`,
  },
};

export const presetFns: Fn[] = Object.entries(presets).flatMap(
  ([kind, byName]) =>
    Object.entries(byName).map(([name, code]) =>
      compile(name, kind as FnKind, code, false),
    ),
);

const storageKey = "yielded-playground-functions";
type IStored = Pick<Fn, "name" | "kind" | "code">;

export function loadCustomFns(): Fn[] {
  try {
    const stored: IStored[] = JSON.parse(
      localStorage.getItem(storageKey) ?? "[]",
    );
    return stored.map(({ name, kind, code }) =>
      compile(name, kind, code, true),
    );
  } catch {
    return [];
  }
}

export function saveCustomFns(fns: Fn[]) {
  const stored: IStored[] = fns.map(({ name, kind, code }) => ({
    name,
    kind,
    code,
  }));
  localStorage.setItem(storageKey, JSON.stringify(stored));
}
