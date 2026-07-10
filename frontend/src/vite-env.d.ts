/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_APP_VERSION?: string;
  readonly VITE_APP_URL?: string;
  readonly VITE_GA4_MEASUREMENT_ID?: string;
  readonly VITE_API_BASE?: string;
  readonly VITE_API_URL?: string;
  readonly VITE_CHANNEL?: string;
  readonly VITE_WEB3FORMS_ACCESS_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

