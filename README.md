<div align="center">

<img src="static/android-chrome-192x192.png" alt="" width="72" height="72">

# blog.solgard.solutions

Notes on Kubernetes, Raspberry Pi, .NET and web development, plus a few things to play with.

[**Read the blog**](https://blog.solgard.solutions) · [Browse posts as markdown](content/posts)

[![Build](https://github.com/CosX/blog.static/actions/workflows/docker-publish.yml/badge.svg?branch=main)](https://github.com/CosX/blog.static/actions/workflows/docker-publish.yml)

</div>

This is the source and content of my personal blog. Posts are markdown files, [SvelteKit](https://svelte.dev/docs/kit) turns them into static HTML, and nginx serves the result. Post pages ship no client-side framework code.

## Demos

These run in the browser, and the code is all in this repo.

| Demo | What it does | Code |
| --- | --- | --- |
| [Marble run builder](https://blog.solgard.solutions/demos/marble-run) | Build a track, simulate it with real physics, export parts for 3D printing | [source](src/routes/demos/marble-run) |
| [3D cellular automata](https://blog.solgard.solutions/demos/3d-cellular-automata) | Voxel grids up to 512³ on WebGPU, with custom rules | [source](src/routes/demos/3d-cellular-automata) |
| [Sand game](https://blog.solgard.solutions/demos/sand-game) | Mix sand, water, fire and lava and see what reacts | [source](src/routes/demos/sand-game) |
| [Minesweeper](https://blog.solgard.solutions/demos/minesweeper) | The classic, written in Svelte | [source](src/routes/demos/minesweeper) |

## Run it locally

Needs Node 20.19+, 22.12+ or 24+.

```bash
git clone https://github.com/CosX/blog.static.git
cd blog.static
npm install
npm run dev
```

| Command | Does |
| --- | --- |
| `npm run build` | Writes the static site and `sitemap.xml` to `build/` |
| `npm run preview` | Serves the production build |
| `npm run check` | Type check |
| `npm run test` | Unit tests, including headless physics runs for the marble run |

## Write a post

Create `content/posts/<slug>.md`. The file name becomes the URL, `/posts/<slug>`.

```markdown
---
title: My post
publishedAt: 2026-12-21
tags: [kubernetes, azure]
metaDescription: Shown in search results
---

Post body in markdown.

![Alt text](/images/posts/my-post/picture.png)
```

- `title` and `publishedAt` are required. `updatedAt` is optional and sets the date in the sitemap.
- Without `metaDescription`, the first 150 characters of the post are used.
- Images go in `static/images/posts/<slug>/`.
- Raw HTML is shown as text, not rendered.
- There are no drafts: every file in `content/posts` is published.

## Project layout

```text
content/posts/         posts
static/images/posts/   post images
src/lib/posts.js       reads and validates posts
src/routes/            pages and demos
scripts/               sitemap generator
```

## Deploy

Every push to `main` builds a Docker image and publishes it as `ghcr.io/cosx/blog`. It then pins that image in [amaterasu](https://github.com/CosX/amaterasu), my homelab config, which deploys it. Pull requests only check that it builds.

## Found a mistake?

Typo, dead link or outdated advice: [open an issue](https://github.com/CosX/blog.static/issues) or send a pull request.

## License

Code is [MIT](LICENSE). Posts and my own images are [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Third-party material keeps its original license.
