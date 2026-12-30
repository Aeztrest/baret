# apps/web

Baret's public site (Vite, React 19, React Router data mode, Tailwind v4, React Compiler). Deployed on Vercel; every route is prerendered at build time and hydrated in the browser.

Pages: the landing with a live check (`/`, `src/check`), the API docs (`/docs`, samples in `src/docs/samples.ts`), `/pricing`, the benchmark run (`/benchmark`, data written by `scripts/benchmark-data.mjs`), the dashboard (`/account`: sign-in, keys, usage, spending rules, approval e-mail; `src/account`), every chain and how to integrate (`/integrations`), a page for each EVM mainnet (`/chains/<name>`), the x402 guide (`/x402`), the agent pages (`/stellar`, `/near`), `/privacy`, `/terms` and the not-found page. The routes are in `src/routes.ts`; a test refuses a link in the copy to a path that is not there. Design rules: `docs/architecture/frontend.md` §3a.

```sh
pnpm --filter @baret/web dev      # http://localhost:5173, /api proxied to apps/api on :8080
pnpm --filter @baret/web build    # tsc, vite build, then scripts/prerender.mjs
```

- Words: `@baret/content` (`web/home.content.ts`, `shared/*`). Paths: the registry in `src/routes.ts`; nothing else writes a path.
- `scripts/head.mjs` and `scripts/route-heads.mjs` write each route's static head, `404.html`, the sitemap and the robots line; `scripts/structured-data.mjs` writes its JSON-LD and `scripts/og.mjs` (by hand) its share card. What search needs: `docs/architecture/frontend.md` §3 "Search". Set `BARET_SITE_URL` for a deploy (Vercel uses its production domain when it is unset).
- `middleware.ts` (Vercel Routing Middleware) marks `/api/*` requests with `BARET_EDGE_SECRET` and the visitor's address, so the API can rate-limit per visitor (`apps/api/src/client.ts`).
- `vercel.json`: install and build from the monorepo root, `/api/*` rewrite to the production API, security headers, cache rules.

Docs: `docs/architecture/frontend.md`, `docs/operations/deployment.md`.
