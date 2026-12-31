#!/usr/bin/env bash
# Builds, tests and packs the two packages for another project:  ./pack.sh ../my-app/vendor
set -euo pipefail
out=$(realpath "${1:?target folder}")
cd "$(dirname "$0")"
docker build -q -t kisterminal-dev . >/dev/null
docker run --rm --init kisterminal-dev npm test -w kisterminal-server & server=$!
docker run --rm --init kisterminal-dev npm test -w kisterminal-client & client=$!
wait $server; wait $client
docker run --rm -u "$(id -u):$(id -g)" -e HOME=/tmp -v "$out:/out" kisterminal-dev \
  npm pack -w kisterminal-server -w kisterminal-client --pack-destination /out
