#!/bin/bash
# Prints the folder with the Playwright library that fits the browsers in the image, and gets it if needed: playwright.sh <image>
set -euo pipefail
image="$1"
version="$(docker run --rm "${image}" sed -n 's/.*"driverVersion": *"\([^"]*\)".*/\1/p' /ms-playwright/.docker-info)"
lib="${XDG_CACHE_HOME:-${HOME}/.cache}/kisterminal/playwright-${version}"
if [ ! -d "${lib}/node_modules/playwright" ]; then
  mkdir -p "${lib}"
  docker run --rm -u "$(id -u):$(id -g)" -e HOME=/tmp -v "${lib}:/lib-dir" -w /lib-dir "${image}" npm install --no-audit --no-fund --silent "playwright@${version}" >&2
fi
echo "${lib}/node_modules"
