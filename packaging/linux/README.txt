WLED Panel for Linux (x64 PCs, or arm64 for Raspberry Pi 4/5 with 64-bit Raspberry Pi OS)

Everything it needs is included. No Node.js install is needed.

Desktop computer:
  ./install.sh           adds WLED Panel to your app menu
  wled-panel             starts it and opens http://localhost:8790

Raspberry Pi or home server (always on, no screen):
  ./install.sh --service starts the panel now and every time the computer boots.
  Then open http://<the Pi's IP address>:8790 from your phone or computer.

Stop it:      wled-panel --stop   (or systemctl --user stop wled-panel for the service)
Remove it:    ./uninstall.sh      (add --purge to also delete your settings)
Settings, layout and backups: ~/.local/share/wled-panel   Log: panel.log in that folder.
