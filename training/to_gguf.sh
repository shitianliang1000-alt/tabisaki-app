#!/usr/bin/env bash
# 足し込んだモデル（train_lora.py の merged/）を GGUF の Q4_K_M にして、Ollama に入れる（Issue #434）。
#
#   bash training/to_gguf.sh runs/e2b-r64 [tabisaki-gemma]
#   LLAMA_CPP=~/llama.cpp bash training/to_gguf.sh runs/e2b-r64 [tabisaki-gemma]
#
# 要るもの: llama.cpp の convert_hf_to_gguf.py（と、あれば組み立てた llama-quantize）。
#   LLAMA_CPP を決めていなければ .tabisaki/llama.cpp（./tabisaki ai setup が置く）を使います。
#   手で用意するなら:
#     git clone --depth 1 https://github.com/ggml-org/llama.cpp
#     cmake -B llama.cpp/build -S llama.cpp && cmake --build llama.cpp/build -j --target llama-quantize
#     pip install ./llama.cpp/gguf-py sentencepiece protobuf
#   llama-quantize が見つからない（組み立てていない）ときは、Python だけで作れる Q8_0 にします
#   （Q4_K_M の倍ほどの大きさ。答えの質はほぼ同じ）。macOS なら brew install llama.cpp でも入ります。
#
# Ollama があれば、そのまま `ollama create` まで。無ければ GGUF と Modelfile を作って止まります。
# Ollama の `ollama create --quantize` は safetensors からの読み込み（MLX の仕組み）でしか使えず、
# Linux では動かないことがあるので使いません（2026-12、Ollama 0.40 で確かめた）。
#
# Unsloth で学習したなら、train_lora.py --gguf q4_k_m が同じことを中でやります（このスクリプトは要りません）。
set -euo pipefail
RUN=${1:?"使いかた: bash training/to_gguf.sh <runs/…> [モデル名]"}
NAME=${2:-tabisaki-gemma}
QUANT=${QUANT:-Q4_K_M}
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(dirname "$HERE")
LLAMA_CPP=${LLAMA_CPP:-$ROOT/.tabisaki/llama.cpp}
MERGED="$RUN/merged"
OUT="$RUN/gguf"
[ -f "$MERGED/config.json" ] || { echo "$MERGED がありません（train_lora.py を --no-merge なしで）" >&2; exit 1; }
[ -f "$LLAMA_CPP/convert_hf_to_gguf.py" ] || {
  echo "llama.cpp が見つかりません（$LLAMA_CPP）。./tabisaki ai setup か、LLAMA_CPP=<llama.cpp の場所> を" >&2; exit 1; }
QUANTIZE=""
for q in "$LLAMA_CPP/build/bin/llama-quantize" "$LLAMA_CPP/llama-quantize" "$(command -v llama-quantize || true)"; do
  [ -n "$q" ] && [ -x "$q" ] && QUANTIZE=$q && break
done
mkdir -p "$OUT"

if [ -n "$QUANTIZE" ]; then
  F16="$OUT/$NAME-F16.gguf"
  GGUF="$OUT/$NAME-$QUANT.gguf"
  echo "1/3 GGUF（F16）に: $F16"
  python3 "$LLAMA_CPP/convert_hf_to_gguf.py" "$MERGED" --outtype f16 --outfile "$F16"
  echo "2/3 $QUANT に: $GGUF"
  "$QUANTIZE" "$F16" "$GGUF" "$QUANT"
  rm -f "$F16"
else
  GGUF="$OUT/$NAME-Q8_0.gguf"
  echo "1/3 llama-quantize が無いので、Python だけで Q8_0 に: $GGUF"
  python3 "$LLAMA_CPP/convert_hf_to_gguf.py" "$MERGED" --outtype q8_0 --outfile "$GGUF"
  echo "2/3 （$QUANT にするなら llama-quantize を組み立てて、もう一度）"
fi
python3 "$HERE/write_modelfile.py" --from "./$(basename "$GGUF")" --run "$RUN" --out "$OUT/Modelfile"
( cd "$OUT" && sha256sum "$(basename "$GGUF")" > SHA256SUMS 2>/dev/null || shasum -a 256 "$(basename "$GGUF")" > SHA256SUMS )
ls -lh "$GGUF"

if command -v ollama >/dev/null 2>&1; then
  echo "3/3 Ollama に入れる: $NAME"
  ( cd "$OUT" && ollama create "$NAME" -f Modelfile )
else
  echo "3/3 Ollama が無いので、ここまで（cd $OUT && ollama create $NAME -f Modelfile）"
fi
