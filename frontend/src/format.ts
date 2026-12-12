// How the page writes amounts and times. Kept apart from chain.ts so the
// first paint doesn't wait for the chain code.

export const ada = (l: bigint) =>
  `${(Number(l) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 })} ada`;

export const toLovelace = (adaText: string): bigint => {
  const n = Number(adaText);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`"${adaText}" is not an amount in ada.`);
  return BigInt(Math.round(n * 1e6));
};

export const when = (ms: number) => new Date(ms).toLocaleString();
