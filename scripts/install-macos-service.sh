#!/usr/bin/env bash
# Keeps the hub running on a Mac: starts at login, restarts if it crashes.
#   ./scripts/install-macos-service.sh            install + start
#   ./scripts/install-macos-service.sh uninstall  stop + remove
set -euo pipefail
cd "$(dirname "$0")/.."
REPO="$(pwd)"
LABEL="local.guitar-practice-hub"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"

if [ "${1:-}" = "uninstall" ]; then
  launchctl unload "$PLIST" 2>/dev/null || true
  rm -f "$PLIST"
  echo "Removed. The hub will no longer start at login."
  exit 0
fi

NODE_DIR="$(dirname "$(command -v node || echo /usr/local/bin/node)")"
mkdir -p "$HOME/Library/LaunchAgents" data
cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>$REPO/start.sh</string></array>
  <key>WorkingDirectory</key><string>$REPO</string>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>$NODE_DIR:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$REPO/data/hub.log</string>
  <key>StandardErrorPath</key><string>$REPO/data/hub.log</string>
</dict>
</plist>
EOF
launchctl unload "$PLIST" 2>/dev/null || true
launchctl load "$PLIST"
sleep 1
echo "Installed. The hub starts at login and restarts if it stops."
echo "Log: $REPO/data/hub.log"
tail -n 6 "$REPO/data/hub.log" 2>/dev/null || true
