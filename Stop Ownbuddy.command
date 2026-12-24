#!/bin/bash
# Double-click this file to stop Ownbuddy. All the work is in scripts/launcher/stop.sh.
cd "$(dirname "$0")" || exit 1
exec bash scripts/launcher/stop.sh
