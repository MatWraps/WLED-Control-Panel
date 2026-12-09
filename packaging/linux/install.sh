#!/usr/bin/env sh
# Installs WLED Panel for the current user (no root needed).
#   ./install.sh            add WLED Panel to the app menu
#   ./install.sh --service  also run it as a background service that starts with the computer
#                           (best for a Raspberry Pi or a home server with no screen)
set -e
SRC="$(cd "$(dirname "$0")" && pwd)"
DEST="${XDG_DATA_HOME:-$HOME/.local/share}/wled-panel-app"
APPS="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
mkdir -p "$DEST" "$APPS"
[ -x "$DEST/wled-panel" ] && "$DEST/wled-panel" --stop >/dev/null 2>&1 || true
if [ "$SRC" != "$DEST" ]; then rm -rf "$DEST/app"; cp -r "$SRC/." "$DEST/"; fi
cat > "$APPS/wled-panel.desktop" <<DESK
[Desktop Entry]
Type=Application
Name=WLED Panel
Comment=One control panel for all your WLED lights
Exec="$DEST/wled-panel"
Icon=$DEST/icon.png
Terminal=false
Categories=Utility;
DESK
mkdir -p "$HOME/.local/bin" && ln -sf "$DEST/wled-panel" "$HOME/.local/bin/wled-panel"
echo "Installed to $DEST. Find WLED Panel in your app menu, or run: wled-panel"

if [ "$1" = "--service" ]; then
  U="$HOME/.config/systemd/user"; mkdir -p "$U"
  cat > "$U/wled-panel.service" <<SVC
[Unit]
Description=WLED Panel
After=network-online.target

[Service]
ExecStart=$DEST/node $DEST/app/packaging/launcher.js --no-open
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
SVC
  systemctl --user daemon-reload
  systemctl --user enable --now wled-panel.service
  loginctl enable-linger "$USER" 2>/dev/null || echo "Note: run 'sudo loginctl enable-linger $USER' so the panel keeps running when nobody is logged in."
  IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
  echo "WLED Panel runs as a service now. Open http://${IP:-<this-computer-ip>}:8790 from any phone or computer."
fi
