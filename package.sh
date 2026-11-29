#!/bin/sh
# TenkiFill ストア提出用 zip を作成する (tests と開発用ファイルを除く)
set -e
cd "$(dirname "$0")"
OUT="tenkifill.zip"
rm -f "$OUT"
zip -r "$OUT" \
  manifest.json background.js lib.js page.js \
  sidepanel.html sidepanel.css sidepanel.js icons \
  -x '*.DS_Store*'
echo "作成しました: $OUT"
unzip -l "$OUT"
