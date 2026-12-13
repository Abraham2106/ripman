import { describe, expect, it } from "vitest";
import { bundledBlueprint, findValidator, hasBundledBlueprint } from "./contract.js";

describe("Ripman blueprint", () => {
  it("reports absent validators without assuming a blueprint was built", () => {
    expect(hasBundledBlueprint()).toBe(bundledBlueprint !== null);
    expect(() => findValidator({ validators: [] }, "claim_offer.spend")).toThrow("not found");
  });

  it.skipIf(!bundledBlueprint)("resolves the deployed offer and excludes the starter policy", () => {
    expect(findValidator(bundledBlueprint!, "claim_offer.claim_offer.spend")).toMatch(/^[0-9a-f]+$/);
    expect(bundledBlueprint!.validators.some(v => v.title.startsWith("giftcard."))).toBe(false);
  });
});
