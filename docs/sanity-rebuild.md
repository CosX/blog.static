# Auto-rebuild on Sanity changes

The site is fully prerendered, so post content only changes when the image is
rebuilt. A Sanity webhook triggers that rebuild.

```
Sanity publish/edit/delete
  -> webhook POST https://api.github.com/repos/cosx/blog/dispatches
  -> GitHub Actions "Build and Push Docker image" (repository_dispatch: sanity-update)
  -> ghcr.io/cosx/blog:latest
  -> host pulls the new image
```

## 1. GitHub token

Create a fine-grained PAT with **Contents: read & write** on the `cosx/blog`
repo (classic tokens need the `repo` scope). `repository_dispatch` requires
write access; the read-only default `GITHUB_TOKEN` cannot fire it.

## 2. Sanity webhook

Sanity Manage -> your project -> **API -> Webhooks -> Create webhook**:

| Field | Value |
| --- | --- |
| Name | `Rebuild blog` |
| URL | `https://api.github.com/repos/cosx/blog/dispatches` |
| Dataset | `production` |
| Trigger on | Create, Update, Delete |
| Filter | `_type == "post"` |
| Projection | *(leave empty)* |
| HTTP method | `POST` |
| API version | `v2021-03-25` |

Headers:

```
Authorization: Bearer <PAT>
Accept: application/vnd.github+json
Content-Type: application/json
```

Body (Sanity sends the projection as the body, so set the projection to this
literal object — or leave the projection empty and use the "Custom payload"
field if your plan exposes it):

```groq
{"event_type": "sanity-update"}
```

GitHub ignores unknown top-level keys, but it **requires** `event_type`, so the
payload must contain it.

## 3. Verify

```bash
# manual equivalent of the webhook
curl -X POST https://api.github.com/repos/cosx/blog/dispatches \
  -H "Authorization: Bearer $GH_PAT" \
  -H "Accept: application/vnd.github+json" \
  -d '{"event_type":"sanity-update"}'
```

A 204 means accepted. Check the Actions tab for the run. The workflow also has
`workflow_dispatch`, so it can be started from the Actions UI.

## 4. Getting the new image onto the host

**This is the missing half if you still pull manually.** The rebuild publishes
`ghcr.io/cosx/blog:latest`, but nothing on the host picks it up. Either keep
pulling by hand:

```bash
docker pull ghcr.io/cosx/blog:latest && docker compose up -d
```

...or let Watchtower do it (checks every 60s, only this container):

```yaml
services:
  blog:
    image: ghcr.io/cosx/blog:latest
    restart: unless-stopped
    ports: ["80:80"]
    labels:
      com.centurylinklabs.watchtower.enable: "true"

  watchtower:
    image: containrrr/watchtower
    restart: unless-stopped
    command: --label-enable --cleanup --interval 60
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
```

End-to-end lag with Watchtower: roughly 2-4 min (build ~1-3 min + poll ≤60s).

## Notes

- Sanity clients use `useCdn: false` so a rebuild fired seconds after a publish
  cannot read a stale CDN copy.
- The Dockerfile takes a `CACHEBUST` build arg (fed by `github.run_id`) because
  the source tree is unchanged between content-only rebuilds and Docker would
  otherwise reuse the cached `npm run build` layer.
- New posts are prerendered only because the homepage links them and
  SvelteKit's crawler follows those links. A post not listed on a crawled page
  still will not be built.
