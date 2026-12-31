#!/usr/bin/env bash
# Installs the committed state like a new user would, in a fresh container, and runs all tests there:
#   tests/install.sh ubuntu:24.04 debian:12 ...
set -euo pipefail
cd "$(dirname "$0")/.."
repo=$(mktemp -d); trap 'rm -rf "$repo"' EXIT
git clone -q --bare . "$repo/kisterminal.git"; chmod -R a+rX "$repo"
one() {
  local image; image="kisterminal-try-$(echo "$1" | tr -c 'a-z0-9\n' -)"
  # The packages are what the user installs, so they may come from the cache of Docker
  docker build -q -t "$image" - >/dev/null <<EOF
FROM $1
RUN apt-get update -qq && apt-get install -qq -y git curl tmux python3 make g++ ca-certificates procps
RUN useradd -m -s /bin/bash anna
EOF
  docker run --rm --init -v "$repo:/src:ro" -v "$PWD/install.sh:/install.sh:ro" "$image" bash -c '
    set -e
    cat > /home/anna/try.sh <<"EOF"
set -e
git config --global --add safe.directory "*"
export KISTERMINAL_REPO=file:///src/kisterminal.git KISTERMINAL_PASSWORD="some long password"
cat /install.sh | bash -s -- --yes
export PATH="$HOME/.local/bin:$PATH"
(kisterminal start > start.log 2>&1 &)
sleep 2
kisterminal status | grep -v "no autostart"
code=$(curl -s -o /dev/null -w "%{http_code}" -X POST -H "Content-Type: application/json" -d "{\"password\": \"$KISTERMINAL_PASSWORD\"}" http://localhost:5478/api/login)
[ "$code" = 200 ] && echo "login works"
cd kisterminal && export PATH="$PWD/.node/bin:$PATH"
unset KISTERMINAL_PASSWORD
npm test 2>&1 | grep -E "^not ok|^# (pass|fail)|^ +error:"
EOF
    su - anna -c "bash try.sh"'
}
for image in "$@"; do one "$image" > "$repo/${image//[:\/]/-}.log" 2>&1 && echo "PASS $image" || { echo "FAIL $image"; tail -n 40 "$repo/${image//[:\/]/-}.log"; bad=1; } & done
wait
cat "$repo"/*.log | grep -E "tmux|login works|# (pass|fail)" || true
