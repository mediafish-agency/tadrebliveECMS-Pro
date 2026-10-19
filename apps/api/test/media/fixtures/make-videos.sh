#!/usr/bin/env bash
# The video fixtures of apps/api/test/media/video.spec.ts (Phase 7 §C.2), a few KB each: bash make-videos.sh <dir>
# (ffmpeg 6.1 with libx264 and the native AAC encoder; the bytes are not bit-for-bit reproducible across builds, the
# spec only relies on what they are).
set -euo pipefail
out=${1:-.}
src=(-f lavfi -i "testsrc2=size=64x36:rate=10:duration=1")
# a silent loop clip: baseline 3.0, faststart, no metadata (what the showcase's encode.ts writes)
ffmpeg -hide_banner -loglevel error -y "${src[@]}" -c:v libx264 -profile:v baseline -level 3.0 -pix_fmt yuv420p -crf 35 \
  -movflags +faststart -an -map_metadata -1 -fflags +bitexact "$out/video-loop.mp4"
# with an AAC track (a click-to-play video; never a loop)
ffmpeg -hide_banner -loglevel error -y "${src[@]}" -f lavfi -i "sine=frequency=440:duration=1:sample_rate=8000" -c:v libx264 -profile:v main \
  -pix_fmt yuv420p -crf 35 -c:a aac -b:a 8k -ac 1 -movflags +faststart -map_metadata -1 -fflags +bitexact -shortest "$out/video-av.mp4"
# the index AFTER the media data (no faststart), with a title and a location
ffmpeg -hide_banner -loglevel error -y "${src[@]}" -c:v libx264 -profile:v high -pix_fmt yuv420p -crf 35 -an \
  -metadata title="secret title" -metadata location="+30.0444+031.2357/" "$out/video-tail.mp4"
# the same moved to faststart, metadata kept (udta / meta / ilst / loci and the encoder's names)
ffmpeg -hide_banner -loglevel error -y -i "$out/video-tail.mp4" -c copy -movflags +faststart \
  -metadata title="secret title" -metadata location="+30.0444+031.2357/" "$out/video-meta.mp4"
