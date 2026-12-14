#!/bin/bash
set -euo pipefail
dest=${1:?Sites project folder}
mkdir -p "$dest/worker" "$dest/drizzle/meta"
cat bot.mjs > "$dest/worker/index.js"
sed '1d' worker.mjs >> "$dest/worker/index.js"
cp -R drizzle/ "$dest/drizzle/"
