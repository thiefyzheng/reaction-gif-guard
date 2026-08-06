#!/bin/bash
# Launcher for the Reddit GIF Guard test browser on Xvfb :99.
# Starts Firefox with the dedicated profile, maximizes the window once it appears,
# then stays attached to the Firefox process (systemd keeps the service alive).
export DISPLAY=:99
/usr/bin/firefox-esr --remote-debugging-port 9223 --profile /home/agent/firefox-rbg --no-remote --new-window https://www.reddit.com/ &
FPID=$!
for i in $(seq 1 45); do
  WID=$(DISPLAY=:99 xdotool search --onlyvisible --class firefox 2>/dev/null | head -1)
  if [ -n "$WID" ]; then
    DISPLAY=:99 xdotool windowmaximize "$WID" 2>/dev/null
    break
  fi
  sleep 1
done
wait $FPID
