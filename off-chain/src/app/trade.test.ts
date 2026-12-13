import { describe, expect, it, vi } from "vitest";
import { pubKeyAddress, serializeAddressObj } from "@meshsdk/core";
import { ClaimError, Ripman, type Listing } from "./index.js";

// Exercise Ripman and the actual offer builders. Only the Mesh transaction
// recorder, chain, wallet and verification responses are simulated.
const keyHash = "11".repeat(28);
const seller = serializeAddressObj(pubKeyAddress(keyHash), 0);
const hash = "aa".repeat(32);
const utxo = (txHash: string) => ({
  input: { txHash, outputIndex: 0 },
  output: { address: seller, amount: [{ unit: "lovelace", quantity: "5000000" }] },
});
const listing: Listing = { unit: "ab".repeat(36), seller, price: 5_000_000n, utxo: utxo("list") };
const live = { ...listing, inspection: { backing: { txHash: "back", outputIndex: 1 } } };

function harness() {
  const calls = ["readOnlyTxInReference", "spendingPlutusScriptV3", "txIn", "txInInlineDatumPresent",
    "txInRedeemerValue", "txInScript", "txOut", "requiredSignerHash", "txInCollateral", "changeAddress", "selectUtxosFrom"];
  const tb = Object.fromEntries(calls.map(name => [name, vi.fn().mockReturnThis()]));
  tb.complete = vi.fn(async () => "unsigned");
  const provider = {
    submitTx: vi.fn(async () => hash),
    fetchUTxOs: vi.fn(async () => [utxo(hash)]),
  };
  const wallet = {
    getChangeAddress: async () => seller,
    getCollateral: async () => [utxo("collateral")],
    getUtxos: async () => [utxo(hash)],
    signTx: vi.fn(async () => "signed"),
  };
  const claims = { requireOffer: vi.fn() };
  const app: Ripman = Object.assign(Object.create(Ripman.prototype), {
    net: { networkId: 0, provider }, offer: {code:"test"}, claims, builder: () => tb,
  });
  return { app, tb, provider, wallet, claims };
}

describe("trade lifecycle", () => {
  it("keeps cancellation independent of purchase evidence", async () => {
    const { app, tb, provider, wallet, claims } = harness();
    await expect(app.cancel(wallet, listing)).resolves.toBe(hash);
    expect(claims.requireOffer).not.toHaveBeenCalled();
    expect(tb.requiredSignerHash).toHaveBeenCalledWith(keyHash);
    expect(provider.submitTx).toHaveBeenCalledWith("signed");
    expect(provider.fetchUTxOs).toHaveBeenCalledWith(hash);
  });

  it("checks the original quote after building and stops before the wallet", async () => {
    const { app, tb, wallet, claims, provider } = harness();
    claims.requireOffer.mockResolvedValueOnce(live).mockRejectedValueOnce(new ClaimError("changed"));
    await expect(app.buy(wallet, listing)).rejects.toMatchObject({ code: "changed" });
    expect(tb.readOnlyTxInReference).toHaveBeenCalledWith("back", 1);
    expect(tb.txOut).toHaveBeenCalledWith(seller, [{unit:"lovelace",quantity:"5000000"}]);
    expect(tb.complete).toHaveBeenCalledTimes(1);
    expect(claims.requireOffer.mock.calls[1][0]).toBe(listing);
    expect(wallet.signTx).not.toHaveBeenCalled();
    expect(provider.submitTx).not.toHaveBeenCalled();
  });

  it("does not silently submit twice after a provider failure", async () => {
    const { app, wallet, claims, provider } = harness();
    claims.requireOffer.mockResolvedValue(live);
    provider.submitTx.mockRejectedValueOnce(new Error("network unavailable"));
    await expect(app.buy(wallet, listing)).rejects.toMatchObject({code:"submissionUnknown"});
    expect(wallet.signTx).toHaveBeenCalledTimes(1);
    expect(provider.submitTx).toHaveBeenCalledTimes(1);
  });
});
