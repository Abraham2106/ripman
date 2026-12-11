// Browser-safe fixes for talking to a Yaci DevKit devnet through Mesh's
// YaciProvider. Shared by the Node scripts (chain.ts) and the app (app/net.ts).

import type { YaciProvider } from "@meshsdk/core";

// Ogmios v5 names for redeemer purposes, as Yaci Store passes them through.
const TAGS: Record<string, "SPEND" | "MINT" | "CERT" | "REWARD" | "VOTE" | "PROPOSE"> = {
  spend: "SPEND",
  mint: "MINT",
  certificate: "CERT",
  publish: "CERT",
  withdraw: "REWARD",
  withdrawal: "REWARD",
  reward: "REWARD",
  vote: "VOTE",
  propose: "PROPOSE",
};

type Budget = { memory: number; steps: number };

/**
 * Yaci Store's provider lacks cost models (the local evaluator needs them)
 * and expects HTTP 202 on submit where Yaci Store answers 200. Same fixes as
 * the ContractsLibrary e2e harness. Its evaluateTx also misreads Yaci Store's
 * answer (a JSON string, and "withdraw" for a withdrawal's scripts), so it is
 * replaced too: that lets a browser, which has no local evaluator set up,
 * have the devnet's node run the scripts.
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
    evaluateTx: async (hex: string) => {
      const res = await fetch(`${base}utils/txs/evaluate`, { method: "POST", headers: { "Content-Type": "application/cbor" }, body: hex });
      const text = await res.text();
      let answer: unknown = text;
      // The answer is ogmios' JSON, sometimes wrapped in a JSON string.
      while (typeof answer === "string") {
        try {
          answer = JSON.parse(answer);
        } catch {
          break;
        }
      }
      const result = (answer as { result?: { EvaluationResult?: Record<string, Budget> } } | undefined)?.result;
      if (!res.ok || !result?.EvaluationResult) throw new Error(`script evaluation failed: ${text}`);
      return Object.entries(result.EvaluationResult).map(([key, b]) => {
        const [purpose, index] = key.split(":");
        const tag = TAGS[purpose ?? ""];
        if (!tag) throw new Error(`unknown redeemer purpose in the evaluation: ${key}`);
        return { tag, index: Number(index), budget: { mem: b.memory, steps: b.steps } };
      });
    },
  });
  return provider;
}
