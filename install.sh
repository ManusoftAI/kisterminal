#!/bin/bash
# Installs kisterminal on Linux or a Mac, for the logged-in user only and without sudo:
#
#   curl -fsSL https://raw.githubusercontent.com/ManusoftAI/kisterminal/main/install.sh | bash
#
# It gets the code into ~/kisterminal (KISTERMINAL_HOME = somewhere else), Node.js if there is none, builds it and
# asks two questions. Started from a folder that has the code already it uses that. Without questions:
#
#   ... | bash -s -- --yes        only this computer, a made-up password; more options: kisterminal --help
set -euo pipefail
REPO="${KISTERMINAL_REPO:-https://github.com/ManusoftAI/kisterminal}"
NODE_VERSION=22   # the newest of this line, if the computer has none

bold="" dim="" red="" orange="" off=""
if [ -t 1 ] && [ -z "${NO_COLOR+x}" ]; then
  bold=$'\033[1m' dim=$'\033[2m' red=$'\033[31m' orange=$'\033[38;5;202m' off=$'\033[0m'
fi
say() { printf '\n%s●%s %s\n' "${orange}" "${off}" "$*"; }
die() { printf '\n%sERROR:%s %s\n' "${red}" "${off}" "$*" >&2; exit 1; }

work() {   # work <title> <command ...>: what the command said only comes if it failed
  local title="$1" log
  shift
  printf '%s●%s %s %s…%s\n' "${orange}" "${off}" "${title}" "${dim}" "${off}"
  log="$(mktemp)"
  if ! "$@" >"${log}" 2>&1; then tail -n 40 "${log}" >&2; rm -f "${log}"; die "${title}: did not work"; fi
  rm -f "${log}"
}

missing_programs() {
  local missing=() p
  for p in git curl tmux python3; do command -v "${p}" >/dev/null || missing+=("${p}"); done
  if [ "${OS}" = linux ]; then   # there is no ready-made terminal module for Linux, so it is compiled
    command -v make >/dev/null || missing+=(make)
    command -v g++ >/dev/null || missing+=(g++)
    command -v tar >/dev/null || missing+=(tar)
  fi
  [ ${#missing[@]} -eq 0 ] && return
  local how="with the package manager of your system"
  if [ "${OS}" = darwin ]; then how="brew install ${missing[*]}"
  elif command -v apt-get >/dev/null; then how="sudo apt install ${missing[*]}"
  elif command -v dnf >/dev/null; then how="sudo dnf install ${missing[*]/g++/gcc-c++}"
  elif command -v pacman >/dev/null; then how="sudo pacman -S --needed ${missing[*]/g++/gcc}"
  elif command -v apk >/dev/null; then how="sudo apk add ${missing[*]}"
  fi
  die "Missing: ${missing[*]}. Install it and start again:  ${how}"
}

check_tmux() {
  local v
  v="$(tmux -V | sed 's/[^0-9.]//g')"
  case "${v}" in 0.*|1.*|2.*|3.0*|3.1*) die "tmux ${v} is too old, 3.2 or newer is needed" ;; esac
}

node_ok() { "$1" -e 'process.exit(parseInt(process.versions.node) >= 22 ? 0 : 1)' 2>/dev/null; }

find_node() {   # sets NODE_BIN, the folder with node and npm
  local system
  system="$(command -v node || true)"
  if [ -n "${system}" ] && node_ok "${system}" && command -v npm >/dev/null; then
    NODE_BIN="$(dirname "${system}")"
    return
  fi
  NODE_BIN="${ROOT}/.node/bin"
  if [ -x "${NODE_BIN}/node" ] && node_ok "${NODE_BIN}/node"; then return; fi
  work "Loading Node.js ${NODE_VERSION}, only for kisterminal" load_node
}

load_node() {
  local arch base name tmp
  case "$(uname -m)" in x86_64|amd64) arch=x64 ;; aarch64|arm64) arch=arm64 ;; *) echo "No Node.js for $(uname -m)"; return 1 ;; esac
  if [ -e /etc/alpine-release ]; then echo "On Alpine install it first: apk add nodejs npm"; return 1; fi
  base="https://nodejs.org/dist/latest-v${NODE_VERSION}.x"
  tmp="$(mktemp -d)"
  curl -fsSL --retry 3 --max-time 60 "${base}/SHASUMS256.txt" -o "${tmp}/sums" || return 1
  name="$(sed -n "s/^[0-9a-f]*  \(node-v[0-9.]*-${OS}-${arch}\.tar\.gz\)$/\1/p" "${tmp}/sums")"
  [ -n "${name}" ] || return 1
  curl -fsSL --retry 3 --max-time 600 "${base}/${name}" -o "${tmp}/${name}" || return 1
  (cd "${tmp}" && grep "  ${name}\$" sums | { sha256sum -c - 2>/dev/null || shasum -a 256 -c -; }) || return 1
  rm -rf "${ROOT}/.node" && mkdir -p "${ROOT}/.node" || return 1
  tar xzf "${tmp}/${name}" -C "${ROOT}/.node" --strip-components 1 || return 1
  rm -rf "${tmp}"
}

