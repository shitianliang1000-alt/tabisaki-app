#!/bin/sh
# 旅さき（C 版）の iPhone 用 Xcode プロジェクトを作って開く。macOS と Xcode 15 以降が要ります。
#
#   TEAM_ID=XXXXXXXXXX sh app-c/ios/build.sh
#     TEAM_ID は Apple Developer の「チーム ID」（Xcode の Signing でも選べます）
#
# 開いた Xcode で、上の機種を自分の iPhone にして ▶︎（Run）。
# 配るときは Product → Archive。
set -eu
HERE="$(cd "$(dirname "$0")/.." && pwd)"
cd "$HERE"
[ "$(uname)" = "Darwin" ] || { echo "iPhone 用は macOS で組み立ててください" >&2; exit 1; }
[ -f deps/SDL3/CMakeLists.txt ] && [ -s assets/fonts/NotoSansJP-Regular.ttf ] || sh tools/fetch_deps.sh

cmake -S . -B out/ios -G Xcode \
  -DCMAKE_SYSTEM_NAME=iOS \
  -DCMAKE_OSX_DEPLOYMENT_TARGET=15.0 \
  -DCMAKE_OSX_ARCHITECTURES=arm64 \
  -DSDL3_SOURCE_DIR="$HERE/deps/SDL3" \
  -DTABISAKI_TEAM_ID="${TEAM_ID:-}"

if [ "${NO_OPEN:-0}" = "1" ]; then
  # 端末を選ばずに、シミュレーター向けに通るかだけ確かめる
  xcodebuild -project out/ios/tabisaki.xcodeproj -scheme tabisaki -configuration Debug \
    -sdk iphonesimulator -arch arm64 CODE_SIGNING_ALLOWED=NO build
else
  open out/ios/tabisaki.xcodeproj
fi
