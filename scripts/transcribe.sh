#!/bin/zsh
# Local speech to text for recordings in any language (Apple Silicon, MLX Whisper).
# The audio never leaves this Mac. Only the first run uses the network, to install
# the tool and download the open Whisper model (about 3 GB). ffmpeg is not needed:
# the sound is read with PyAV (the pip package "av"), which brings its own decoder.
# Exit codes: 3 = voice cannot work on this Mac, 4 = the tool could not be downloaded.
#
# Usage: scripts/transcribe.sh <audio-file> <output-dir> <language>
#   language: a code such as ta, en or de. For mixed speech give the one that is not English.
#   It is required: when Whisper guesses, it can silently drop the other language. "auto" lets
#   Whisper find the language itself; it is meant for short spoken messages (the Speak button).
#   "timed" is "auto" for a message that names a time: German, Dutch, Danish, Swedish and Norwegian
#   stay as spoken, because Whisper turns "halb drei" (2:30) into "half past three".
# Writes: <name>.english.txt, in English (but see "timed"). Each line starts with its time, and (?) marks
#         a line Whisper was not sure about. Other languages are translated directly: on a real
#         Tamil call, writing the Tamil words got stuck repeating nonsense.
set -euo pipefail

AUDIO="${1:?usage: scripts/transcribe.sh <audio-file> <output-dir> <language>}"
OUT="${2:?usage: scripts/transcribe.sh <audio-file> <output-dir> <language>}"
LANGUAGE="${3:?language missing: give a code such as ta, en or de}"
VENV="${OWNBUDDY_WHISPER_VENV:-$HOME/.local/share/ownbuddy-whisper}"   # the variable is for tests
# a download made under the earlier name is used where it is
[[ -n "${OWNBUDDY_WHISPER_VENV:-}" || -d "$VENV" || ! -d "$HOME/.local/share/life-ops-whisper" ]] || VENV="$HOME/.local/share/life-ops-whisper"

[[ -f "$AUDIO" ]] || { echo "No such audio file: $AUDIO" >&2; exit 1; }
cannot() { echo "Voice does not work on this Mac yet." >&2; exit 3; }
no_download() { echo "The voice tool could not be downloaded." >&2; exit 4; }
[[ "$(uname -s)" == Darwin && "$(sysctl -n hw.optional.arm64 2>/dev/null)" == 1 ]] || cannot

have() { "$VENV/bin/python" -c "import $1" >/dev/null 2>&1; }
# The first python3 that is 3.9 or newer. /usr/bin/python3 is only a stand-in until Apple's developer tools are there.
find_python() {
  local p
  for p in "$(command -v python3 || true)" /usr/bin/python3; do
    [[ -n "$p" && -x "$p" ]] || continue
    [[ "$p" != /usr/bin/python3 ]] || xcode-select -p >/dev/null 2>&1 || continue
    "$p" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 9) else 1)' >/dev/null 2>&1 || continue
    echo "$p"
    return 0
  done
  return 1
}

if ! have mlx_whisper; then
  PYTHON="$(find_python)" || cannot
  echo "First run: installing MLX Whisper into $VENV ..." >&2
  # A tool folder whose Python is gone (after an upgrade) is made again.
  if [[ -f "$VENV/pyvenv.cfg" ]] && ! "$VENV/bin/python" -c "" >/dev/null 2>&1; then
    "$PYTHON" -m venv --clear "$VENV" || no_download
  else
    "$PYTHON" -m venv "$VENV" || no_download
  fi
  "$VENV/bin/pip" install -q --upgrade pip || no_download   # an old pip cannot find the ready-made packages
  "$VENV/bin/pip" install -q mlx-whisper av || no_download
elif ! have av; then
  # A tool from before: add the decoder. Without internet it still works where ffmpeg is there.
  "$VENV/bin/pip" install -q av || command -v ffmpeg >/dev/null || no_download
fi

mkdir -p "$OUT"
"$VENV/bin/python" - "$AUDIO" "$OUT" "$LANGUAGE" <<'PY'
import sys
from pathlib import Path
import mlx_whisper

audio, out, language = Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3]


def samples(path):
    """The sound as Whisper wants it: 16 kHz, one channel, 32 bit floats."""
    try:
        import av
    except ImportError:
        return str(path)  # an older tool without PyAV: Whisper reads the file with ffmpeg
    import numpy as np

    with av.open(str(path)) as box:
        if not box.streams.audio:
            sys.exit("There is no sound in this file.")
        resampler = av.AudioResampler(format="flt", layout="mono", rate=16000)
        parts = []
        for frame in box.decode(box.streams.audio[0]):
            parts += [f.to_ndarray().reshape(-1) for f in resampler.resample(frame)]
        parts += [f.to_ndarray().reshape(-1) for f in resampler.resample(None)]
    # An empty recording becomes one second of silence, which gives no text.
    return np.concatenate(parts).astype(np.float32) if parts else np.zeros(16000, np.float32)

# The full large-v3 model: the faster "turbo" one cannot translate to English.
MODEL = "mlx-community/whisper-large-v3-mlx"


sound = samples(audio)


def listen(task, spoken):
    # condition_on_previous_text=False stops Whisper from repeating one phrase in a loop.
    return mlx_whisper.transcribe(sound, path_or_hf_repo=MODEL, task=task, language=spoken, condition_on_previous_text=False)


result = listen("transcribe" if language == "en" else "translate", None if language in ("auto", "timed") else language)
if language == "timed" and result.get("language") in ("de", "nl", "da", "sv", "no", "nn"):
    result = listen("transcribe", result["language"])
lines = []
for part in result["segments"]:
    minutes, seconds = divmod(int(part["start"]), 60)
    unsure = part["compression_ratio"] > 2.4 or part["avg_logprob"] < -1 or part["temperature"] >= 0.8
    lines.append(f"[{minutes:02d}:{seconds:02d}]{' (?)' if unsure else ''} {part['text'].strip()}")
target = out / f"{audio.stem}.english.txt"
target.write_text("\n".join(lines) + "\n", encoding="utf-8")
print(target)
PY
