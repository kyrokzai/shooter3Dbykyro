#!/bin/bash
# Собирает vendor/three/three.min.js: только те части Three.js, что нужны игре. Запускать, если в js/ появился новый THREE.*
# Нужен npm. После сборки обновить кэш: python3 tools/stamp.py
set -e
VERSION=0.187.0
AR="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
cd "$TMP"
npm init -y >/dev/null
npm i --silent "three@$VERSION" esbuild@0.25
names=$( (grep -oh 'THREE\.[A-Z][A-Za-z0-9_]*' "$AR"/js/*.js | sed 's/THREE\.//'
  sed -n '/^import {/,/} from .three/p' "$AR"/vendor/three/addons/*.js | grep -oE '[A-Z][A-Za-z0-9]+') | sort -u | paste -sd,)
echo "export { $names } from 'three';" > entry.js
npx esbuild entry.js --bundle --minify --format=esm --legal-comments=inline --target=es2021 --outfile="$AR/vendor/three/three.min.js"
