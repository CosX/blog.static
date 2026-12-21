---
title: "2026: my year in review"
publishedAt: 2026-12-21
tags:
  - kubernetes
  - nixos
  - azure
metaDescription: Two terminal tools for Azure, a blog without a CMS, and a home lab that moved from Kubernetes to a single NixOS VM. What I worked on in 2026.
---

I made 278 commits to five personal projects this year: two terminal apps for Azure ([Service Bus Explorer TUI](https://github.com/CosX/service-bus-explorer-tui) and [Azure PIM TUI](https://github.com/CosX/azure-pim-tui)), [my blog](https://blog.solgard.solutions), the Kubernetes cluster I ran at home, and [amaterasu](https://github.com/CosX/amaterasu), the NixOS config that replaced that cluster on December 20. Service Bus Explorer TUI got the most commits.

## The year in commits

![Stacked bar chart of commits per month in 2026 across five repos: 278 in total, 111 of them on Service Bus Explorer TUI](/images/posts/2026-my-year-in-review/commits-per-month.png)

March was the busiest month, with most of its commits on Service Bus Explorer. April and May went to the cluster. July had no commits at all. The autumn was mostly upgrades and fixes, until the move to NixOS in December.

## Two terminal tools for Azure

This was my initial toe-dipping for agentic software development. I chose a tech-stack that was unknown to me. Half of my commits went into two terminal apps for Azure, both written in Rust with ratatui. These are tools that many of my colleagues use for an easier, terminal-driven workflow when working in Azure.

| Project | Started | Commits | Latest release | What it does |
| --- | --- | --- | --- | --- |
| [service-bus-explorer-tui](https://github.com/CosX/service-bus-explorer-tui) | February 15 | 111 | v0.0.25, December 8 | Browse and manage Azure Service Bus queues, topics, subscriptions and messages |
| [azure-pim-tui](https://github.com/CosX/azure-pim-tui) | March 21 | 28 | v0.0.8, November 26 | Activate Azure PIM roles from the terminal |

Service Bus Explorer TUI started as a cross-platform version of the Windows-only [ServiceBusExplorer](https://github.com/paolosalvatori/ServiceBusExplorer). It talks to the Service Bus REST API directly rather than through an SDK. Over the year it gained:

- Peeking, sending, and editing and resending messages, including from the dead-letter queue back to the main entity
- Copying messages to a different namespace (February)
- Support for the local Service Bus emulator, contributed by someone else in March
- Cached Azure AD tokens and a purge for every dead-letter queue at once (April)
- Bulk clear across all queues or all topics (August)
- Mouse support, and fixes for data safety and for escape sequences hidden in message bodies (November)
- Azure Monitor metrics as sparklines in the detail pane

Azure PIM TUI finds every role you’re eligible for, across subscriptions and groups, and activates or deactivates them one at a time or in bulk. It shows how long each active role has left and reads default justifications and durations from a config file. It signs in through the Azure CLI, so `az login` is the only setup. Mouse support and per-scope colours came in v0.0.8.

You can install them with Homebrew, winget, Chocolatey or cargo ([service-bus-explorer-tui](https://crates.io/crates/service-bus-explorer-tui) and [azure-pim-tui](https://crates.io/crates/azure-pim-tui) on crates.io), or download a binary from the releases page of [Service Bus Explorer TUI](https://github.com/CosX/service-bus-explorer-tui/releases/latest) or [Azure PIM TUI](https://github.com/CosX/azure-pim-tui/releases/latest).

## The blog

[The blog](https://blog.solgard.solutions) you’re reading ran on the cluster too, and since December 20 it runs as a Podman container on amaterasu. It’s a [SvelteKit](https://svelte.dev/docs/kit) site, prerendered to static HTML and served by nginx. Until December 21 the posts came from [Sanity](https://www.sanity.io) at build time. Now they’re all markdown files in [the blog’s repo](https://github.com/CosX/blog.static), which is public. A GitHub Action builds a new image on every commit to `main`, pushes it to GHCR and pins it in the amaterasu repo, and the server picks it up from there. I made 21 commits to the blog in 2026.

| Month | What changed |
| --- | --- |
| February | Upgraded to Svelte 5, Tailwind 4 and ESLint’s flat config; added an SEO component with JSON-LD and a generated sitemap; rewrote the sand game |
| June | New demo: a 3D cellular automata engine on WebGPU. The grid defaults to 64³ and goes up to 512³, stepped by compute shaders in Three.js, with about 25 rule presets |
| August | A dark theme in a green terminal style, plus an accessibility pass that fixed four WCAG AA contrast failures and added focus rings, a skip link and landmarks. The homepage background became a cellular automaton drawn in ASCII characters |
| November | New demo: a marble run builder. You snap parts together, Rapier simulates the balls, and the run exports as 3MF or STL with plates sized for a Bambu printer bed |
| December | Moved the posts and their images from Sanity into the repo, rewrote the README, and automated deploys to amaterasu |

The site ships no JavaScript for posts, since every page is built ahead of time. Only the demos turn client-side rendering back on.

The demos: [3D cellular automata](https://blog.solgard.solutions/demos/3d-cellular-automata) (needs a WebGPU browser), [marble run builder](https://blog.solgard.solutions/demos/marble-run), [sand game](https://blog.solgard.solutions/demos/sand-game) and [minesweeper](https://blog.solgard.solutions/demos/minesweeper).

## The Kubernetes cluster

Until December 20 I ran 26 services on three [Talos Linux](https://www.talos.dev) VMs on one [Proxmox](https://www.proxmox.com/en/proxmox-virtual-environment) box. [Flux](https://fluxcd.io) applied everything from a Git repo, which got 97 commits this year, out of 340 since I started it in January 2024. The repo is private.

### How the cluster was built

![Diagram of the Kubernetes cluster: Cloudflare Tunnel, Cilium and cert-manager in front, Flux and SOPS for GitOps, CloudNative-PG, Longhorn and NFS for data, on three Talos VMs on one Proxmox host](/images/posts/2026-my-year-in-review/cluster-stack.png)

Talos has no SSH or shell; you manage it through an API. [Cilium](https://cilium.io) replaced kube-proxy and MetalLB. Since March the secrets are in the repo too, encrypted with [SOPS](https://github.com/getsops/sops), so rebuilding the cluster only needs the age key.

### What ran on it

By December the root kustomization listed 26 directories. About half were apps I use. The rest was infrastructure those apps depended on.

| Area | Services | Notes |
| --- | --- | --- |
| Media | Jellyfin, Jellyseerr, Sonarr, Radarr, Prowlarr, qBittorrent, FlareSolverr | Jellyfin transcodes on the GPU node; qBittorrent runs behind a gluetun VPN sidecar |
| Photos | Immich | Postgres via CloudNative-PG; went from v2.7 to v3.1 this year |
| Home | Home Assistant, UniFi Network Application | HA pinned to the node with the USB radio; UniFi backed by MongoDB |
| Network | AdGuard Home + adguardhome-sync | Syncs to a Raspberry Pi instead of a second in-cluster copy |
| Automation | n8n | Its own CNPG cluster |
| Files | Syncthing, ConvertX | Syncthing as a StatefulSet |
| Web | Homepage, Proxmox proxy, blog, cube site | Homepage is the start page |
| Observability | Prometheus, Grafana, Blackbox exporter, Kepler | Kepler estimates power use per pod |
| Admin | pgAdmin | For poking at the CNPG databases |

### The cluster, month by month

April was the cluster’s busiest month: the GPU, UniFi and the Proxmox proxy all went in then. I made no commits in June or July.

| Month | What happened |
| --- | --- |
| January | Talos adjustments; Home Assistant got a proper PVC; Immich upgraded, downgraded and reconfigured in one day; Redis removed |
| February | Moved storage to a new NAS |
| March | Secrets encrypted with SOPS and age, committed to Git instead of applied by hand |
| April | NVIDIA device plugin working; Jellyfin transcoding on the GPU; ConvertX added; UniFi Network Application on MongoDB 4.4; Homepage dashboard; Proxmox UI behind the cluster ingress |
| May | pgAdmin; Gateway API CRDs; Immich 2.7.5 |
| August | Immich 3.1; Flux 2.9.4 and off deprecated beta APIs; Longhorn 1.10 → 1.11 → 1.12 in one day; CNPG operator upgraded |
| September | AdGuard syncs to a Raspberry Pi; qBittorrent’s VPN firewall fixed |
| October | VMs switched to the `host` CPU type; MongoDB 4.4 → 7.0 and UniFi 10.6; Prometheus volume grown to 16 Gi |
| November | Cilium LB pool shrunk to stop DHCP clashes; first NixOS config committed |
| December | Version bumps; Recreate strategy for every app with an RWO volume; disk space reclaimed; Longhorn frozen at 1.12.1 |

### Bloopers! What broke in the cluster

In October I drained the nodes one at a time. One node picked up the evicted pods plus Longhorn’s replica rebuilds, ran out of its 8 GB of memory, and took Longhorn’s instance manager down with it. 14 volumes faulted for a while. From then on I limited rebuilds to one per node and waited until every volume was healthy before draining the next node. Memory is also why I stayed on Longhorn 1.12.1, since 1.13 adds more instance-manager pods per node.

Cilium’s LoadBalancer pool overlapped the router’s DHCP range. Cilium answers ARP for its IPs, so when the router offered one of them to my 3D printer, the printer declined it and dropped off the network. I shrank the Cilium pool to .60–.99 and gave the printer a reservation. I still need to move the router’s DHCP pool out of that range.

Prometheus filled its volume, so I grew it to 16 Gi and capped the TSDB by size. In December the nodes ran low on disk, and Jellyfin couldn’t roll out until I cleared space.

## December: the switch to NixOS

On December 20 I moved everything to one NixOS VM and shut the Talos cluster down. The config is in a public repo called [amaterasu](https://github.com/CosX/amaterasu). Solgård means roughly “sun farm” in Norwegian, and Amaterasu is the Shinto sun goddess.

Kubernetes is overkill for a home server. It made sense when I had several physical machines, but as VMs on a singular machine it made less sense. I moved to save resources. About 8 GB of the cluster’s RAM went to Kubernetes itself: three API servers, Cilium, Longhorn, Kepler and Flux. The apps only needed 5 to 6 GB. The new VM has 16 GB, and the Proxmox host keeps about 11 GB for itself and the NAS.

| Kubernetes | NixOS |
| --- | --- |
| Three Talos VMs, 8 GB each | One VM, 16 GB |
| Flux polls the repo | [comin](https://github.com/nlewo/comin) polls `main` and switches to each new commit |
| Cilium ingress and cert-manager | Caddy with one wildcard certificate for `*.solgard.solutions` |
| Longhorn volumes | Local disk for `/var/lib`; media, photos and Syncthing stay on the NAS over NFS |
| CloudNative-PG | PostgreSQL 17 from the NixOS module, with a nightly dump of the Immich database |
| SOPS secrets applied by Flux | sops-nix, with the same age key |
| About 4,000 lines of YAML | About 1,150 lines of Nix, including a Grafana dashboard |

Most services are plain NixOS modules. Home Assistant, UniFi, qBittorrent with Gluetun, FlareSolverr, adguardhome-sync and the blog run as Podman containers. UniFi is a container because nixpkgs only builds MongoDB 7 from source, and compiling it ran the VM out of memory. n8n, Kepler and the cube site didn’t make the move.

I did the migration from a runbook in the repo:

1. Shut down one Talos node to free RAM, then installed NixOS on a new VM with [nixos-anywhere](https://github.com/nix-community/nixos-anywhere).
2. Moved the stateless services.
3. Moved the stateful services one at a time: copy the volume to the VM, then point the app’s DNS rewrite and tunnel route at it.
4. Shut down the last two Talos nodes and passed the RTX 2080 and the Zigbee stick through to the new VM, in a window of about 45 minutes.

The cutover finished at 23:15, and a test encode confirmed NVENC works. A few services needed more than a copy:

- I restored the Immich dump into a fresh database made by the NixOS module, leaving out the Postgres extensions so the nixpkgs versions stayed.
- The old Jellyfin image had written its transcode path into `encoding.xml`, and Jellyfin wouldn’t start until I changed it to `/var/cache/jellyfin/transcodes`.
- For Syncthing, only the config and keys moved. The folders synced back from my other devices.
- Home Assistant had moved its `http:` settings into `.storage/http`, so the trusted proxies had to go there and not in `configuration.yaml`.

The day after, I added Prometheus exporters for the GPU, Podman, Postgres and Caddy, and a Grafana dashboard written in Nix.

The Talos VMs are stopped, not deleted. If the new VM runs a week without problems, I’ll delete them, archive the old repo and rotate the secrets that came across with the old age key.

## Wrapped up

2026 was an important and formative year for software developers. If you were to tell me how we work now vs. how we worked in 2025, I simply wouldn’t believe you. The vast grasp that we’re able to reach with prompting is astonishing. This is reflected in both my professional and personal projects. With that velocity, however, it’s easier than ever to become reckless. The operational tax that AI creates is real. This is mostly because of two factors: we create more and understand less of what we create.
