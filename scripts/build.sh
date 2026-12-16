#!/usr/bin/env bash
# Build an installable extension ZIP:  dist/dock-turn@ubuntu-dock-turn.shell-extension.zip
# Reproducible: fixed file order, fixed timestamps, no extra attributes.
set -euo pipefail
cd "$(dirname "$0")/.."

UUID=$(python3 -c 'import json;print(json.load(open("extension/metadata.json"))["uuid"])')
OUT="dist/${UUID}.shell-extension.zip"
STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT

FILES=(metadata.json extension.js prefs.js lib/profiles.js lib/settingsBackend.js
       schemas/org.gnome.shell.extensions.dock-turn.gschema.xml)
for f in "${FILES[@]}"; do
    install -D -m 0644 "extension/$f" "$STAGE/$f"
done
install -m 0644 LICENSE "$STAGE/LICENSE"

# Pre-compile so the package also works on shells that don't compile on install.
glib-compile-schemas --strict "$STAGE/schemas"

find "$STAGE" -exec touch -h -d '2024-01-01T00:00:00Z' {} +
mkdir -p dist
rm -f "$OUT"
(cd "$STAGE" && LC_ALL=C find . -type f | LC_ALL=C sort | sed 's|^\./||' | TZ=UTC zip -X -D -q "$OLDPWD/$OUT" -@)
echo "Built $OUT"
sha256sum "$OUT"
