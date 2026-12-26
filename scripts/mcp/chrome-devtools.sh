#!/bin/sh
# Chrome DevTools MCP for agents (registered in .mcp.json).
#
# By default it opens Playwright's own Chromium, headless and on the GPU:
# without the GPU the maps fall back to software rendering, which is too slow
# to trace. The browser has a fresh profile each time.
#
# To use a browser you already have open instead (Brave, Chrome or another
# Chromium), start it with --remote-debugging-port=9222 and set
# CHROME_DEVTOOLS_URL=http://127.0.0.1:9222 before starting the agent.
set -e
cd "$(dirname "$0")/../.."

# Nothing leaves the machine but the browsing itself: no usage statistics,
# and no traced URLs sent to Chrome's field data (CrUX)
set -- --usageStatistics=false --performanceCrux=false "$@"

if [ -n "$CHROME_DEVTOOLS_URL" ]; then
  exec npx -y chrome-devtools-mcp@1.17.0 --browserUrl="$CHROME_DEVTOOLS_URL" "$@"
fi

chromium=$(node -e "process.stdout.write(require('playwright').chromium.executablePath())")
if [ ! -x "$chromium" ]; then
  echo "Playwright's Chromium is missing: run npx playwright install chromium" >&2
  exit 1
fi
# Headless Chrome turns GL off unless told how to reach the GPU; on Linux
# that is Vulkan (OpenGL leaves WebGL off here)
if [ "$(uname)" = Linux ]; then
  set -- --chromeArg=--use-angle=vulkan --chromeArg=--enable-features=Vulkan "$@"
fi
exec npx -y chrome-devtools-mcp@1.17.0 \
  --executablePath="$chromium" --headless --isolated --viewport=1440x900 \
  --chromeArg=--enable-gpu --chromeArg=--ignore-gpu-blocklist "$@"
