/// <reference types="vite/client" />

declare const __CARDANO_NETWORK__: string;
declare const __INDEXER_URL__: string;

interface ImportMetaEnv {
  readonly VITE_DEMETER_API_KEY?: string;
  readonly VITE_DEMETER_API_KEY_PREVIEW?: string;
  readonly VITE_DEMETER_API_KEY_PREPROD?: string;
  readonly VITE_DEMETER_API_KEY_MAINNET?: string;
}
