#!/usr/bin/env bash
set -euo pipefail

repository=$(printf '%s' "$GITHUB_REPOSITORY" | LC_ALL=C tr '[:upper:]' '[:lower:]')
printf 'image=ghcr.io/%s/%s\n' "$repository" "$IMAGE_NAME" >> "$GITHUB_OUTPUT"
