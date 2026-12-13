// How the page writes amounts and times. Kept apart from chain.ts so the
// first paint doesn't wait for the chain code.

const scale = 1_000_000n;

export const ada = (value: bigint) => {
  const magnitude = value < 0n ? -value : value;
  const fraction = String(magnitude % scale).padStart(6, "0").replace(/0+$/, "");
  return (value < 0n ? "-" : "") + (magnitude / scale).toLocaleString("en-US")
    + (fraction ? "." + fraction : "") + " ada";
};

export const toLovelace = (adaText: string): bigint => {
  const match = /^([0-9]*)(?:[.]([0-9]{0,6})0*)?$/.exec(adaText.trim());
  if (match) {
    const value = BigInt(match[1] ?? "0") * scale + BigInt((match[2] ?? "").padEnd(6, "0"));
    if (value > 0n) return value;
  }
  throw new Error("Enter a positive ada amount with at most six decimal places.");
};

export const when = (ms: number) => new Date(ms).toLocaleString();

export const netPayout = (face: bigint, bps: number) => face - face * BigInt(bps) / 10_000n;

export function discountedPrice(face: bigint, discountBps: number): string {
  const price = (face * BigInt(10_000 - discountBps) + 5_000n) / 10_000n;
  return (price / scale).toString() + "." + String(price % scale).padStart(6, "0");
}
