// The CIP-30 wallets the browser has, read straight from window.cardano so
// listing them doesn't load the chain code.

export type Installed = { id: string; name: string; icon: string };

type Injected = { name?: unknown; icon?: unknown; enable?: unknown };

export function installedWallets(): Installed[] {
  const cardano = (globalThis as { cardano?: Record<string, Injected> }).cardano ?? {};
  return Object.entries(cardano)
    .filter(([, w]) => w && typeof w.enable === "function" && typeof w.name === "string" && typeof w.icon === "string")
    .map(([id, w]) => ({ id, name: w.name as string, icon: w.icon as string }));
}
