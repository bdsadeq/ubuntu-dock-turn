#!/usr/bin/env bash
# Check the built ZIP: layout, metadata, schema compilation, and that
# `gnome-extensions install` accepts it (into a throwaway HOME, so the real
# desktop is not touched).
set -euo pipefail
cd "$(dirname "$0")/.."
UUID=$(python3 -c 'import json;print(json.load(open("extension/metadata.json"))["uuid"])')
ZIP="dist/${UUID}.shell-extension.zip"
[ -f "$ZIP" ] || { echo "missing $ZIP; run scripts/build.sh"; exit 1; }

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

echo "== ZIP contents"
unzip -Z1 "$ZIP" | tee "$tmp/list"
expected="LICENSE
extension.js
lib/profiles.js
lib/settingsBackend.js
metadata.json
prefs.js
schemas/gschemas.compiled
schemas/org.gnome.shell.extensions.dock-turn.gschema.xml"
if [ "$(LC_ALL=C sort "$tmp/list")" != "$expected" ]; then
    echo "FAIL: unexpected ZIP layout"; diff <(echo "$expected") <(LC_ALL=C sort "$tmp/list"); exit 1
fi
echo "OK: layout (files at ZIP root, no nesting)"

mkdir "$tmp/x" && unzip -q "$ZIP" -d "$tmp/x"
python3 - "$tmp/x/metadata.json" "$UUID" <<'PY'
import json, sys
m = json.load(open(sys.argv[1]))
assert m["uuid"] == sys.argv[2]
assert "46" in m["shell-version"], m["shell-version"]
assert m["settings-schema"] == "org.gnome.shell.extensions.dock-turn"
print("OK: metadata", m["uuid"], m["shell-version"])
PY

mkdir -p "$tmp/check"
glib-compile-schemas --strict --targetdir="$tmp/check" "$tmp/x/schemas"
echo "OK: schema compiles with --strict"
GSETTINGS_SCHEMA_DIR="$tmp/x/schemas" GSETTINGS_BACKEND=memory \
    gsettings list-keys org.gnome.shell.extensions.dock-turn | sort | tr '\n' ' '; echo
echo "OK: shipped gschemas.compiled is loadable"

if command -v gnome-extensions >/dev/null; then
    mkdir -p "$tmp/home"
    HOME="$tmp/home" XDG_DATA_HOME="$tmp/home/.local/share" \
        gnome-extensions install --force "$ZIP"
    test -f "$tmp/home/.local/share/gnome-shell/extensions/$UUID/metadata.json"
    test -f "$tmp/home/.local/share/gnome-shell/extensions/$UUID/schemas/gschemas.compiled"
    echo "OK: gnome-extensions install accepted the ZIP (throwaway HOME)"
fi
echo "PACKAGE VERIFIED"
