#!/usr/bin/env bash
# Собирает загружаемый zip расширения с manifest.json в корне.
set -e
ver=$(node -e "console.log(require('./extension/manifest.json').version)")
mkdir -p dist
rm -f "dist/leadradar_extension_v${ver}.zip"
( cd extension && zip -q -r -X "../dist/leadradar_extension_v${ver}.zip" . -x "*.DS_Store" -x "__MACOSX*" )
echo "✅ dist/leadradar_extension_v${ver}.zip"
