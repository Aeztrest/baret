import type { PostHogConfig } from "posthog-js/dist/module.slim";
import { routes } from "../routes.js";
import { APP_HOST, isAppPath, SITE_HOST } from "../site/hosts.js";

/**
 * What may leave the browser for the analytics tool (ADR-0038). Pure, so it is tested
 * without the tool. Two kinds of page are not like the public site:
 *
 * - the dashboard shows a customer's agents, payments and addresses: its recording keeps the
 *   layout and masks every word and every attribute that could hold one;
 * - a page opened from an e-mail carries a one-time token: nothing is captured there at all.
 */
const plain = (path: string) => path.replace(/\/+$/, "") || "/";

const TOKEN_PATHS: readonly string[] = [routes.approve.path, routes.confirmEmail.path];
export const isTokenPath = (path: string): boolean => TOKEN_PATHS.includes(plain(path));

/** An address without its query and fragment: those hold key ids, tokens and search words. */
export const bareUrl = (url: string): string => url.replace(/[?#].*$/s, "");

/** Cuts every web address inside a value, object keys included (heatmaps are keyed by page). */
export function clean(value: unknown): unknown {
  if (typeof value === "string") return /^https?:\/\//i.test(value) ? bareUrl(value) : value;
  if (Array.isArray(value)) return value.map(clean);
  if (value !== null && typeof value === "object" && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [clean(k) as string, clean(v)]),
    );
  }
  return value;
}

export const maskText = (text: string, path: string): string =>
  isAppPath(path) ? text.replace(/\S/g, "*") : text;

/** What the layout needs. Anything else on the dashboard (title, href, aria-label…) is masked. */
const LAYOUT =
  /^(class|style|type|role|rel|open|hidden|disabled|width|height|viewbox|d|points|x|y|x1|x2|y1|y2|cx|cy|r|rx|ry|fill|stroke|stroke-.*|transform|xmlns|colspan|rowspan|rr_.*)$/i;

export function maskAttribute(name: string, value: string, path: string): string {
  if (isAppPath(path)) return LAYOUT.test(name) ? value : "*";
  return name === "href" || name === "src" ? bareUrl(value) : value;
}

/**
 * Baret's PostHog project (EU, 425544). Not a secret: PostHog calls it safe in public apps, it
 * is in every page that loads the tool, and it can only send events.
 */
const PROJECT = "phc_yRVmuf9xAzkMSmuMeYaoVgfE385K5Uok9SAhTDwb2in6";

/** The project to send to: only from the two live addresses, unless the build names one. */
export const projectKey = (named: string | undefined, host: string): string =>
  named ?? (host === SITE_HOST || host === APP_HOST ? PROJECT : "");

const here = () => window.location.pathname;

export function posthogConfig(apiHost: string): Partial<PostHogConfig> {
  return {
    api_host: apiHost,
    ui_host: "https://eu.posthog.com",
    defaults: "2026-08-30",
    // No script comes from another server: what runs here is what this repository built.
    disable_external_dependency_loading: true,
    person_profiles: "identified_only",

    capture_pageview: "history_change",
    capture_pageleave: true,
    capture_heatmaps: true,
    capture_dead_clicks: true,
    // The dashboard's clicks would carry the words clicked on; its pages and events are enough.
    autocapture: { url_ignorelist: [/\/account/, /\/approve/] },

    // An error's own words may quote a request. The project has this on by default; this wins.
    enable_recording_console_log: false,
    capture_performance: false,
    capture_exceptions: false,
    disable_surveys: true,
    disable_product_tours: true,
    disable_conversations: true,
    disable_web_experiments: true,
    mask_personal_data_properties: true,

    get_current_url: () => bareUrl(window.location.href),
    before_send: (event) => {
      if (!event || isTokenPath(here())) return null;
      // A recording is masked while it is made, and is too big to walk.
      if (event.event === "$snapshot") return event;
      return clean(event) as typeof event;
    },

    session_recording: {
      maskAllInputs: true,
      maskTextSelector: "*",
      maskTextFn: (text) => maskText(text, here()),
      maskAttributeFn: (name, value) => maskAttribute(name, value, here()),
      // A new API key is on screen once. The recording has an empty box there.
      blockSelector: "[data-secret]",
      captureJsonLd: false,
      recordHeaders: false,
      recordBody: false,
      recordCrossOriginIframes: false,
      captureCanvas: { recordCanvas: false },
      maskCapturedNetworkRequestFn: (request) => ({
        ...request,
        ...(request.name ? { name: bareUrl(request.name) } : {}),
      }),
    },
  };
}
