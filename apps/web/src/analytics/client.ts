/**
 * The analytics tool itself, in a chunk of its own: imported only after the visitor said yes.
 * The recorder and the dead-click reader register themselves; nothing is loaded from outside.
 */
import "posthog-js/dist/posthog-recorder";
import "posthog-js/dist/dead-clicks-autocapture";
import { AnalyticsExtensions, SessionReplayExtensions } from "posthog-js/dist/extension-bundles";
import posthog from "posthog-js/dist/module.slim";
import { posthogConfig } from "./privacy.js";

export function connect(key: string, apiHost: string) {
  posthog.init(key, {
    ...posthogConfig(apiHost),
    extensionClasses: { ...SessionReplayExtensions, ...AnalyticsExtensions },
  });
  return posthog;
}
