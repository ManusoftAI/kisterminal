#!/usr/bin/env bash
# Builds, tests and packs both packages into a folder:  ./pack.sh ../myhome/vendor
set -euo pipefail
out=$(realpath "${1:?target folder}")
cd "$(dirname "$0")"
docker build -q -f dev/Dockerfile -t webterm-dev . >/dev/null
docker run --rm --init webterm-dev npm test -w webterm-server & server=$!
docker run --rm --init webterm-dev npm test -w webterm-client & client=$!
wait $server; wait $client
docker run --rm -u "$(id -u):$(id -g)" -e HOME=/tmp -v "$out:/out" webterm-dev \
  npm pack -w webterm-server -w webterm-client --pack-destination /out
