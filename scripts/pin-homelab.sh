#!/usr/bin/env bash
# Pins the blog image in a checkout of CosX/amaterasu and pushes to main.
# comin on the homelab host deploys whatever lands there.
# Usage: pin-homelab.sh <amaterasu checkout> <tag> <sha256 digest>
set -euo pipefail

cd "$1"
tag=$2
digest=$3
file=modules/web.nix

[[ $tag =~ ^[0-9]+$ ]] || { echo "Bad tag: $tag" >&2; exit 1; }
[[ $digest =~ ^sha256:[0-9a-f]{64}$ ]] || { echo "Bad digest: $digest" >&2; exit 1; }

image="ghcr.io/cosx/blog:$tag@$digest"

for _ in 1 2 3; do
    git fetch --quiet origin main
    git reset --quiet --hard origin/main

    if [[ $(grep -c '"ghcr\.io/cosx/blog:[^"]*"' "$file") != 1 ]]; then
        echo "Expected exactly one blog image in $file" >&2
        exit 1
    fi
    current=$(sed -nE 's|.*"ghcr\.io/cosx/blog:([0-9]+)@.*|\1|p' "$file")
    if [[ -n $current && $current -gt $tag ]]; then
        echo "Already on newer image $current, skipping $tag"
        exit 0
    fi

    sed -i.bak -E "s|\"ghcr\.io/cosx/blog:[^\"]*\"|\"$image\"|" "$file"
    rm "$file.bak"
    if git diff --quiet; then
        echo "Already pinned to $image"
        exit 0
    fi

    git commit --quiet -m "chore(blog): Pin image to $tag" -- "$file"
    if git push --quiet origin HEAD:main; then
        echo "Pinned $image"
        exit 0
    fi
    echo "Push failed, retrying on the latest main" >&2
done
exit 1
