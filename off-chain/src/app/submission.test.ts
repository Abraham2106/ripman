import { describe, expect, it, vi } from "vitest";
import { submitOnce, SubmissionError } from "./submission.js";

describe("one-shot submission", () => {
  const hash = "ab".repeat(32);
  it("keeps an uncertain receipt out of confirmation and never submits twice", async () => {
    const signTx = vi.fn(async () => "signed");
    const submitTx = vi.fn(async () => "");
    const wait = vi.fn();
    await expect(submitOnce({ signTx }, { submitTx }, "unsigned", wait))
      .rejects.toMatchObject({ code: "submissionUnknown", txHash: undefined });
    expect(signTx).toHaveBeenCalledTimes(1);
    expect(submitTx).toHaveBeenCalledTimes(1);
    expect(wait).not.toHaveBeenCalled();
  });

  it("ignores late acknowledgement after the submission deadline", async () => {
    vi.useFakeTimers();
    try {
      let finish!: (hash: string) => void;
      const request = new Promise<string>(resolve => { finish = resolve; });
      const signTx = vi.fn(async () => "signed");
      const submitTx = vi.fn(() => request);
      const wait = vi.fn();
      const result = expect(submitOnce({ signTx }, { submitTx }, "unsigned", wait))
        .rejects.toMatchObject({ code: "submissionUnknown" });
      await vi.advanceTimersByTimeAsync(60_000);
      await result;
      finish(hash);
      await vi.advanceTimersByTimeAsync(1);
      expect(signTx).toHaveBeenCalledTimes(1);
      expect(submitTx).toHaveBeenCalledTimes(1);
      expect(wait).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  const failure = async (): Promise<never> => { throw new Error("private provider message"); };
  it.each(["signatureFailed", "submissionUnknown", "confirmationPending", "walletPending", "success"])(
    "handles %s without resubmission", async stage => {
      const signTx = vi.fn(stage === "signatureFailed" ? failure : async () => "signed");
      const submitTx = vi.fn(stage === "submissionUnknown" ? failure : async () => hash);
      const wait = vi.fn(async () => {
        if (stage === "confirmationPending") await failure();
        if (stage === "walletPending") throw new SubmissionError("walletPending", hash);
      });
      const result = submitOnce({signTx}, {submitTx}, "unsigned", wait);
      if (stage === "success") await expect(result).resolves.toBe(hash);
      else {
        await expect(result).rejects.toMatchObject({
          name:"SubmissionError", code:stage,
          txHash:stage === "walletPending" || stage === "confirmationPending" ? hash : undefined,
        });
        await expect(result).rejects.not.toThrow("private provider message");
      }
      expect(signTx).toHaveBeenCalledTimes(1);
      expect(signTx).toHaveBeenCalledWith("unsigned", true);
      expect(submitTx).toHaveBeenCalledTimes(stage === "signatureFailed" ? 0 : 1);
      expect(wait).toHaveBeenCalledTimes(["signatureFailed","submissionUnknown"].includes(stage) ? 0 : 1);
    });
});
