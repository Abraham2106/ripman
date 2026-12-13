// Ripman SDK entry point. The modules are framework-agnostic, so the package
// can be imported from a backend or a frontend:
//
//   import { receivable, offer, vault, app } from "ripman-off-chain";
//
// The root also re-exports the cardano-init gift card example (contract.ts),
// which is kept as a template and is not part of Ripman.
//
// Node-only helpers (reading the blueprint from disk, building a wallet from
// environment variables) live behind the "ripman-off-chain/node"
// subpath so they never reach a browser bundle.
export * from "./contract.js";
export * as receivable from "./receivable/index.js";
export * as offer from "./offer/index.js";
export * as vault from "./vault/index.js";
export * as app from "./app/index.js";
