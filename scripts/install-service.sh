#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
root=$(pwd -P)
node=$(type -P node)
unit=life-dashboard.service
dir=${XDG_CONFIG_HOME:-"$HOME/.config"}/systemd/user
target="$dir/$unit"
marker='# Managed by life-dashboard/scripts/install-service.sh'
if [[ -L "$target" || ( -e "$target" && "$(head -n1 "$target")" != "$marker" ) ]]; then
  echo "Служба уже настроена вручную: $target" >&2
  exit 1
fi
if [[ ! -d node_modules ]]; then
  echo 'Сначала установи зависимости командой npm ci.' >&2
  exit 1
fi
if [[ $root == *$'\n'* || ! $node =~ ^/[a-zA-Z0-9_./+-]+$ ]]; then
  echo 'Проверь путь к проекту и исполняемому файлу Node.js.' >&2
  exit 1
fi
mkdir -p "$dir"
tmp=$(mktemp -d)
trap 'rm -f "$tmp/$unit"; rmdir "$tmp"' EXIT
cat >"$tmp/$unit" <<UNIT
$marker
[Unit]
Description=Life Dashboard
StartLimitIntervalSec=0

[Service]
Type=exec
WorkingDirectory=${root//%/%%}
ExecStart=$node src/main.mjs
Restart=always
RestartSec=5s
TimeoutStopSec=30s
LimitCORE=0

[Install]
WantedBy=default.target
UNIT

systemd-analyze --user verify "$tmp/$unit"
install -m 0644 "$tmp/$unit" "$target"
# A transient unit takes precedence until stopped.
if [[ $(systemctl --user show "$unit" -p Transient --value) == yes ]]; then
  systemctl --user stop "$unit"
fi
systemctl --user daemon-reload
systemctl --user enable "$unit"
systemctl --user restart "$unit"
systemctl --user is-active "$unit"
