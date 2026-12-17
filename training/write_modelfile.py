# -*- coding: utf-8 -*-
"""Ollama の Modelfile を書く（training/pipeline.sh・to_gguf.sh が使う）。

    python3 training/write_modelfile.py --from ./tabisaki-gemma-Q4_K_M.gguf --run runs/<TAG> --out runs/<TAG>/gguf/Modelfile

Gemma のとき: training/Modelfile.in（Gemma 4 の会話の形と止める印）の FROM を埋めます。
Gemma 以外のとき: 会話の形は書きません。Ollama が GGUF・safetensors の中のチャットテンプレートを使います。
Gemma かどうかは runs/<TAG>/run.json の base と merged/config.json の model_type で見ます。
"""
import argparse
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))


def detect_gemma(run_dir):
    hints = []
    for rel, keys in (("run.json", ("base", "model_key")), ("merged/config.json", ("model_type", "architectures"))):
        try:
            with open(os.path.join(run_dir, rel), encoding="utf-8") as fp:
                data = json.load(fp)
        except (OSError, ValueError):
            continue
        hints += [json.dumps(data.get(k)) for k in keys if data.get(k)]
    if not hints:
        return True  # 分からなければ、これまでどおり Gemma
    return any("gemma" in h.lower() for h in hints)


def render(src, gemma):
    if gemma:
        with open(os.path.join(HERE, "Modelfile.in"), encoding="utf-8") as fp:
            return fp.read().replace("@GGUF@", src)
    return ("# 旅さきの自前モデル（Gemma 以外。会話の形はモデル自身のチャットテンプレートを Ollama が使います）\n"
            f"FROM {src}\n\nPARAMETER num_ctx 8192\n")


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--from", dest="src", required=True, help="GGUF のファイルか、safetensors のフォルダ")
    p.add_argument("--run", default="", help="runs/<TAG>（Gemma かどうかを見る）")
    p.add_argument("--out", required=True)
    p.add_argument("--gemma", choices=["auto", "yes", "no"], default="auto")
    a = p.parse_args(argv)
    gemma = {"yes": True, "no": False}.get(a.gemma)
    if gemma is None:
        gemma = detect_gemma(a.run) if a.run else True
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    with open(a.out, "w", encoding="utf-8") as fp:
        fp.write(render(a.src, gemma))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
