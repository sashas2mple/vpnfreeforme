#!/bin/bash
set -euo pipefail
dest=${1:?Sites project folder}
script_dir=$(cd "$(dirname "$0")" && pwd)
if [[ "$dest" != /* ]]; then dest="$PWD/$dest"; fi
cd "$script_dir"
mkdir -p "$dest/worker" "$dest/drizzle/meta"
cat bot.mjs > "$dest/worker/index.js"
node -e 'console.log("const HAPP_PAGE = "+JSON.stringify(require("fs").readFileSync("index.html","utf8"))+";")' >> "$dest/worker/index.js"
node -e 'console.log("const TEST_PAGE = "+JSON.stringify(require("fs").readFileSync("demo.html","utf8"))+";")' >> "$dest/worker/index.js"
sed '/^import /d' qa/inbox.mjs demo.mjs mail-queue.mjs personal.mjs worker.mjs >> "$dest/worker/index.js"
cp -R drizzle/ "$dest/drizzle/"
