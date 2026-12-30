interface ImportMetaEnv {
  /** Another PostHog project, to try analytics outside the live site. Empty: none at all. */
  readonly VITE_POSTHOG_KEY?: string;
  readonly VITE_POSTHOG_HOST?: string;
}
