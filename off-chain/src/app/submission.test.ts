import { describe, expect, it, vi } from "vitest";
import { submitOnce, SubmissionError } from "./submission.js";

describe("one-shot submission", () => {
  const hash = "ab".repeat(32);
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
