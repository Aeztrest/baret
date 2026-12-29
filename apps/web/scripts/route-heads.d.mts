interface BuiltRoute {
  readonly key: string;
  readonly path: string;
  readonly title: string;
  readonly module?: string;
}
export function indexedRoutes(source: string): BuiltRoute[];
export function unlistedRoutes(source: string): BuiltRoute[];
