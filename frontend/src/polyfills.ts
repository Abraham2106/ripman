// Mesh and its dependencies read Node's Buffer and process globals; a browser
// has neither. `process` gets just what they read: browser, version, env and
// nextTick.
import { Buffer } from "buffer";

type ProcessShim = {
  browser: boolean;
  version: string;
  versions: Record<string, string>;
  env: Record<string, string>;
  nextTick: (f: (...args: unknown[]) => void, ...args: unknown[]) => void;
};

const g = globalThis as unknown as { Buffer?: typeof Buffer; process?: ProcessShim };
g.Buffer ??= Buffer;
g.process ??= {
  browser: true,
  version: "",
  versions: {},
  env: {},
  nextTick: (f, ...args) => queueMicrotask(() => f(...args)),
};
