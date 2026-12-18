#!/usr/bin/env bash
# Read-only. Pass the same Compose project and file options used for rollout.
set -euo pipefail
if [[ ! ${1:-} =~ ^[0-9a-f]{40}$ ]]; then
  echo "Usage: bash verify-release.sh <full-git-sha> [compose options]" >&2
  exit 2
fi
expected=$1
shift
image=''
for service in api admin web worker; do
  ids=$(docker compose "$@" ps --all --quiet "$service")
  verified=false
  for id in $ids; do
    # deploy-main marks a replaced worker this way while its last jobs finish.
    if [[ $service == worker ]]; then
      policy=$(docker inspect --format '{{.HostConfig.RestartPolicy.Name}}' "$id")
      [[ $policy != no ]] || continue
    fi
    state=$(docker inspect --format '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$id")
    if [[ $state != 'running healthy' ]]; then
      echo "$service is not healthy" >&2
      exit 1
    fi
    current=$(docker inspect --format '{{.Image}}' "$id")
    revision=$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$current")
    if [[ $revision != "$expected" || -z $current || ( -n $image && $current != "$image" ) ]]; then
      echo "$service does not match the expected release" >&2
      exit 1
    fi
    image=$current
    verified=true
  done
  if [[ $verified != true ]]; then
    echo "No active replica for $service" >&2
    exit 1
  fi
done
echo "API, admin, web and worker healthy on the same image at $expected"
