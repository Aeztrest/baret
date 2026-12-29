export const LAST_CHANGED: Readonly<Record<string, string>>;
export function structuredData(page: {
  key: string;
  path: string;
  title: string;
  description: string;
  site: string;
}): string;
