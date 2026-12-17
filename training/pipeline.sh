#!/usr/bin/env bash
# データから合否まで、一巡する（Issue #434）。GPU の機械（Colab・RunPod など）で動かします。
#
#   bash training/pipeline.sh                 # 既定: Gemma 4 E2B、LoRA r=64、Q4_K_M、Ollama、採点、合否
#   TAG=e2b-try2 EPOCHS=2 bash training/pipeline.sh
#   BASE_EVAL=runs/base-eval.json bash training/pipeline.sh   # 学習前の採点と比べる
#   CONFIG=training/configs/gemma4-26b-a4b.json bash training/pipeline.sh   # 設定ファイルでモデルを差し替える
#   DRY_RUN=1 CONFIG=training/configs/gemma4-31b.json bash training/pipeline.sh  # 1 と 2 のドライランだけ（GPU 不要）
#   CORPUS=~/spots-finetune.jsonl CONFIG=training/configs/gemma4-26b-a4b-spots.json bash training/pipeline.sh
#                                             # 観光地ごとの説明文の束も入れる（tools/spot_corpus.mjs。束はリポジトリに入れない）
#
# 自分の PC で、道具の導入からモデル選び・使えるようにするまでをまとめて進めるなら ./tabisaki ai start
# （training/local.py。docs/local-ai.md）。そちらも最後はこのスクリプトを呼びます。
#
# 1. 学習データを書き出す        node tools/export_training_data.mjs
# 2. LoRA をかける                python training/train_lora.py（Unsloth があれば Unsloth）
# 3. GGUF Q4_K_M にして Ollama へ  Unsloth なら 2 の中で。PEFT なら training/to_gguf.sh
#                                 （llama.cpp。LLAMA_CPP か .tabisaki/llama.cpp。llama-quantize が無ければ Q8_0）
# 4. 採点                         node tools/model_eval.mjs（Ollama の OpenAI 互換の入口）
# 5. 合否                         node training/eval_gate.mjs（training/baseline.json）
#
# 不合格なら終了コード 1。どの段の結果も runs/<TAG>/ に残ります（run.json・eval.json・gate.md）。
set -euo pipefail
cd "$(dirname "$0")/.."
TAG=${TAG:-$(date +%Y%m%d-%H%M)}
RUN=runs/$TAG
CONFIG=${CONFIG:-}
if [ -n "$CONFIG" ]; then
  # 設定ファイルの export_args を、EXPORT_ARGS が決まっていなければ使う
  CFG_EXPORT=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("export_args",""))' "$CONFIG")
  EXPORT_ARGS=${EXPORT_ARGS:-$CFG_EXPORT}
  CONFIG_ARGS=(--config "$CONFIG")
  # BASE を決めていなければ、設定ファイルの model を使う（train_lora.py が読む）
  BASE_ARGS=()
  [ -n "${BASE:-}" ] && BASE_ARGS=(--base "$BASE")
else
  CONFIG_ARGS=()
  BASE_ARGS=(--base "${BASE:-unsloth/gemma-4-E2B-it}")
fi
NAME=${NAME:-tabisaki-gemma}
EPOCHS=${EPOCHS:-}
EVAL_LIMIT=${EVAL_LIMIT:-0}
OLLAMA=${OLLAMA:-http://127.0.0.1:11434}
mkdir -p "$RUN"

# 説明文の束の場所（CORPUS）が決まっていれば、書き出しに --corpus を足す（設定ファイルの --corpus より先）
if [ -n "${CORPUS:-}" ]; then
  EXPORT_ARGS="$(printf '%s' "${EXPORT_ARGS:-}" | sed -E 's/(^| )--corpus(=[^ ]*)?//g') --corpus=$CORPUS"
fi

echo "== 1. 学習データ"
node tools/export_training_data.mjs ${EXPORT_ARGS:-}

if [ -n "${DRY_RUN:-}" ]; then
  echo "== 2. ドライラン（重みは読みません）"
  python3 training/train_lora.py "${CONFIG_ARGS[@]}" "${BASE_ARGS[@]}" --out "$RUN" --dry-run ${TRAIN_ARGS:-}
  node tools/model_eval.mjs --self-check --out="$RUN/self-check.json" >/dev/null
  echo "採点の仕組みの確かめ（手本の答えを採点）: $RUN/self-check.json"
  exit 0
fi

echo "== 2. LoRA（$RUN）"
EPOCH_ARGS=()
[ -n "${EPOCHS:-}" ] && EPOCH_ARGS=(--epochs "$EPOCHS")
python training/train_lora.py "${CONFIG_ARGS[@]}" "${BASE_ARGS[@]}" --out "$RUN" "${EPOCH_ARGS[@]}" --gguf q4_k_m ${TRAIN_ARGS:-}

echo "== 3. GGUF と Ollama"
# Unsloth は版によって GGUF の置き場所・名前が変わるので、runs/<TAG> の下を探して gguf/ にそろえる
GGUF=$(find "$RUN" -name '*.gguf' 2>/dev/null | grep -i q4_k_m | head -1 || true)
if [ -z "$GGUF" ]; then
  bash training/to_gguf.sh "$RUN" "$NAME"
else
  mkdir -p "$RUN/gguf"
  [ "$(dirname "$GGUF")" = "$RUN/gguf" ] || mv "$GGUF" "$RUN/gguf/$NAME-Q4_K_M.gguf"
  GGUF=$(ls "$RUN"/gguf/*.gguf | grep -i q4_k_m | head -1)
  # Modelfile は旅さきのもの（Gemma なら会話の形と止める印。ほかのモデルはモデル自身の形）
  python3 training/write_modelfile.py --from "./$(basename "$GGUF")" --run "$RUN" --out "$RUN/gguf/Modelfile"
  ( cd "$RUN/gguf" && sha256sum "$(basename "$GGUF")" > SHA256SUMS && ollama create "$NAME" -f Modelfile )
fi

echo "== 4. 採点"
node tools/model_eval.mjs --url="$OLLAMA" --model="$NAME" --limit="$EVAL_LIMIT" --out="$RUN/eval.json"

echo "== 5. 合否"
set +e
node training/eval_gate.mjs --after="$RUN/eval.json" ${BASE_EVAL:+--before="$BASE_EVAL"} | tee "$RUN/gate.md"
code=${PIPESTATUS[0]}
set -e
echo "結果: $RUN"
exit "$code"
