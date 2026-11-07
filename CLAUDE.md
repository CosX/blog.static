# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Personal blog of Karl Solgård, served at https://blog.solgard.solutions. SvelteKit (Svelte 5) prerendered to fully static HTML via `@sveltejs/adapter-static`. Content (posts) lives in a **Sanity** CMS and is pulled at build time. The site ships as static files behind nginx in Docker.

## Commands

```bash
npm run dev        # vite dev server
npm run build      # vite build -> static output in build/, then postbuild generates sitemap.xml
npm run preview    # serve the production build locally
npm run check      # svelte-kit sync + svelte-check (type check)
npm run lint       # eslint
npm run test       # vitest (no tests currently exist; include glob: src/**/*.{test,spec}.{js,ts})
```

Run a single test: `npx vitest run path/to/file.test.ts` (or `npx vitest -t "name"`).

## Architecture

**Build-time data fetch, zero runtime JS for content.** `+layout.ts` sets `prerender = true` and `csr = false` site-wide, so `load()` functions run at build time against Sanity and the result is baked into static HTML. The deployed site has no server.

- **Sanity client is duplicated inline** in `src/routes/+page.ts`, `src/routes/posts/[slug]/+page.ts`, and `scripts/generate-sitemap.js` (projectId `hx6x3oye`, dataset `production`). There is no shared client module — edit all three if credentials/config change.
- **Post discovery for prerender relies on link crawling.** There is no `entries()` export on the `[slug]` route. The homepage (`+page.ts`) lists every post and renders links; SvelteKit's crawler follows them to prerender each `/posts/<slug>`. **A post not linked from a crawled page will not be built.**
- **Post rendering:** `posts/[slug]/+page.ts` fetches a Sanity post whose `body` is an array of `Markdown`/`Image` blocks, joins them to one markdown string, renders with `markdown-it` + `markdown-it-prism` (Prism CSS loaded from a CDN in the post template), and injects via `{@html}`. `metaDescription` falls back to stripped markdown truncated to 150 chars.
- **SEO** is centralized in `src/lib/SEO.svelte` — title, OG/Twitter meta, canonical, and JSON-LD structured data (BlogPosting for `type="article"`, WebSite otherwise). Pass `type="article"` + `publishedTime` for posts.
- **Marble run builder** (`src/routes/demos/marble-run`): three.js editor + Rapier physics + 3MF/STL export. Parts are signed-distance solids meshed by manifold surface nets (`lib/geometry/sdf.ts`), defined in `lib/parts/catalog.ts` in a local frame (enter cell (0,0) from the west, axis height 0). Layout model and connectivity in `lib/track.ts` (pure, tested). Physics in `lib/sim/physics.ts` runs in metres. Export runs in a Web Worker (`lib/export/worker.ts`). Tests under `lib/**/*.test.ts` include headless Rapier runs that check balls reach the end tray, the switch alternates and the lifts lift.
- **Demos** (`src/routes/demos/sand-game`, `minesweeper`) are interactive and opt back into client JS with `export const csr = true; export const ssr = false;` in their `+page.ts`, overriding the global `csr = false`. The sand game is a cellular-automata particle sim (`particle.ts`).

The committed `build/` directory is the last build output checked into git, not source — regenerate with `npm run build`, don't hand-edit.

## Notes / gotchas

- Sanity query in `[slug]/+page.ts` uses string concatenation for the slug (`'... slug.current == '`+slug+`' ...'`), not a parameterized query.
- `scripts/generate-sitemap.js` runs as `postbuild`, fetches posts directly from Sanity, and writes `build/sitemap.xml`. `SITE_URL` is hardcoded there; the canonical domain `https://blog.solgard.solutions` is also hardcoded across page components and SEO.
- `src/lib/ThemeToggle.svelte` exists but is not imported anywhere (no dark mode wired up).
- Tailwind v4 (`@tailwindcss/postcss`), config in `tailwind.config.js` + `postcss.config.js`.

## Deploy

`Dockerfile`: node build stage -> nginx:alpine serving `build/` with `nginx.conf` (`try_files $uri $uri/ $uri.html =404`). `.github/workflows/docker-publish.yml` builds and pushes to `ghcr.io/cosx/blog` on push/PR to `main`.
