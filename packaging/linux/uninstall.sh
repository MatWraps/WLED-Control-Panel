#!/usr/bin/env sh
# Removes WLED Panel. Your settings in ~/.local/share/wled-panel are kept unless you add --purge.
DEST="${XDG_DATA_HOME:-$HOME/.local/share}/wled-panel-app"
systemctl --user disable --now wled-panel.service 2>/dev/null || true
rm -f "$HOME/.config/systemd/user/wled-panel.service"
[ -x "$DEST/wled-panel" ] && "$DEST/wled-panel" --stop >/dev/null 2>&1 || true
rm -f "${XDG_DATA_HOME:-$HOME/.local/share}/applications/wled-panel.desktop" "$HOME/.local/bin/wled-panel"
rm -rf "$DEST"
[ "$1" = "--purge" ] && rm -rf "${XDG_DATA_HOME:-$HOME/.local/share}/wled-panel" && echo "Settings deleted."
echo "WLED Panel removed."
