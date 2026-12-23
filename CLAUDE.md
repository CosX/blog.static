# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Personal blog of Karl Solgård, served at https://blog.solgard.solutions. SvelteKit (Svelte 5) prerendered to fully static HTML via `@sveltejs/adapter-static`. Posts are markdown files in `content/posts`, read at build time. The site ships as static files behind nginx in Docker.

## Commands

```bash
npm run dev        # vite dev server
npm run build      # vite build -> static output in build/, then postbuild generates sitemap.xml
npm run preview    # serve the production build locally
npm run check      # svelte-kit sync + svelte-check (type check)
npm run lint       # eslint
npm run test       # vitest (include glob: src/**/*.{test,spec}.{js,ts})
```

Run a single test: `npx vitest run path/to/file.test.ts` (or `npx vitest -t "name"`).

## Architecture

**Build-time content, zero runtime JS for content.** `+layout.ts` sets `prerender = true` and `csr = false` site-wide, so `load()` functions run at build time and the result is baked into static HTML. The deployed site has no server.

- **Posts:** `content/posts/<slug>.md`, YAML frontmatter (`title`, `publishedAt` required; `updatedAt`, `tags`, `metaDescription` optional). File name is the slug. Images in `static/images/posts/<slug>/`. `src/lib/posts.js` parses them and is shared by both `+page.server.ts` files and `scripts/generate-sitemap.js`; it is plain JS because node imports it directly, and it uses `fs`, so never import it from components.
- **Prerender:** `entries()` in `posts/[slug]/+page.server.ts` lists every post file, so posts build even if nothing links to them.
- **Post rendering:** `posts/[slug]/+page.server.ts` renders the body with `markdown-it` + `markdown-it-prism` (Prism CSS loaded from a CDN in the post template), and injects via `{@html}`. Raw HTML in markdown is escaped. `metaDescription` falls back to stripped markdown truncated to 150 chars.
- **Feed:** `src/routes/feed.xml/+server.ts` prerenders an Atom feed of all posts with full HTML bodies (built by `lib/feed.ts`, no Prism highlighting, root-relative URLs made absolute). Linked from `<head>` in `+layout.svelte` and from the home page; `nginx.conf` serves it as `application/atom+xml`.
- **SEO** is centralized in `src/lib/SEO.svelte` — title, OG/Twitter meta, canonical, and JSON-LD structured data (BlogPosting for `type="article"`, WebSite otherwise). Pass `type="article"` + `publishedTime` for posts.
- **Marble run builder** (`src/routes/demos/marble-run`): three.js editor + Rapier physics + 3MF/STL export. Parts are signed-distance solids meshed by manifold surface nets (`lib/geometry/sdf.ts`), defined in `lib/parts/catalog.ts` in a local frame (enter cell (0,0) from the west, axis height 0). Layout model and connectivity in `lib/track.ts` (pure, tested). Physics in `lib/sim/physics.ts` runs in metres. Export runs in a Web Worker (`lib/export/worker.ts`). Tests under `lib/**/*.test.ts` include headless Rapier runs that check balls reach the end tray, the switch alternates and the lifts lift.
- **Demos** (`src/routes/demos/sand-game`, `minesweeper`) are interactive and opt back into client JS with `export const csr = true; export const ssr = false;` in their `+page.ts`, overriding the global `csr = false`. The sand game is a cellular-automata particle sim (`particle.ts`).

`build/` is generated output and gitignored.

## Notes / gotchas

- `scripts/generate-sitemap.js` runs as `postbuild`, reads posts through `src/lib/posts.js`, and writes `build/sitemap.xml`. `SITE_URL` is hardcoded there; the canonical domain `https://blog.solgard.solutions` is also hardcoded across page components and SEO.
- `src/lib/ThemeToggle.svelte` exists but is not imported anywhere (no dark mode wired up).
- Tailwind v4 (`@tailwindcss/postcss`), config in `tailwind.config.js` + `postcss.config.js`.

## Deploy

`Dockerfile`: node build stage -> nginx:alpine serving `build/` with `nginx.conf` (`try_files $uri $uri.html $uri/ =404`; `.html` must come before the directory because `posts/<slug>/__data.json` creates one). `.github/workflows/docker-publish.yml` builds on push/PR to `main` and pushes to `ghcr.io/cosx/blog` only from `main`. The `pin-homelab` job then runs `scripts/pin-homelab.sh`, which commits the new tag and digest to `modules/web.nix` in `CosX/amaterasu`; comin on the host deploys it. It needs the `AMATERASU_DEPLOY_KEY` secret (write deploy key on amaterasu).
