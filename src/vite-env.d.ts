/// <reference types="vite/client" />

/**
 * Frontend configuration. Supabase is the whole backend: database, RLS and
 * Supabase Auth. There is no second identity provider to configure.
 */
interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  /** Local iOS development only; never set in an `ios` release build. */
  readonly VITE_NATIVE_GOOGLE_SIGNIN?: string;
  /** PostHog project token (public `phc_` key) and ingestion host. */
  readonly VITE_POSTHOG_PROJECT_TOKEN?: string;
  readonly VITE_POSTHOG_HOST?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
