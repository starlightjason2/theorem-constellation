#!/usr/bin/env bash
set -euo pipefail

PLUGIN_ID="theorem-constellation"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

usage() {
  echo "Usage:"
  echo "  bash scripts/sync-local.sh /absolute/path/to/vault"
  echo "  OBSIDIAN_VAULT=/absolute/path/to/vault bash scripts/sync-local.sh"
}

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  usage
  exit 0
fi

VAULT_PATH="${1:-${OBSIDIAN_VAULT:-}}"
if [[ -z "$VAULT_PATH" ]]; then
  echo "Error: vault path is required."
  usage
  exit 1
fi

if [[ ! -d "$VAULT_PATH/.obsidian" ]]; then
  echo "Error: '$VAULT_PATH' does not look like an Obsidian vault (.obsidian missing)."
  exit 1
fi

PLUGIN_DIR="$VAULT_PATH/.obsidian/plugins/$PLUGIN_ID"
mkdir -p "$PLUGIN_DIR"

for artifact in main.js manifest.json styles.css; do
  if [[ ! -f "$ROOT_DIR/$artifact" ]]; then
    echo "Error: missing '$artifact' in repo root. Run 'npm run build' first."
    exit 1
  fi
done

cp "$ROOT_DIR/main.js" "$PLUGIN_DIR/main.js"
cp "$ROOT_DIR/manifest.json" "$PLUGIN_DIR/manifest.json"
cp "$ROOT_DIR/styles.css" "$PLUGIN_DIR/styles.css"

echo "Synced plugin to:"
echo "  $PLUGIN_DIR"
echo
echo "In Obsidian, reload 'Theorem Constellation' from Community Plugins."
