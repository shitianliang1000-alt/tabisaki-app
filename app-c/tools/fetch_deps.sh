#!/bin/sh
# 組み立てに要るものを deps/ と assets/fonts/ に落とす（リポジトリには入れません）。
#   - SDL3 のソース（iPhone・Android の組み立てに使う）
#   - Noto Sans JP（日本語の書体。SIL Open Font License 1.1）
#
#   sh app-c/tools/fetch_deps.sh
set -eu
cd "$(dirname "$0")/.."

SDL_VERSION="${SDL_VERSION:-3.4.22}"
mkdir -p deps assets/fonts

if [ ! -f deps/SDL3/CMakeLists.txt ]; then
  echo "SDL3 $SDL_VERSION を取ってきます"
  curl -fsSL -o deps/SDL3.tar.gz "https://www.libsdl.org/release/SDL3-$SDL_VERSION.tar.gz"
  tar xzf deps/SDL3.tar.gz -C deps
  rm -rf deps/SDL3 && mv "deps/SDL3-$SDL_VERSION" deps/SDL3
  rm deps/SDL3.tar.gz
fi

# Google Fonts の配信から、Noto Sans JP の太さ 400 と 700 の TrueType を取る
fetch_font() {
  out="assets/fonts/$1"
  [ -s "$out" ] && return 0
  echo "書体 $1 を取ってきます"
  url=$(curl -fsSL "https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@$2" -A "curl" \
        | grep -o 'https://fonts.gstatic.com/[^)]*\.ttf' | head -n 1)
  [ -n "$url" ] || { echo "書体の場所が分かりませんでした（$1）" >&2; exit 1; }
  curl -fsSL -o "$out" "$url"
}
fetch_font NotoSansJP-Regular.ttf 400
fetch_font NotoSansJP-Bold.ttf 700

echo "そろいました: deps/SDL3, assets/fonts/"
