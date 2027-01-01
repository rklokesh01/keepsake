#!/bin/sh
# Runs every test in a throwaway folder. Needs Node, ffmpeg, Python with Pillow, and Playwright with Chromium:
#   pip install playwright pillow && playwright install chromium
set -e
here=$(cd "$(dirname "$0")" && pwd)
export REPO=$(dirname "$here") WORK=$(mktemp -d)
cp "$here"/*.py "$here"/mock.mjs "$here"/page.html "$WORK"; cd "$WORK"; mkdir img
check() { python3 "$1" | tee out.txt; if grep -q '^FAIL' out.txt || ! grep -q '^PASS' out.txt; then echo "$1 failed"; exit 1; fi; }
python3 images.py
check site.py
check password.py
ffmpeg -loglevel error -y -f lavfi -i testsrc2=s=640x480:d=3 -f lavfi -i sine=d=3 -c:v libvpx-vp9 -c:a libopus -shortest img/clip.webm
head -c 27000000 /dev/urandom > img/huge.webm
cp "img/Night market.png" img/cover.png
# The clip tests need a site name Chrome won't force to HTTPS, so they use a copy that also accepts pins.test.
cp -R "$REPO/extension" extt
sed -i.bak 's/|are\\\.na)\$/|are\\.na|pins\\.test)$/' extt/worker.js
grep -q 'pins' extt/worker.js
check clips.py
echo "All tests passed. Screenshots are in $WORK"
