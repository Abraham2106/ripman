import { describe, it, expect } from "vitest";
import { marketTotals, quoteClaim } from "./quote.js";

describe("settlement quote in lovelace", () => {
  it.each([
    [99n, 100, 99n, 0n, 99n, 0n],
    [100n, 100, 99n, 1n, 99n, 0n],
    [9007199254740993n, 10000, 1n, 9007199254740993n, 0n, -1n],
    [100000000n, 100, 94000000n, 1000000n, 99000000n, 5000000n],
    [100000099n, 100, 99999999n, 1000000n, 99000099n, -999900n],
    [123456789n, 37, 125000000n, 456790n, 122999999n, -2000001n],
    [9007199254740993n, 125, 8900000000000000n, 112589990684262n, 8894609264056731n, -5390735943269n],
    [10000001n, 0, 9999999n, 0n, 10000001n, 2n],
  ] as const)("quotes %s at %s bps", (face, bps, price, fee, net, margin) => {
    expect(quoteClaim(face, bps, price)).toEqual({face, price, fee, net, margin});
  });

  it("keeps a missing quote distinct from zero", () => {
    expect(quoteClaim(100n, 100).margin).toBeUndefined();
    expect(() => quoteClaim(0n, 100)).toThrow(RangeError);
    expect(() => quoteClaim(1n, 1.5)).toThrow(RangeError);
    expect(() => quoteClaim(1n, 10001)).toThrow(RangeError);
  });

  it("excludes paused, delivered and pending offers from tradable totals", () => {
    expect(marketTotals([
      {purchasable:true, ...quoteClaim(100_000_000n, 100, 94_000_000n)},
      {purchasable:true, price:58_000_000n, net:59_400_000n},
      ...[10n,9n,4n].map(p => ({purchasable:false,price:p*1_000_000n})),
    ])).toEqual({total:5,available:2,blocked:3,asked:152_000_000n,expectedNet:158_400_000n,margin:6_400_000n});
  });
});
