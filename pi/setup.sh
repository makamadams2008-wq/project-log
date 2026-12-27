#!/usr/bin/env bash
# Makes this Raspberry Pi open the ticket screen, full screen, each time it starts.
# Run it on the Pi's desktop as your normal user:  bash setup.sh
set -euo pipefail
URL="${1:-https://makamadams2008-wq.github.io/project-log/}"
URL="${URL%/}/room.html"

BROWSER="$(command -v chromium || command -v chromium-browser || true)"
if [ -z "$BROWSER" ]; then
  echo "Installing Chromium..."
  sudo apt-get update && sudo apt-get install -y chromium
  BROWSER="$(command -v chromium)"
fi

mkdir -p "$HOME/.local/bin" "$HOME/.config/autostart"
cat > "$HOME/.local/bin/ticket-screen" <<EOF
#!/usr/bin/env bash
# Wait up to 2 minutes for the network. After the first visit the page also opens offline.
for _ in \$(seq 60); do curl -fsI --max-time 2 "$URL" >/dev/null 2>&1 && break; sleep 2; done
while true; do
  "$BROWSER" --kiosk --no-first-run --noerrdialogs --disable-infobars --disable-session-crashed-bubble \\
    --password-store=basic --user-data-dir="\$HOME/.config/ticket-screen" "$URL"
  sleep 5   # reopen if it ever closes
done
EOF
chmod +x "$HOME/.local/bin/ticket-screen"
cat > "$HOME/.config/autostart/ticket-screen.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Ticket screen
Exec="$HOME/.local/bin/ticket-screen"
EOF

if command -v raspi-config >/dev/null; then
  sudo raspi-config nonint do_blanking 1 || echo "Turn off screen blanking yourself in Raspberry Pi Configuration > Display."
  sudo raspi-config nonint do_boot_behaviour B4 || echo "Turn on desktop auto login yourself in Raspberry Pi Configuration > System."
fi
echo
echo "Done. Restart the Pi, then paste the read-only token once with a keyboard."
echo "To close the screen: Alt+F4 reopens it, so stop it with:  pkill -f ticket-screen"
echo "To undo this setup:  rm ~/.config/autostart/ticket-screen.desktop"
