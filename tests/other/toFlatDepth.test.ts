import { describe, expect, test } from "vitest";
import { toFlatDepth } from "../../src/generators/apply/utils/flat.ts";

// toFlatDepth coerces flat's depth the way Array.prototype.flat does.
describe("toFlatDepth", () => {
  test("undefined is 1", () => {
    expect(toFlatDepth()).toBe(1);
    expect(toFlatDepth(undefined)).toBe(1);
  });

  test("integers and Infinity are kept", () => {
    expect(toFlatDepth(0)).toBe(0);
    expect(toFlatDepth(1)).toBe(1);
    expect(toFlatDepth(3)).toBe(3);
    expect(toFlatDepth(-2)).toBe(-2);
    expect(toFlatDepth(Infinity)).toBe(Infinity);
    expect(toFlatDepth(-Infinity)).toBe(-Infinity);
  });

  test("NaN and null are 0", () => {
    expect(toFlatDepth(NaN)).toBe(0);
    expect(toFlatDepth(null as unknown as number)).toBe(0);
  });

  test("fractions are truncated toward 0", () => {
    expect(toFlatDepth(0.5)).toBe(0);
    expect(toFlatDepth(0.99)).toBe(0);
    expect(toFlatDepth(1.5)).toBe(1);
    expect(toFlatDepth(-0.5)).toBe(-0);
    expect(toFlatDepth(-1.5)).toBe(-1);
  });

  test("other values are converted to a number first", () => {
    expect(toFlatDepth("2" as unknown as number)).toBe(2);
    expect(toFlatDepth("" as unknown as number)).toBe(0);
    expect(toFlatDepth("a" as unknown as number)).toBe(0);
    expect(toFlatDepth(true as unknown as number)).toBe(1);
  });

  test("matches Array.prototype.flat", () => {
    const data = [1, [2, [3, [4]]]];
    const depths: unknown[] = [undefined, NaN, null, 0.5, -1, 1.5, "2", 9];
    for (const depth of depths) {
      expect(data.flat(toFlatDepth(depth as number))).toStrictEqual(
        data.flat(depth as number),
      );
    }
  });
});
