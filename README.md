# blog.solgard.solutions

Source and content for [my blog](https://blog.solgard.solutions). SvelteKit, prerendered to static HTML and served by nginx.

## Writing a post

Add `content/posts/<slug>.md`. The file name becomes the URL: `/posts/<slug>`.

```markdown
---
title: My post
publishedAt: 2026-12-21
updatedAt: 2026-12-22 # optional, used in the sitemap
tags: [kubernetes, azure] # optional
metaDescription: Shown in search results # optional, falls back to the first 150 characters
---

Post body in markdown. Raw HTML is not rendered.

![Alt text](/images/posts/my-post/picture.png)
```

Images go in `static/images/posts/<slug>/`. Every file in `content/posts` is published on the next build, and this repo has no draft mode.

## Development

```bash
npm install
npm run dev
npm run build    # static output in build/, including sitemap.xml
npm run check
npm run test
```

Needs Node 20.19+, 22.12+ or 24+.

## Deploy

A push to `main` builds the Docker image and pushes it to `ghcr.io/cosx/blog`. Pull requests only build it.

## License

Code is [MIT](LICENSE). Posts and my own images in `content/` and `static/images/` are [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Third-party material keeps its original license.
