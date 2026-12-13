import { afterEach, describe, expect, it, vi } from "vitest";
import { Ripman, type TxProgress, type Wallet } from "./index.js";

const hash = "ab".repeat(32);
const output = { input: { txHash: hash, outputIndex: 0 } };
function setup() {
  vi.useFakeTimers();
  const events: TxProgress[] = [];
  const fetchUTxOs = vi.fn(async () => [output]);
  const submitTx = vi.fn(async () => hash);
  const app: Ripman = Object.assign(Object.create(Ripman.prototype), {
    net: { provider: { fetchUTxOs, submitTx } },
    onTransaction: (event: TxProgress) => events.push(event),
  });
  const getUtxos = vi.fn(async () => [] as typeof output[]);
  const wallet = { getUtxos, signTx: vi.fn(async () => "signed") } as unknown as Wallet;
  return { app, wallet, getUtxos, fetchUTxOs, events, submitTx };
}
afterEach(() => { vi.useRealTimers(); });

describe("Lace synchronization", () => {
  it("announces indexing once and waits for the wallet without continuously querying the provider", async () => {
    const { app, wallet, getUtxos, fetchUTxOs, events, submitTx } = setup();
    const pending = app["signSubmitWait"](wallet, "unsigned");
    await vi.advanceTimersByTimeAsync(120_000);
    expect(events.map(e => e.phase)).toEqual(["signature", "submitting", "submitted", "indexed"]);
    expect(events[3]).toEqual({phase:"indexed", hash});
    expect(fetchUTxOs).toHaveBeenCalledTimes(1);
    getUtxos.mockResolvedValue([output]);
    await vi.advanceTimersByTimeAsync(2000);
    await expect(pending).resolves.toBe(hash);
    expect(events.at(-1)).toEqual({phase:"synced",hash});
    expect(fetchUTxOs).toHaveBeenCalledTimes(2);
    expect(wallet.signTx).toHaveBeenCalledTimes(1);
    expect(submitTx).toHaveBeenCalledTimes(1);
  });

  it("does not proceed if the delayed wallet catches up but the provider loses the output", async () => {
    const { app, wallet, getUtxos, fetchUTxOs, events } = setup();
    const pending = app.waitFor(hash, wallet, 4000);
    const result = expect(pending).rejects.toMatchObject({code:"confirmationPending", txHash:hash});
    await vi.advanceTimersByTimeAsync(1000);
    fetchUTxOs.mockResolvedValue([]);
    getUtxos.mockResolvedValue([output]);
    await vi.advanceTimersByTimeAsync(3000);
    await result;
    expect(events.map(e=>e.phase)).toEqual(["indexed","submitted"]);
  });

  it("keeps a wallet timeout distinct from an unconfirmed transaction", async () => {
    const { app, wallet } = setup();
    const result = expect(app.waitFor(hash,wallet,4000)).rejects.toMatchObject({code:"walletPending",txHash:hash});
    await vi.advanceTimersByTimeAsync(4000);
    await result;
  });

  it.each(["wallet", "provider", "recheck", "submission"])("bounds a stalled %s without repeating the send", async stage => {
    const { app, wallet, getUtxos, fetchUTxOs, submitTx, events } = setup();
    const stalled = () => new Promise<never>(() => {});
    getUtxos.mockResolvedValue([output]);
    if (stage === "wallet") getUtxos.mockImplementation(stalled);
    if (stage === "provider") fetchUTxOs.mockImplementation(stalled);
    if (stage === "recheck") fetchUTxOs.mockResolvedValueOnce([output]).mockImplementation(stalled);
    if (stage === "submission") submitTx.mockImplementation(stalled);
    const code = stage === "submission" ? "submissionUnknown" : stage === "wallet" ? "walletPending" : "confirmationPending";
    const result = expect(app["signSubmitWait"](wallet, "unsigned")).rejects.toMatchObject({ code });
    await vi.advanceTimersByTimeAsync(301_000);
    await result;
    expect(wallet.signTx).toHaveBeenCalledTimes(1);
    expect(submitTx).toHaveBeenCalledTimes(1);
    expect(events.map(e => e.phase)).not.toContain("synced");
    if (stage === "recheck") expect(events.at(-1)?.phase).toBe("submitted");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("waits for agreement on the exact output and recovers without resubmission", async () => {
    const { app, wallet, getUtxos, fetchUTxOs, submitTx, events } = setup();
    getUtxos.mockResolvedValue([output]);
    fetchUTxOs.mockResolvedValueOnce([{input:{txHash:"cd".repeat(32),outputIndex:0}}])
      .mockResolvedValueOnce([output]).mockResolvedValueOnce([{input:{txHash:hash,outputIndex:1}}]);
    const pending = app["signSubmitWait"](wallet, "unsigned");
    await vi.advanceTimersByTimeAsync(3999);
    expect(events.map(e => e.phase)).toEqual(["signature","submitting","submitted","indexed","submitted"]);
    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toBe(hash);
    expect(submitTx).toHaveBeenCalledTimes(1);
    expect(events.at(-1)?.phase).toBe("synced");
  });

  it("finishes a confirmed transaction once even when the UI observer fails", async () => {
    const { app, wallet, getUtxos, submitTx, fetchUTxOs } = setup();
    getUtxos.mockResolvedValue([output]);
    app.onTransaction = () => { throw new Error("view unavailable"); };
    await expect(app["signSubmitWait"](wallet, "unsigned")).resolves.toBe(hash);
    expect(wallet.signTx).toHaveBeenCalledTimes(1);
    expect(submitTx).toHaveBeenCalledTimes(1);
    expect(fetchUTxOs).toHaveBeenCalledTimes(2);
  });

  it("reports four steps before requesting a split signature", async () => {
    const {app, wallet} = setup();
    const {pubKeyAddress, serializeAddressObj} = await import("@meshsdk/core");
    wallet.getChangeAddress = async () => serializeAddressObj(pubKeyAddress("11".repeat(28)),0);
    wallet.getUtxos = async () => [{...output,output:{address:"test",amount:[{unit:"lovelace",quantity:"12000000"}]}}];
    const progress = vi.fn(() => {throw new Error("stop before build");});
    await expect(app.openAdvance(wallet,[],progress)).rejects.toThrow("stop before build");
    expect(progress).toHaveBeenCalledWith(expect.stringContaining("splitting"),1,4);
    expect(wallet.signTx).not.toHaveBeenCalled();
  });
});
