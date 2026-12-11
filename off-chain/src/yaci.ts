// Browser-safe fixes for talking to a Yaci DevKit devnet through Mesh's
// YaciProvider. Shared by the Node scripts (chain.ts) and the app (app/net.ts).

import type { YaciProvider } from "@meshsdk/core";

/**
 * Yaci Store's provider lacks cost models (the local evaluator needs them)
 * and expects HTTP 202 on submit where Yaci Store answers 200. Same fixes as
 * the ContractsLibrary e2e harness.
 */
export function patchYaci(provider: YaciProvider, storeUrl: string): YaciProvider {
  const base = storeUrl.endsWith("/") ? storeUrl : `${storeUrl}/`;
  let costModels: Promise<number[][]> | undefined;
  Object.assign(provider, {
    fetchCostModels: () =>
      (costModels ??= fetch(`${base}epochs/latest/parameters`)
        .then((r) => r.json() as Promise<{ cost_models_raw: Record<string, number[]> }>)
        .then(({ cost_models_raw: m }) => [m.PlutusV1, m.PlutusV2, m.PlutusV3])),
    submitTx: async (hex: string) => {
      const res = await fetch(`${base}tx/submit`, { method: "POST", headers: { "Content-Type": "text/plain" }, body: hex });
      const body = await res.text();
      if (!res.ok) throw new Error(`node rejected the transaction (HTTP ${res.status}): ${body}`);
      return body.replace(/"/g, "");
    },
  });
  return provider;
}
