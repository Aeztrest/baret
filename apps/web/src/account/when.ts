import { account } from "@baret/content";

const relative = new Intl.RelativeTimeFormat("en", { numeric: "always" });

/** "3 minutes ago", measured by the API's clock, so a wrong device clock does not matter. */
export function ago(iso: string, now: string): string {
  const seconds = Math.max(0, (Date.parse(now) - Date.parse(iso)) / 1000);
  if (seconds < 60) return account.now;
  if (seconds < 3600) return relative.format(-Math.floor(seconds / 60), "minute");
  if (seconds < 86_400) return relative.format(-Math.floor(seconds / 3600), "hour");
  return relative.format(-Math.floor(seconds / 86_400), "day");
}

/** A moment in the reader's own time zone. */
const moment = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});
export const when = (iso: string): string => moment.format(new Date(iso));

const clock = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
export const timeOf = (at: Date): string => clock.format(at);
