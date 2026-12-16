#!/usr/bin/env bash
# Run all automated tests. Needs only gjs + glib-compile-schemas; no desktop.
# GSettings use the in-memory backend, so your real settings are never touched.
set -euo pipefail
cd "$(dirname "$0")/.."

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp extension/schemas/*.gschema.xml tests/fixtures/*.gschema.xml "$tmp/"
glib-compile-schemas --strict "$tmp"

status=0
gjs -m tests/profiles.test.js || status=1
GSETTINGS_BACKEND=memory GSETTINGS_SCHEMA_DIR="$tmp" gjs -m tests/gsettings.test.js || status=1

if [ "$status" -eq 0 ]; then echo "ALL TESTS PASSED"; else echo "TESTS FAILED"; fi
exit "$status"