build() {
  export PATH="${NODE_BIN}:${PATH}"
  # The headers of Node.js usually come with it; otherwise the compiler loads them
  if [ -e "${NODE_BIN}/../include/node/node_api.h" ]; then npm_config_nodedir="$(cd "${NODE_BIN}/.." && pwd)"; export npm_config_nodedir; fi
  cd "${ROOT}" && npm ci --no-audit --no-fund && npm run build
}

put_command() {   # a small script and no link: Node.js may only exist in here
  mkdir -p "${HOME}/.local/bin"
  printf '#!/bin/sh\nexec "%s/node" "%s/app/cli.mjs" "$@"\n' "${NODE_BIN}" "${ROOT}" > "${HOME}/.local/bin/kisterminal"
  chmod +x "${HOME}/.local/bin/kisterminal"
}

main() {   # everything in a function: bash has read it all before an update replaces this file
  case "$(uname -s)" in Linux) OS=linux ;; Darwin) OS=darwin ;; *) die "Only Linux and macOS. On Windows use WSL." ;; esac
  [ "$(id -u)" != 0 ] || [ -n "${KISTERMINAL_ROOT_OK:-}" ] || die "Please not as root: whoever logs in would get a root shell."
  local update=""
  if [ "${1:-}" = --update ]; then update=1; shift; fi
  missing_programs
  check_tmux

  local here=""
  if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "${BASH_SOURCE[0]}" ]; then here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; fi
  if [ -n "${here}" ] && [ -f "${here}/app/cli.mjs" ]; then ROOT="${here}"
  else
    ROOT="${KISTERMINAL_HOME:-${HOME}/kisterminal}"
    if [ -d "${ROOT}/.git" ]; then work "Getting the newest version" git -C "${ROOT}" pull --ff-only
    elif [ -e "${ROOT}" ]; then die "${ROOT} exists and is something else. Another place: KISTERMINAL_HOME=..."
    else work "Loading kisterminal into ${ROOT}" git clone --depth 1 "${REPO}" "${ROOT}"
    fi
  fi

  find_node
  work "Building, this takes a minute" build
  put_command

  if [ -n "${update}" ]; then "${HOME}/.local/bin/kisterminal" restart; return; fi
  # curl | bash: the questions need the keyboard, not the script
  if [ ! -t 0 ] && { : </dev/tty; } 2>/dev/null; then "${HOME}/.local/bin/kisterminal" setup "$@" </dev/tty
  else "${HOME}/.local/bin/kisterminal" setup "$@"
  fi
  case ":${PATH}:" in *":${HOME}/.local/bin:"*) ;; *) say "The command is ${bold}~/.local/bin/kisterminal${off}. That folder is not in your PATH yet; on most systems it is after the next login." ;; esac
}
main "$@"
