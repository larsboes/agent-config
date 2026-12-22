#!/bin/bash
set -euo pipefail

# Extract crisp reference keyframes from a design reel/video into references/visuals/<slug>/.
# Usage:
#   extract-frames.sh <video_path> <slug> <label=HH:MM:SS|seconds> [...]
# Example:
#   extract-frames.sh ~/Downloads/reels/example.mp4 google-calendar grid-before=00:03 grid-after=00:26

if [[ $# -lt 3 ]]; then
  echo "Usage: $0 <video_path> <slug> <label=timestamp> [...]" >&2
  exit 1
fi

video="$1"
slug="$2"
shift 2

script_dir="$(cd -- "$(dirname -- "$0")" && pwd)"
out_dir="$script_dir/../references/visuals/$slug"
mkdir -p "$out_dir"

for spec in "$@"; do
  label="${spec%%=*}"
  ts="${spec#*=}"
  if [[ -z "$label" || -z "$ts" || "$label" == "$spec" ]]; then
    echo "Invalid spec '$spec' (expected label=timestamp)" >&2
    exit 1
  fi
  out="$out_dir/${label}.jpg"
  ffmpeg -hide_banner -loglevel error -y -ss "$ts" -i "$video" -frames:v 1 -q:v 3 "$out"
  echo "$out"
done
