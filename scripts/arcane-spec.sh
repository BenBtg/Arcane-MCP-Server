#!/usr/bin/env bash
# Generate Arcane's official OpenAPI spec for a release tag, using Arcane's own
# `arcane openapi` command (backend/cli/openapi.go). Runs in CI, not at runtime.
#   scripts/arcane-spec.sh <tag> <output.json>
set -euo pipefail
TAG="$1"; OUT="$(realpath -m "$2")"
WORK="$(mktemp -d)"
git clone --quiet --depth 1 --branch "$TAG" https://github.com/getarcaneapp/arcane.git "$WORK/arcane"
cd "$WORK/arcane/backend"
# The server embeds the built frontend; the spec export doesn't need it.
mkdir -p frontend/dist && echo placeholder > frontend/dist/index.html
go build -o "$WORK/arcane-bin" ./cmd
"$WORK/arcane-bin" openapi -f json -o "$OUT.tmp"
# Pretty-print with stable key order so diffs are readable.
node -e 'const fs=require("fs");const s=JSON.parse(fs.readFileSync(process.argv[1]));fs.writeFileSync(process.argv[2],JSON.stringify(s,null,2)+"\n")' "$OUT.tmp" "$OUT"
rm -f "$OUT.tmp"
echo "Wrote $OUT ($(node -e 'console.log(Object.keys(require(process.argv[1]).paths).length)' "$OUT") paths) for Arcane $TAG"
