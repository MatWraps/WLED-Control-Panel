#!/bin/sh
# Reads the add-on options from /data/options.json and starts the panel.
SUBNETS=$(node -e "try{process.stdout.write(String(require('/data/options.json').scan_subnets||''))}catch(e){}")
if [ -n "$SUBNETS" ]; then export WLED_SCAN_SUBNETS="$SUBNETS"; fi
exec node /app/server.js
