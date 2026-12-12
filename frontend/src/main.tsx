// Polyfills first: Mesh reads `Buffer` and `process` as globals.
import "./polyfills";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

// The GitHub type family, self-hosted: Mona Sans (display and text, with its
// width axis), Hubot Sans (labels) and Monaspace Xenon / Neon (figures, code).
import "@fontsource-variable/mona-sans/wdth.css";
import "@fontsource-variable/mona-sans/wdth-italic.css";
import "@fontsource-variable/hubot-sans/wdth.css";
import "@fontsource/monaspace-xenon/400.css";
import "@fontsource/monaspace-xenon/500.css";
import "@fontsource/monaspace-neon/400.css";
import "@fontsource/monaspace-neon/500.css";

import { App } from "./App";
import "./style.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
