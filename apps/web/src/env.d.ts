interface ImportMetaEnv {
  /** PostHog's project key: public, it can only send events. Empty: no analytics at all. */
  readonly VITE_POSTHOG_KEY?: string;
  readonly VITE_POSTHOG_HOST?: string;
}
