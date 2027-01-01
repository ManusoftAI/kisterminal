#!/bin/bash
# The app and the demo in real browsers, all in containers: tests/browser/run.sh [folder for screenshots]
set -euo pipefail
cd "$(dirname "$0")/../.."
image="${PLAYWRIGHT_IMAGE:-mcr.microsoft.com/playwright:latest}"
name="kisterminal-browser-$$"
work="$(mktemp -d)"
trap 'docker rm -f "${name}" >/dev/null 2>&1 || true; rm -rf "${work}"' EXIT
docker build -q -t kisterminal-dev . >/dev/null

# One server for each browser and each file (app, wake, use), otherwise they see each other's tabs
docker run -d --init --name "${name}" --hostname workshop -e KISTERMINAL_PASSWORD=for-this-test-only -e KISTERMINAL_ROOT_OK=1 kisterminal-dev sh -c '
  npm run demo >/dev/null 2>&1
  for port in $(seq 5478 5489); do
    export KISTERMINAL_CONFIG=/tmp/$port; mkdir -p $KISTERMINAL_CONFIG
    [ $port -ge 5486 ] && small=true || small=false # use.mjs minimizes tabs, the others have the default
    echo "{\"tmuxSocket\": \"test$port\", \"minimizeTabs\": $small}" > $KISTERMINAL_CONFIG/config.json
    node app/cli.mjs setup --yes --no-service --port $port >/dev/null && node app/cli.mjs start &
  done
  wait' >/dev/null
docker exec "${name}" node -e '
  const up = (port) => fetch(`http://localhost:${port}/api/session`).then((r) => r.ok, () => false);
  const look = async (left) => {
    if ((await Promise.all(Array.from({ length: 12 }, (_, i) => up(5478 + i)))).every(Boolean)) process.exit(0);
    if (!left) process.exit(1);
    setTimeout(look, 300, left - 1);
  };
  look(150);' || { docker logs "${name}"; exit 1; }
docker cp -q "${name}:/kisterminal/demo/dist" "${work}/demo"
cp tests/browser/*.mjs "${work}"
mkdir "${work}/node_modules"

lib="$(tests/browser/playwright.sh "${image}")"
shots=()
if [ -n "${1:-}" ]; then mkdir -p "$1"; shots=(-v "$(cd "$1" && pwd):/shots" -e SHOTS=/shots); fi
docker run --rm --init --network "container:${name}" -u "$(id -u):$(id -g)" -e HOME=/tmp -e PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
  -e PASSWORD=for-this-test-only "${shots[@]}" -v "${work}/demo:/demo:ro" -v "${work}:/w:ro" -v "${lib}:/w/node_modules:ro" "${image}" \
  sh -c 'cd /w; bad=0
    node demo.mjs & one=$!; node app.mjs || bad=1; wait $one || bad=1
    node wake.mjs & one=$!; node use.mjs || bad=1; wait $one || bad=1
    exit $bad'
