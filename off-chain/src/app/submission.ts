import type { Provider, Wallet } from "./index.js";

const messages = {
  signatureFailed: "Wallet signature unavailable. This step was not submitted.",
  submissionUnknown: "Submission status unknown. Check wallet activity before retrying.",
  confirmationPending: "Transaction submitted. Check its hash before retrying.",
  walletPending: "Transaction indexed. Wait for your wallet to sync before continuing.",
};

export class SubmissionError extends Error {
  constructor(readonly code: keyof typeof messages, readonly txHash?: string) {
    super(messages[code]);
    this.name = "SubmissionError";
  }
}

/** Stop awaiting a stalled RPC. The underlying request may still complete. */
export async function within<T>(request: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([request, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("RPC deadline")), ms);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

/** One signature and one submission at most. Never attach keyed provider errors. */
export async function submitOnce(
  wallet: Pick<Wallet, "signTx">,
  provider: Pick<Provider, "submitTx">,
  unsigned: string,
  wait: (hash: string) => Promise<void>,
  onSigned?: () => void,
): Promise<string> {
  let signed: string;
  try {
    signed = await wallet.signTx(unsigned, true);
  } catch {
    throw new SubmissionError("signatureFailed");
  }
  onSigned?.();
  let hash: string;
  try {
    hash = await within(provider.submitTx(signed), 60_000);
    if (typeof hash !== "string" || !/^[0-9a-f]{64}$/i.test(hash)) throw new Error();
  } catch {
    throw new SubmissionError("submissionUnknown");
  }
  try {
    await wait(hash);
  } catch (error) {
    if (error instanceof SubmissionError && error.code === "walletPending") throw error;
    throw new SubmissionError("confirmationPending", hash);
  }
  return hash;
}
