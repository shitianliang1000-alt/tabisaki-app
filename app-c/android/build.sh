#!/bin/sh
# 旅さき（C 版）の Android の apk を作る。Gradle は使いません。
#
# 要るもの: Android SDK（platform 35・build-tools）、NDK（r26 以降）、JDK 17 以降
#   ANDROID_HOME=~/Android/Sdk sh app-c/android/build.sh
#   → app-c/out/tabisaki-c-<日付>.apk（試験用の鍵で署名）
#
# 変えられるもの: ABIS="arm64-v8a armeabi-v7a x86_64"、ANDROID_NDK_HOME
set -eu
HERE="$(cd "$(dirname "$0")/.." && pwd)"
cd "$HERE"

SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
[ -n "$SDK" ] && [ -d "$SDK" ] || { echo "ANDROID_HOME に Android SDK の場所を入れてください" >&2; exit 1; }
NDK="${ANDROID_NDK_HOME:-}"
if [ -z "$NDK" ]; then NDK=$(ls -d "$SDK"/ndk/* 2>/dev/null | sort -V | tail -n 1 || true); fi
[ -n "$NDK" ] && [ -f "$NDK/build/cmake/android.toolchain.cmake" ] || { echo "NDK が見つかりません（ANDROID_NDK_HOME）" >&2; exit 1; }
BT=$(ls -d "$SDK"/build-tools/* | sort -V | tail -n 1)
JAR="$SDK/platforms/android-35/android.jar"
[ -f "$JAR" ] || { echo "platforms;android-35 を sdkmanager で入れてください" >&2; exit 1; }
ABIS="${ABIS:-arm64-v8a armeabi-v7a x86_64}"

[ -f deps/SDL3/CMakeLists.txt ] && [ -s assets/fonts/NotoSansJP-Regular.ttf ] || sh tools/fetch_deps.sh

OUT="$HERE/out/android"
STAGE="$OUT/stage"
rm -rf "$STAGE" && mkdir -p "$STAGE/lib" "$STAGE/assets/fonts" "$OUT/classes"

# 1. C を各 CPU 向けに（libmain.so）
for abi in $ABIS; do
  echo "== C を組み立て: $abi"
  cmake -S . -B "$OUT/build-$abi" -G Ninja \
    -DCMAKE_TOOLCHAIN_FILE="$NDK/build/cmake/android.toolchain.cmake" \
    -DANDROID_ABI="$abi" -DANDROID_PLATFORM=android-24 -DANDROID_STL=c++_static \
    -DCMAKE_BUILD_TYPE=Release -DSDL3_SOURCE_DIR="$HERE/deps/SDL3" >/dev/null
  cmake --build "$OUT/build-$abi" --target main
  mkdir -p "$STAGE/lib/$abi"
  "$NDK"/toolchains/llvm/prebuilt/*/bin/llvm-strip -o "$STAGE/lib/$abi/libmain.so" "$OUT/build-$abi/libmain.so"
done

# 2. SDL3 の入口（Java）と、それを指すだけの TabisakiActivity
echo "== Java の入口"
rm -rf "$OUT/classes" && mkdir -p "$OUT/classes"
javac -nowarn -source 11 -target 11 -encoding UTF-8 -classpath "$JAR" -d "$OUT/classes" \
  deps/SDL3/android-project/app/src/main/java/org/libsdl/app/*.java \
  android/java/jp/tabisaki/app/c/*.java 2>&1 | grep -v "^warning\|^注意\|^Note" || true
find "$OUT/classes" -name '*.class' > "$OUT/classes.txt"
"$BT/d8" --release --min-api 24 --lib "$JAR" --output "$STAGE" @"$OUT/classes.txt"

# 3. 書体・アイコン・画面の設定をまとめる
cp assets/fonts/NotoSansJP-Regular.ttf assets/fonts/NotoSansJP-Bold.ttf assets/fonts/OFL.txt "$STAGE/assets/fonts/"
"$BT/aapt2" compile --dir android/res -o "$OUT/res.zip"
"$BT/aapt2" link -o "$OUT/unsigned.apk" -I "$JAR" --manifest android/AndroidManifest.xml \
  --min-sdk-version 24 --target-sdk-version 35 -A "$STAGE/assets" "$OUT/res.zip"
(cd "$STAGE" && zip -q -r "$OUT/unsigned.apk" classes.dex lib)

# 4. 並べて署名（試験用の鍵。ストアに出すときは自分の鍵で）
KS="${KEYSTORE:-$HOME/.android/debug.keystore}"
if [ ! -f "$KS" ]; then
  mkdir -p "$(dirname "$KS")"
  keytool -genkeypair -keystore "$KS" -storepass android -keypass android -alias androiddebugkey \
    -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Android Debug,O=Android,C=US" >/dev/null
fi
"$BT/zipalign" -P 16 -f 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"
mkdir -p "$HERE/out"
APK="$HERE/out/tabisaki-c-$(date +%Y%m%d)-debug.apk"
"$BT/apksigner" sign --ks "$KS" --ks-pass pass:android --key-pass pass:android --out "$APK" "$OUT/aligned.apk"
echo "できました: $APK"
