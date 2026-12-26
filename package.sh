#!/bin/sh
# TenkiFill ストア提出用 zip を作成する (tests と開発用ファイルを除く)
set -e
cd "$(dirname "$0")"
OUT="tenkifill.zip"

REQUIRED_FILES="
manifest.json
background.js
lib.js
page.js
sidepanel.html
sidepanel.css
sidepanel.js
icons/icon16.png
icons/icon32.png
icons/icon48.png
icons/icon128.png
"

MISSING=0
for f in $REQUIRED_FILES; do
  if [ ! -s "$f" ]; then
    echo "エラー: 必要なファイルが見つからないか空です: $f" >&2
    MISSING=1
  fi
done
if [ "$MISSING" -ne 0 ]; then
  echo "zip の作成を中止しました。" >&2
  exit 1
fi

rm -f "$OUT"
# shellcheck disable=SC2086
zip -r "$OUT" $REQUIRED_FILES -x '*.DS_Store*'
echo "作成しました: $OUT"
unzip -l "$OUT"
