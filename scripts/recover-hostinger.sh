#!/bin/sh
set -eu
cd "$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
unset NODE_OPTIONS GEMINI_API_KEY GOOGLE_API_KEY MANASCRIBE_GATEWAY_SECRET SESSION_SECRET GITHUB_TOKEN OPENAI_API_KEY AWS_SECRET_ACCESS_KEY GOOGLE_APPLICATION_CREDENTIALS
root=/home/u413464121/domains/tylergreaves.com/private-manascribe/state
exec /opt/alt/alt-nodejs24/root/bin/node --permission --max-old-space-size=128 --allow-fs-read=. --allow-fs-read=/proc --allow-fs-read="$root" --allow-fs-write="$root/server.lock" --allow-fs-write="$root/recovery" scripts/recover-hostinger.cjs "$@"
