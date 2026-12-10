#!/usr/bin/env bash
# Create Once. Distribute iNFiN8. - one master in, all platform variants out. Never modifies the master.
# Desktop-quality twin of the in-browser converter (studio.js + media.js use the same layout and encode intent).
# Usage: [PREFIX=clip-name] [COVER_T=13.2] make_exports.sh <master.mov|mp4> <out_dir> [captions.srt]   (PREFIX defaults to the out_dir parent folder name)
#  Layout rule: DJ's art is never cropped. It is scaled to full width and placed on matte black (#0B0B0B).
#  Works for landscape or square masters. If the master is already 9:16 or 4:5 it is just normalized.
set -euo pipefail
IN="$1"; OUT="$2"; SRT="${3:-}"
NAME="${PREFIX:-$(basename "$(dirname "$(realpath "$OUT")")")}"; mkdir -p "$OUT"
BG="${BG:-0x000000}"   # matte black (set BG=0x0B0B0B for the softer black used on kyoto-001)
ENC=(-c:v libx264 -profile:v high -level 4.1 -preset slow -crf 18 -maxrate 12M -bufsize 24M -pix_fmt yuv420p -g 60
     -colorspace bt709 -color_primaries bt709 -color_trc bt709 -c:a aac -b:a 192k -ar 48000 -movflags +faststart)
# fit(W,H,TW,TH,TOP): scale to the width (or height if the master is taller than the target) and pad on matte black
fit() { # $1=TW $2=TH $3=y-offset-mode (top px or "c" for centered)
  local TW=$1 TH=$2 TOP=$3
  local s="scale='if(gt(a,$TW/$TH),$TW,-2)':'if(gt(a,$TW/$TH),-2,$TH)':flags=lanczos"
  local y="(oh-ih)/2"; [ "$TOP" != "c" ] && y="$TOP"
  echo "fps=30,$s,pad=$TW:$TH:(ow-iw)/2:$y:color=$BG,setsar=1,format=yuv420p"
}
HERE="$(cd "$(dirname "$0")" && pwd)"
# 9:16 clean (art sits at y=330 so the lower band stays free for captions / app UI)
ffmpeg -v error -y -i "$IN" -vf "$(fit 1080 1920 330)" "${ENC[@]}" "$OUT/${NAME}_9x16_1080x1920.mp4"
# 4:5 clean, art centered
ffmpeg -v error -y -i "$IN" -vf "$(fit 1080 1350 c)" "${ENC[@]}" "$OUT/${NAME}_4x5_1080x1350.mp4"
# 1:1 clean, art centered (X)
ffmpeg -v error -y -i "$IN" -vf "$(fit 1080 1080 c)" "${ENC[@]}" "$OUT/${NAME}_1x1_1080x1080.mp4"
if [ -n "$SRT" ]; then
  # strong words are masked (d*mn) in every caption file that shows on screen; the input SRT is never edited
  python3 "$HERE/mask_profanity.py" "$SRT" "$OUT/${NAME}.srt"
  ffmpeg -v error -y -i "$OUT/${NAME}.srt" "$OUT/${NAME}.vtt"   # WebVTT copy for web players
  python3 "$HERE/srt_to_ass.py" "$SRT" "$OUT/.${NAME}.ass"
  # optional burned-in captions for TikTok / Reels (muted autoplay)
  ffmpeg -v error -y -i "$IN" -vf "$(fit 1080 1920 330),ass='$OUT/.${NAME}.ass'" "${ENC[@]}" "$OUT/${NAME}_9x16_1080x1920_CAPTIONED.mp4"
fi
# covers: strongest frame (default t=13.2s, Audrey's "Kyoto in the fall" beat) from the clean exports
T="${COVER_T:-13.2}"
ffmpeg -v error -y -ss "$T" -i "$OUT/${NAME}_9x16_1080x1920.mp4" -frames:v 1 -q:v 2 "$OUT/${NAME}_cover_1080x1920.jpg"
ffmpeg -v error -y -ss "$T" -i "$OUT/${NAME}_4x5_1080x1350.mp4" -frames:v 1 -q:v 2 "$OUT/${NAME}_cover_1080x1350.jpg"
ffmpeg -v error -y -ss "$T" -i "$OUT/${NAME}_1x1_1080x1080.mp4" -frames:v 1 -q:v 2 "$OUT/${NAME}_cover_1080x1080.jpg"
echo "done:"; ls -lh "$OUT" | grep -v ^total
