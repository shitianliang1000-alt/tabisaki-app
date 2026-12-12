# -*- coding: utf-8 -*-
"""学習の設定ファイル（training/configs/*.json）と、Gemma 4 の大きさの一覧（training/models.json）を読む部品。

torch も transformers も使いません（GPU の無い機械・CI でも試せるように）。

    from config import load_config, resolve_model
    cfg = load_config("training/configs/gemma4-26b-a4b.json")
    info = resolve_model("27b")   # → 26B-A4B（Gemma 4 に 27B は無いので、近いものに読み替えて warning を付ける）

設定ファイルの形
    {
      "model": "e2b" | "26b-a4b" | "unsloth/gemma-4-E4B-it" | 手元のフォルダ,
      "backend": "auto" | "unsloth" | "peft",          （省略可）
      "lora":  {"r": 64, "alpha": 64, "dropout": 0.0},
      "train": {"lr": 2e-4, "batch": 1, "grad_accum": 8, "epochs": 1, "max_len": 2048, "load_4bit": false, ...},
      "export_args": ""                                 （training/pipeline.sh が書き出しに渡す）
    }
"""
import json
import math
import os

HERE = os.path.dirname(os.path.abspath(__file__))
MODELS_JSON = os.path.join(HERE, "models.json")

# 設定ファイルの train / lora の名前 → train_lora.py の引数の名前
TRAIN_KEYS = {"lr": "lr", "batch": "batch", "grad_accum": "grad_accum", "epochs": "epochs", "max_steps": "max_steps",
              "max_len": "max_len", "load_4bit": "load_4bit", "seed": "seed", "limit": "limit", "eval_limit": "eval_limit"}
LORA_KEYS = {"r": "r", "alpha": "alpha", "dropout": "dropout"}


def load_models(path=MODELS_JSON):
    with open(path, encoding="utf-8") as fp:
        return json.load(fp)


def resolve_model(name, models=None):
    """モデルの呼び名を、一覧の1件に読み替えます。

    返すもの: {"key", "hf", "info", "warning"}。一覧に無い名前（Hugging Face の名前・手元のフォルダ）は
    そのまま hf に入れ、key と info は None。
    """
    models = models or load_models()
    raw = str(name or "").strip()
    low = raw.lower()
    table = models["models"]
    warning = models.get("near_miss", {}).get(low)
    if low in table:
        return {"key": low, "hf": table[low]["hf"], "info": table[low], "warning": warning}
    for key, info in table.items():
        names = [a.lower() for a in info.get("aliases", [])] + [info["hf"].lower(), info.get("google", "").lower()]
        if low in names:
            return {"key": key, "hf": info["hf"], "info": info, "warning": warning}
    return {"key": None, "hf": raw, "info": None, "warning": None}


def load_config(path):
    with open(path, encoding="utf-8") as fp:
        cfg = json.load(fp)
    if not isinstance(cfg, dict) or "model" not in cfg:
        raise ValueError(f"{path}: 設定ファイルには \"model\" が要ります")
    for sec in ("lora", "train"):
        if sec in cfg and not isinstance(cfg[sec], dict):
            raise ValueError(f"{path}: \"{sec}\" は {{...}} の形で書きます")
    unknown = set(cfg.get("train", {})) - set(TRAIN_KEYS)
    unknown |= set(cfg.get("lora", {})) - set(LORA_KEYS)
    if unknown:
        raise ValueError(f"{path}: 知らない設定 {sorted(unknown)}（書き間違い？）")
    return cfg


def config_defaults(cfg):
    """設定ファイルを、train_lora.py の argparse の既定値（set_defaults に渡す dict）にします。"""
    out = {"base": cfg["model"]}
    if cfg.get("backend"):
        out["backend"] = cfg["backend"]
    for k, v in cfg.get("lora", {}).items():
        out[LORA_KEYS[k]] = v
    for k, v in cfg.get("train", {}).items():
        out[TRAIN_KEYS[k]] = v
    return out


def plan(rows_total, rows_used_tokens, a, info=None):
    """ドライランの見積もり（歩数・トークン数・GPU のメモリ）。"""
    eff = max(1, a.batch * a.grad_accum)
    steps_per_epoch = math.ceil(rows_total / eff) if rows_total else 0
    steps = a.max_steps if a.max_steps and a.max_steps > 0 else math.ceil(steps_per_epoch * a.epochs)
    vram = None
    gpu = None
    if info:
        vram = info.get("vram_gb", {}).get("qlora" if a.load_4bit else "lora")
        gpu = info.get("gpu")
    return {"rows": rows_total, "effective_batch": eff, "steps_per_epoch": steps_per_epoch, "steps": steps,
            "tokens_per_epoch_est": rows_used_tokens, "vram_gb_est": vram, "gpu": gpu}
