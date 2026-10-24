#!/bin/bash
# Keeps the media-buyer Claude session alive inside tmux «ads» (restarted 30 s after it exits or crashes).
cd /root/ecms-media-buyer || exit 1
while true; do
  /root/.local/bin/claude --remote-control "ECMS media buyer" --permission-mode dontAsk \
    "Start: follow «On start» in CLAUDE.md."
  sleep 30
done
