#!/bin/bash
# Makes everything in docs/media but the logo, from the demo: docs/film/make.sh
# Only the pictures: docs/film/make.sh pictures. To look at some moments of the film: docs/film/make.sh stills 2 7.5 12
# Needs Docker and uv. Everything is played by a script, nobody's real terminal is in the picture.
set -euo pipefail
cd "$(dirname "$0")/../.."
image="${PLAYWRIGHT_IMAGE:-mcr.microsoft.com/playwright:latest}"
cache="${XDG_CACHE_HOME:-${HOME}/.cache}/kisterminal"
work="${cache}/film"
rm -rf "${work}" && mkdir -p "${work}/out" "${work}/node_modules" "${cache}/fonts"
lib="$(tests/browser/playwright.sh "${image}")"
if [ ! -e "${cache}/fonts/Montserrat.ttf" ]; then   # free fonts, only needed to draw the film
  for f in montserrat@5/files/montserrat-latin-500-normal=Montserrat jetbrains-mono@5/files/jetbrains-mono-latin-400-normal=JetBrainsMono jetbrains-mono@5/files/jetbrains-mono-latin-700-normal=JetBrainsMono-Bold; do
    curl -fsSL "https://cdn.jsdelivr.net/npm/@fontsource/${f%%=*}.woff2" -o "${cache}/fonts/x.woff2"
    uv run -q --no-project --with fonttools --with brotli python -c 'import sys; from fontTools.ttLib import TTFont; f = TTFont(sys.argv[1]); f.flavor = None; f.save(sys.argv[2])' \
      "${cache}/fonts/x.woff2" "${cache}/fonts/${f##*=}.ttf"
  done
  rm "${cache}/fonts/x.woff2"
fi
docker build -q -t kisterminal-dev . >/dev/null
docker run --rm --init -v "${work}:/out" kisterminal-dev sh -c "npm run demo >/dev/null 2>&1; cp -r demo/dist /out/demo; chown -R $(id -u):$(id -g) /out/demo"
cp docs/film/*.html docs/film/*.js docs/film/*.mjs docs/media/logo.svg "${work}"
play() {
  docker run --rm --init -u "$(id -u):$(id -g)" -e HOME=/tmp -e PLAYWRIGHT_BROWSERS_PATH=/ms-playwright -v "${work}:/film:ro" -v "${work}/demo:/demo:ro" \
    -v "${work}/out:/out" -v "${lib}:/film/node_modules:ro" -v "${cache}/fonts:/usr/share/fonts/film:ro" -w /film "${image}" node "$@"
}
if [ "${1:-}" = stills ]; then play film.mjs "$@"; ls "${work}"/out/*; exit; fi
play pictures.mjs
for p in desktop phone; do
  docker run --rm -u "$(id -u):$(id -g)" -v "${work}:/w" "${image}" ffmpeg -y -loglevel error -i "/w/out/$p.png" -c:v libwebp -q:v 85 "/w/$p.webp"
  cp "${work}/$p.webp" docs/media/
done
cp "${work}/out/banner.png" demo/public/   # GitHub wants it by hand: Settings → Social preview
if [ "${1:-}" = pictures ]; then ls -la docs/media; exit; fi

parts=4
pids=()
for ((i = 0; i < parts; i++)); do play film.mjs "$i" "${parts}" & pids+=($!); done
for p in "${pids[@]}"; do wait "$p"; done
uv run -q --no-project --with numpy python docs/film/music.py "${work}/music.wav"
docker run --rm -u "$(id -u):$(id -g)" -v "${work}:/w" "${image}" ffmpeg -y -loglevel error -framerate 30 -i /w/out/f%05d.png -i /w/music.wav \
  -c:v libx264 -preset slow -crf 20 -pix_fmt yuv420p -c:a aac -b:a 128k -shortest -movflags +faststart /w/film.mp4
# From the pictures and not from the mp4, with a full picture every second: otherwise the last scene shines through
uv run -q --no-project --with pillow python - "${work}" <<'PY'
import sys
from pathlib import Path
from PIL import Image
work = Path(sys.argv[1])
frames = [Image.open(f).convert("RGB").resize((960, 540), Image.LANCZOS) for f in sorted((work / "out").glob("f*.png"))[::3]]
frames[0].save(work / "film.webp", save_all=True, append_images=frames[1:], duration=100, loop=0, quality=75, method=4, kmin=5, kmax=10)
PY
cp "${work}/film.mp4" "${work}/film.webp" docs/media/
ls -la docs/media
