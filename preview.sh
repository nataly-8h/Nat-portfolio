#!/bin/sh
# Renders the page to PNGs so the layout can be reviewed without opening a
# browser. Run from the project root:  sh preview.sh
#
# The agent's shell is sandboxed and cannot start a browser, but it can read
# the PNGs this writes into the project folder.
#
#   preview-desktop.png  1440px wide, full page
#   preview-phone.png     390px wide, full page

set -e
cd "$(dirname "$0")"

CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
URL="file://$(pwd)/index.html"

if [ ! -x "$CHROME" ]; then
  echo "Chrome not found at: $CHROME" >&2
  echo "Edit CHROME in this script, or open index.html and take a screenshot." >&2
  exit 1
fi

# 7000px is taller than any current section stack, so nothing is cut off
"$CHROME" --headless=new --no-sandbox --disable-gpu --hide-scrollbars \
  --window-size=1440,7000 --virtual-time-budget=8000 \
  --screenshot="$(pwd)/preview-desktop.png" "$URL" >/dev/null 2>&1 || true

"$CHROME" --headless=new --no-sandbox --disable-gpu --hide-scrollbars \
  --window-size=390,7000 --virtual-time-budget=8000 \
  --screenshot="$(pwd)/preview-phone.png" "$URL" >/dev/null 2>&1 || true

ls -l preview-desktop.png preview-phone.png 2>/dev/null || {
  echo "Nothing was written — headless Chrome failed." >&2
  exit 1
}
