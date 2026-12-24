#!/bin/zsh
# The Notes tab's recording job (run by the web app in the background).
# A video (mp4, mov) keeps only its sound, as <name>.m4a next to it, and the video copy is removed.
# scripts/transcribe.sh writes <name>.english.txt. Everything runs on this Mac; nothing is uploaded.
#
# Usage: scripts/notes-recording.sh <recording> <output-dir> <language>
set -euo pipefail

IN="${1:?usage: scripts/notes-recording.sh <recording> <output-dir> <language>}"
OUT="${2:?usage: scripts/notes-recording.sh <recording> <output-dir> <language>}"
LANGUAGE="${3:?language missing: ta or en}"
HERE="${0:A:h}"

[[ -f "$IN" ]] || { echo "No such recording: $IN" >&2; exit 1; }
VENV="${OWNBUDDY_WHISPER_VENV:-$HOME/.local/share/ownbuddy-whisper}"
# a download made under the earlier name is used where it is
[[ -n "${OWNBUDDY_WHISPER_VENV:-}" || -d "$VENV" || ! -d "$HOME/.local/share/life-ops-whisper" ]] || VENV="$HOME/.local/share/life-ops-whisper"
VIDEO=
case "${IN:e:l}" in
  mp4|mov)
    if command -v ffmpeg >/dev/null; then
      AUDIO="${IN:r}.m4a"
      echo "Keeping only the sound of the video ..."
      ffmpeg -nostdin -loglevel error -y -i "$IN" -vn -c:a copy "$AUDIO" \
        || ffmpeg -nostdin -loglevel error -y -i "$IN" -vn -c:a aac "$AUDIO"
      rm -f "$IN"
      IN="$AUDIO"
    else
      VIDEO="$IN"   # without ffmpeg the sound is taken out afterwards, with the decoder of the voice tool
    fi
    ;;
esac
echo "Turning the recording into text with Whisper on this Mac ..."
"$HERE/transcribe.sh" "$IN" "$OUT" "$LANGUAGE"

# Keep only the sound of the video. If that fails, the video stays and nothing is lost.
if [[ -n "$VIDEO" ]]; then
  echo "Keeping only the sound of the video ..."
  "$VENV/bin/python" - "$VIDEO" "${VIDEO:r}.m4a" <<'PY' && rm -f "$VIDEO" || { rm -f "${VIDEO:r}.m4a.part"; echo "The video was kept." >&2; }
import os
import sys
import av

source, target = sys.argv[1], sys.argv[2]
with av.open(source) as box, av.open(target + ".part", "w", format="ipod") as new:
    sound = box.streams.audio[0]
    stream = new.add_stream("aac", rate=sound.rate or 44100)
    for frame in box.decode(sound):
        frame.pts = None
        new.mux(stream.encode(frame))
    new.mux(stream.encode(None))
os.replace(target + ".part", target)
PY
fi
