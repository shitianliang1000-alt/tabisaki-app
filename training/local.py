# -*- coding: utf-8 -*-
"""自分の PC で、AI の導入 → 学習 → 使う までを一本で進める（./tabisaki ai …）。

    git clone git@github.com:shitianliang1000-alt/tabisaki-app.git && cd tabisaki-app
    ./tabisaki ai start              # 調べる → モデルを選ぶ → 入れる → 学習 → 使えるようにする

一つずつなら:

    ./tabisaki ai doctor             # この PC で何ができるか（GPU・メモリ・ディスク・Ollama・Node）
    ./tabisaki ai models             # 選べるモデルと、この PC で学習できるか
    ./tabisaki ai choose e4b         # 元にするモデルを決める（Hugging Face の名前・手元のフォルダも可）
    ./tabisaki ai setup              # 学習の道具を .tabisaki/venv に入れる（Ollama も確かめる）
    ./tabisaki ai train [--quick]    # 学習 → GGUF → Ollama → 採点 → 合否（training/pipeline.sh）
    ./tabisaki ai use                # CUI の設定を、できたモデルに向ける（tabisaki plan … --local）

標準ライブラリだけで動きます（学習の道具を入れる前にも、GPU が無くても動くように）。
選んだことは .tabisaki/ai/choice.json に、最後の学習は .tabisaki/ai/last-run.json に残します（.gitignore 済み）。
"""
import argparse
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
import config as C  # noqa: E402

STATE = os.environ.get("TABISAKI_AI_STATE") or os.path.join(ROOT, ".tabisaki", "ai")
VENV = os.environ.get("TABISAKI_VENV") or os.path.join(ROOT, ".tabisaki", "venv")
REQ = os.path.join(HERE, "requirements")
CLI = os.path.join(ROOT, "packages", "cli", "bin", "tabisaki-plan.mjs")
DEFAULT_NAME = "tabisaki-gemma"
SIZE_ORDER = ["e2b", "e4b", "26b-a4b", "31b"]  # 小さい順。勧めるのは、入るうちでいちばん大きいもの
MIN_PYTHON = (3, 10)
MIN_NODE = 22
DISK_NEED_GB = {"e2b": 40, "e4b": 60, "26b-a4b": 160, "31b": 200}  # 元の重み・足し込み・GGUF・Ollama の合計の目安


# ---------------------------------------------------------------- 調べる

def run(cmd, timeout=20, env=None):
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, env=env)
        return p.returncode, p.stdout.strip(), p.stderr.strip()
    except (OSError, subprocess.TimeoutExpired) as e:
        return 127, "", str(e)


def ollama_url():
    host = os.environ.get("OLLAMA_HOST", "").strip()
    if not host:
        return "http://127.0.0.1:11434"
    if not host.startswith("http"):
        host = "http://" + host
    if host.count(":") < 2:
        host += ":11434"
    return host.rstrip("/")


def ollama_models(url=None, timeout=2):
    """動いている Ollama のモデル名の一覧。つながらなければ None。"""
    try:
        with urllib.request.urlopen((url or ollama_url()) + "/api/tags", timeout=timeout) as r:
            return [m.get("name", "") for m in json.load(r).get("models", [])]
    except Exception:
        return None


def ram_gb():
    try:
        if sys.platform.startswith("linux"):
            with open("/proc/meminfo") as fp:
                for line in fp:
                    if line.startswith("MemTotal:"):
                        return round(int(line.split()[1]) / 1024 / 1024, 1)
        if sys.platform == "darwin":
            code, out, _ = run(["sysctl", "-n", "hw.memsize"])
            if code == 0:
                return round(int(out) / 1024 ** 3, 1)
        if sys.platform == "win32":
            import ctypes

            class MS(ctypes.Structure):
                _fields_ = [("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong),
                            ("ullTotalPhys", ctypes.c_ulonglong), ("ullAvailPhys", ctypes.c_ulonglong),
                            ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong),
                            ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong),
                            ("ullAvailExtendedVirtual", ctypes.c_ulonglong)]
            s = MS()
            s.dwLength = ctypes.sizeof(MS)
            ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(s))
            return round(s.ullTotalPhys / 1024 ** 3, 1)
    except Exception:
        pass
    return None


def nvidia_gpus():
    if not shutil.which("nvidia-smi"):
        return []
    code, out, _ = run(["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader,nounits"])
    gpus = []
    if code == 0:
        for line in out.splitlines():
            parts = [x.strip() for x in line.split(",")]
            if len(parts) >= 2 and re.match(r"^\d+", parts[1]):
                gpus.append({"name": parts[0], "vram_gb": round(int(parts[1]) / 1024, 1)})
    return gpus


def is_wsl():
    try:
        with open("/proc/version") as fp:
            return "microsoft" in fp.read().lower()
    except OSError:
        return False


def node_major():
    code, out, _ = run(["node", "--version"])
    m = re.match(r"v(\d+)", out) if code == 0 else None
    return int(m.group(1)) if m else None


def venv_python():
    for p in (os.path.join(VENV, "bin", "python"), os.path.join(VENV, "Scripts", "python.exe")):
        if os.path.exists(p):
            return p
    return None


VENV_PROBE = r"""
import json
out = {}
try:
    import torch
    out["torch"] = torch.__version__
    out["cuda"] = bool(torch.cuda.is_available())
    out["mps"] = bool(getattr(torch.backends, "mps", None) and torch.backends.mps.is_available())
except Exception as e:
    out["torch"] = None
for name in ("transformers", "peft", "unsloth"):
    try:
        mod = __import__(name)
        out[name] = getattr(mod, "__version__", "?")
    except Exception:
        out[name] = None
print(json.dumps(out))
"""


def probe_venv():
    py = venv_python()
    if not py:
        return None
    code, out, _ = run([py, "-c", VENV_PROBE], timeout=120)
    try:
        return json.loads(out.splitlines()[-1]) if code == 0 and out else {}
    except (ValueError, IndexError):
        return {}


def detect(check_venv=True):
    """この PC のこと。学習に使える GPU のメモリ（budget_gb）と、学習の道具の種類（backend）も決める。"""
    sysname = platform.system()
    arch = platform.machine().lower()
    ram = ram_gb()
    gpus = nvidia_gpus()
    gpu = {"kind": "none", "name": None, "vram_gb": None}
    if gpus:
        best = max(gpus, key=lambda g: g["vram_gb"])
        gpu = {"kind": "nvidia", "name": best["name"], "vram_gb": best["vram_gb"], "count": len(gpus)}
    elif sysname == "Darwin" and arch in ("arm64", "aarch64"):
        # Apple シリコンはメモリを CPU と GPU で分け合う。学習に回せるのは7割ほど
        gpu = {"kind": "apple", "name": "Apple シリコン（メモリを共有）",
               "vram_gb": round(ram * 0.7, 1) if ram else None}
    free = shutil.disk_usage(ROOT).free / 1024 ** 3
    om = ollama_models()
    hw = {
        "os": sysname, "arch": arch, "wsl": is_wsl(), "ram_gb": ram, "disk_free_gb": round(free, 1),
        "gpu": gpu,
        "python": platform.python_version(), "python_ok": sys.version_info[:2] >= MIN_PYTHON,
        "node": node_major(),
        "ollama": {"cli": bool(shutil.which("ollama")), "url": ollama_url(), "running": om is not None,
                   "models": om or []},
        "venv": {"path": VENV, "exists": bool(venv_python())},
    }
    hw["backend"] = {"nvidia": "unsloth", "apple": "peft-mps"}.get(gpu["kind"], "peft-cpu")
    hw["budget_gb"] = gpu["vram_gb"] or 0
    if check_venv and hw["venv"]["exists"]:
        hw["venv"]["probe"] = probe_venv()
    return hw


# ---------------------------------------------------------------- 選ぶ

def fit(info, hw):
    """このモデルを、この PC で学習できるか。'lora'・'qlora'・None（無理）。"""
    if not info:
        return None
    need = info.get("vram_gb", {})
    budget = hw.get("budget_gb") or 0
    if hw["gpu"]["kind"] == "none":
        return None
    if need.get("lora") and budget >= need["lora"]:
        return "lora"
    # 4bit（QLoRA）は bitsandbytes が要り、NVIDIA の GPU でだけ使えます
    if hw["gpu"]["kind"] == "nvidia" and need.get("qlora") and budget >= need["qlora"]:
        return "qlora"
    return None


def recommend(hw, models=None):
    """勧めるモデル: 16bit の LoRA で入るうちでいちばん大きいもの。どれも入らなければ 4bit で入るうちの最大。"""
    models = models or C.load_models()
    fits = [(key, fit(models["models"].get(key), hw)) for key in SIZE_ORDER]
    lora = [x for x in fits if x[1] == "lora"]
    qlora = [x for x in fits if x[1] == "qlora"]
    return (lora or qlora or [None])[-1]


def short_base(choice):
    """設定（~/.tabisaki/settings.json の ai.base）に書く、元のモデルの短い名前。"""
    info = choice.get("info") or {}
    name = info.get("google") or choice.get("hf") or choice.get("model") or ""
    name = name.split("/")[-1].lower()
    name = re.sub(r"-it$", "", name)
    name = re.sub(r"[^a-z0-9._:/-]", "-", name)[:80]
    return name or "custom"


def load_json(path, default=None):
    try:
        with open(path, encoding="utf-8") as fp:
            return json.load(fp)
    except (OSError, ValueError):
        return default


def save_json(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as fp:
        json.dump(data, fp, ensure_ascii=False, indent=2)
        fp.write("\n")


def choice_path():
    return os.path.join(STATE, "choice.json")


def current_choice():
    return load_json(choice_path())


def make_choice(name, hw, ollama_name=None, load_4bit=None):
    """モデルの名前（呼び名・Hugging Face の名前・手元のフォルダ）を、選んだものとして形にする。"""
    m = C.resolve_model(name)
    info = m["info"]
    f = fit(info, hw) if info else None
    if load_4bit is None:
        load_4bit = f == "qlora"
    is_gemma = bool(m["key"]) or "gemma" in m["hf"].lower()
    return {
        "model": name, "key": m["key"], "hf": m["hf"], "label": info["label"] if info else m["hf"],
        "warning": m["warning"], "fit": f, "load_4bit": bool(load_4bit), "gemma": is_gemma,
        "name": ollama_name or DEFAULT_NAME, "chosen_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "info": info,
    }


def choice_notes(ch, hw):
    """選んだものについての注意（無理そう・Gemma でない、など）。"""
    notes = []
    if ch.get("warning"):
        notes.append(ch["warning"])
    info = ch.get("info")
    if info and not ch.get("fit"):
        need = info.get("vram_gb", {})
        if hw["gpu"]["kind"] == "none":
            notes.append("GPU が見つかりません。CPU だけだと学習に何日もかかります。--quick で道具が通るかだけ試すか、"
                         "Colab・RunPod で回してください（docs/local-ai.md）")
        else:
            notes.append(f"この PC の GPU のメモリ（約{hw['budget_gb']}GB）では足りない見込みです"
                         f"（LoRA {need.get('lora')}GB・QLoRA {need.get('qlora') or '数字なし'}GB）")
    if not info:
        notes.append("一覧（training/models.json）に無いモデルです。そのまま Hugging Face の名前・手元のフォルダとして読みます。"
                     "必要なメモリは分からないので、先に --dry-run で確かめてください")
        if not ch.get("gemma"):
            notes.append("Gemma 以外のモデルです。会話の形はモデル自身のもの（チャットテンプレート）を使い、"
                         "Ollama にもそれを入れます。採点の下限（training/baseline.json）は Gemma で決めた仮の値です")
    if info and ch.get("key") in DISK_NEED_GB and hw["disk_free_gb"] < DISK_NEED_GB[ch["key"]]:
        notes.append(f"ディスクの空きが約{hw['disk_free_gb']}GB です。{ch['key']} の学習には"
                     f" {DISK_NEED_GB[ch['key']]}GB ほど要ります")
    return notes


# ---------------------------------------------------------------- 表示

def say(line=""):
    print(line, flush=True)


def mark(ok):
    return "○" if ok else "×"


def cmd_doctor(a):
    hw = detect()
    g = hw["gpu"]
    say("この PC")
    say(f"  OS        {hw['os']} {hw['arch']}" + ("（WSL）" if hw["wsl"] else ""))
    say(f"  メモリ    {hw['ram_gb'] or '?'}GB   ディスクの空き {hw['disk_free_gb']}GB")
    if g["kind"] == "nvidia":
        say(f"  GPU       {g['name']}（{g['vram_gb']}GB）" + (f" ほか {g['count'] - 1}枚" if g.get("count", 1) > 1 else ""))
    elif g["kind"] == "apple":
        say(f"  GPU       {g['name']}。学習に回せるのは約{g['vram_gb']}GB")
    else:
        say("  GPU       見つかりません（NVIDIA の nvidia-smi も Apple シリコンもなし）")
    say(f"  学習の道具 {dict(unsloth='Unsloth（NVIDIA）', **{'peft-mps': 'PEFT（Apple の GPU）', 'peft-cpu': 'PEFT（CPU。とても遅い）'})[hw['backend']]}")
    say("")
    say("要るもの")
    say(f"  {mark(hw['python_ok'])} Python {hw['python']}（{'.'.join(map(str, MIN_PYTHON))} 以上）")
    say(f"  {mark((hw['node'] or 0) >= MIN_NODE)} Node.js {hw['node'] or 'なし'}（{MIN_NODE} 以上。学習データの書き出しと CLI）")
    o = hw["ollama"]
    say(f"  {mark(o['cli'])} Ollama のコマンド" + ("" if o["cli"] else "（./tabisaki ai setup --install-ollama か https://ollama.com/download）"))
    say(f"  {mark(o['running'])} Ollama のサーバー（{o['url']}）" + (f"・モデル {len(o['models'])}個" if o["running"] else "（ollama serve か、アプリを起動）"))
    v = hw["venv"]
    probe = v.get("probe") or {}
    if v["exists"]:
        dev = "CUDA" if probe.get("cuda") else ("Apple の GPU（MPS）" if probe.get("mps") else "CPU")
        say(f"  {mark(bool(probe.get('torch')))} 学習の道具 {VENV}（torch {probe.get('torch') or 'なし'}・{dev}"
            + (f"・Unsloth {probe['unsloth']}" if probe.get("unsloth") else "") + "）")
    else:
        say(f"  × 学習の道具（まだ。./tabisaki ai setup で {VENV} に入れます）")
    if hw["os"] == "Windows":
        say("")
        say("Windows では WSL2（Ubuntu）の中で動かしてください。NVIDIA の GPU は WSL2 からそのまま使えます（docs/local-ai.md）")
    say("")
    rec = recommend(hw)
    ch = current_choice()
    if ch:
        say(f"選んであるモデル: {ch['label']}（{ch['hf']}）→ Ollama の名前 {ch['name']}")
        for n in choice_notes(make_choice(ch["model"], hw, ch["name"], ch.get("load_4bit")), hw):
            say(f"  注意: {n}")
    if rec:
        say(f"この PC に勧めるモデル: {rec[0]}（{'LoRA' if rec[1] == 'lora' else '4bit の QLoRA'}）。ほかは ./tabisaki ai models")
    else:
        say("この PC で学習できる Gemma 4 はありません。--quick で道具の確かめだけするか、Colab・RunPod で学習し、"
            "できた GGUF をこの PC の Ollama に入れて使えます（docs/local-ai.md）")
    if a.json:
        say(json.dumps(hw, ensure_ascii=False, indent=2))
    return 0


def cmd_models(a):
    hw = detect(check_venv=False)
    models = C.load_models()
    ch = current_choice() or {}
    rec = recommend(hw, models)
    say(f"選べるモデル（この PC: GPU {'約' + str(hw['budget_gb']) + 'GB' if hw['budget_gb'] else 'なし'}）")
    say("")
    say("     呼び名    学習に要る GPU のメモリ   この PC   中身")
    for key in SIZE_ORDER:
        info = models["models"][key]
        f = fit(info, hw)
        need = info["vram_gb"]
        mem = f"LoRA {need['lora']}GB" + (f"・4bit {need['qlora']}GB" if need.get("qlora") else "")
        state = {"lora": "◎ LoRA", "qlora": "○ 4bit"}.get(f, "× 足りない")
        pick = "*" if ch.get("key") == key else ("→" if rec and rec[0] == key else " ")
        say(f"  {pick}  {key:<9} {mem:<24} {state:<9} {info['label']}")
    say("")
    say("  * 選んであるもの  → この PC に勧めるもの")
    say("")
    say("選びかた: ./tabisaki ai choose <呼び名>      例: ./tabisaki ai choose e4b")
    say("Gemma 4 のほかに、Hugging Face のモデルの名前（例: Qwen/Qwen3-4B）や、手元のフォルダも書けます。")
    say("  そのときはメモリの目安が分からないので、./tabisaki ai train --dry-run で先に確かめてください。")
    say("出来上がる Ollama の名前は --name=<名前> で変えられます（既定 tabisaki-gemma）。")
    return 0


def ask(prompt, default=""):
    if not sys.stdin.isatty():
        return default
    try:
        got = input(prompt).strip()
    except EOFError:
        return default
    return got or default


def cmd_choose(a, hw=None):
    hw = hw or detect(check_venv=False)
    name = a.model
    if not name:
        rec = recommend(hw)
        default = (current_choice() or {}).get("model") or (rec[0] if rec else "e2b")
        cmd_models(a)
        say("")
        name = ask(f"どのモデルにしますか [{default}]: ", default)
    if a.name and not re.match(r"^[A-Za-z0-9._:/-]{1,80}$", a.name):
        say("Ollama の名前に使えるのは英数字と . _ : / - だけです（80文字まで）")
        return 2
    prev = current_choice() or {}
    ch = make_choice(name, hw, a.name or prev.get("name"), True if a.load_4bit else None)
    save_json(choice_path(), ch)
    say(f"決めました: {ch['label']}（{ch['hf']}）→ 出来上がりの名前 {ch['name']}"
        + ("・4bit（QLoRA）で学習" if ch["load_4bit"] else ""))
    for n in choice_notes(ch, hw):
        say(f"  注意: {n}")
    say("次は ./tabisaki ai setup（入れてあれば ./tabisaki ai train）")
    return 0


# ---------------------------------------------------------------- 入れる

def requirements_for(hw):
    return os.path.join(REQ, {"unsloth": "cuda.txt", "peft-mps": "mac.txt"}.get(hw["backend"], "cpu.txt"))


def pip_install_cmds(py, hw):
    """学習の道具を入れるコマンドの並び（試験から中身を見られるように、組み立てだけ別にする）。"""
    cmds = [[py, "-m", "pip", "install", "--upgrade", "pip"]]
    if hw["backend"] == "peft-cpu":
        # CPU 版の torch（CUDA 入りより数GB小さい）
        cmds.append([py, "-m", "pip", "install", "torch", "--index-url", "https://download.pytorch.org/whl/cpu"])
    cmds.append([py, "-m", "pip", "install", "-r", requirements_for(hw)])
    return cmds


LLAMA_CPP_REPO = "https://github.com/ggml-org/llama.cpp"


def llama_cpp_dir():
    return os.environ.get("LLAMA_CPP") or os.path.join(ROOT, ".tabisaki", "llama.cpp")


def llama_quantize(path=None):
    path = path or llama_cpp_dir()
    for q in (os.path.join(path, "build", "bin", "llama-quantize"), os.path.join(path, "llama-quantize"),
              shutil.which("llama-quantize") or ""):
        if q and os.access(q, os.X_OK):
            return q
    return None


def llama_cpp_cmds(py, path, build=True):
    """llama.cpp を置いて、GGUF への書き換えの道具を venv に入れるコマンドの並び。"""
    cmds = []
    if not os.path.exists(os.path.join(path, "convert_hf_to_gguf.py")):
        cmds.append(["git", "clone", "--depth", "1", LLAMA_CPP_REPO, path])
    # llama.cpp の requirements は transformers の古い版を決め打ちしているので、要るものだけを入れる
    cmds.append([py, "-m", "pip", "install", os.path.join(path, "gguf-py"), "sentencepiece", "protobuf>=4.21"])
    if build and not llama_quantize(path) and shutil.which("cmake") and (shutil.which("c++") or shutil.which("clang++")):
        cmds.append(["cmake", "-B", os.path.join(path, "build"), "-S", path, "-DLLAMA_CURL=OFF"])
        cmds.append(["cmake", "--build", os.path.join(path, "build"), "-j", "--target", "llama-quantize"])
    return cmds


def llama_cpp_setup(a, py):
    """Unsloth のときは Unsloth が中で GGUF にするが、うまくいかないときの予備にもなるので、どの PC でも置く。"""
    path = llama_cpp_dir()
    if not shutil.which("git"):
        say("  git がありません（GGUF にする道具を取れません）")
        return False
    for c in llama_cpp_cmds(py, path, build=not a.no_build):
        if a.dry_run:
            say("  " + " ".join(c))
            continue
        if subprocess.call(c) != 0:
            say("  うまくいきませんでした: " + " ".join(c[:3]))
            return False
    if a.dry_run:
        return True
    q = llama_quantize(path)
    say(f"  {path}" + ("・llama-quantize あり（Q4_K_M にします）" if q else
                       ("・llama-quantize なし（--no-build のため GGUF は Q8_0）" if a.no_build else
                        "・llama-quantize なし（Q8_0 にします。Q4_K_M にするなら cmake と C++ のコンパイラを入れて、もう一度）")))
    return True


def start_ollama():
    """Ollama のコマンドはあるがサーバーが動いていなければ、裏で動かす。"""
    if ollama_models() is not None or not shutil.which("ollama"):
        return ollama_models() is not None
    os.makedirs(STATE, exist_ok=True)
    log = open(os.path.join(STATE, "ollama-serve.log"), "ab")
    subprocess.Popen(["ollama", "serve"], stdout=log, stderr=log, start_new_session=True)
    for _ in range(30):
        time.sleep(1)
        if ollama_models() is not None:
            return True
    return False


def cmd_setup(a, hw=None):
    hw = hw or detect(check_venv=False)
    ok = True
    say("1/5 Python と Node.js")
    if not hw["python_ok"]:
        say(f"  Python {hw['python']} は古すぎます。{'.'.join(map(str, MIN_PYTHON))} 以上を入れてください")
        return 1
    if (hw["node"] or 0) < MIN_NODE:
        say(f"  Node.js {MIN_NODE} 以上が要ります（https://nodejs.org/ か、nvm install {MIN_NODE}）")
        ok = False
    else:
        say(f"  Python {hw['python']}・Node.js {hw['node']}")

    say(f"2/5 学習の道具（{VENV}）")
    if hw["os"] == "Windows":
        say("  Windows では WSL2（Ubuntu）の中で ./tabisaki ai setup を動かしてください（docs/local-ai.md）")
        return 1
    if not venv_python() and a.dry_run:
        say(f"  {sys.executable} -m venv {VENV}")
    elif not venv_python():
        code = subprocess.call([sys.executable, "-m", "venv", VENV])
        if code != 0 or not venv_python():
            say("  venv を作れませんでした（Ubuntu なら sudo apt install python3-venv）")
            return 1
    py = venv_python() or os.path.join(VENV, "bin", "python")
    req = requirements_for(hw)
    say(f"  {os.path.relpath(req, ROOT)} を入れます（数GB。はじめは10分ほど）")
    for c in pip_install_cmds(py, hw):
        if a.dry_run:
            say("  " + " ".join(c))
            continue
        if subprocess.call(c) != 0:
            say("  入れられませんでした。上の出力を見てください（docs/local-ai.md の「うまくいかないとき」）")
            return 1
    if not a.dry_run:
        probe = probe_venv() or {}
        dev = "CUDA" if probe.get("cuda") else ("Apple の GPU" if probe.get("mps") else "CPU")
        say(f"  torch {probe.get('torch')}（{dev}）・transformers {probe.get('transformers')}・peft {probe.get('peft')}"
            + (f"・Unsloth {probe['unsloth']}" if probe.get("unsloth") else ""))
        if hw["gpu"]["kind"] == "nvidia" and not probe.get("cuda"):
            say("  注意: GPU はあるのに torch から CUDA が見えません。NVIDIA のドライバーを新しくしてください")
            ok = False

    say("3/5 GGUF にする道具（llama.cpp）")
    if not llama_cpp_setup(a, py):
        ok = False

    say("4/5 Ollama（出来上がったモデルを動かす）")
    if not hw["ollama"]["cli"]:
        if a.install_ollama and hw["os"] == "Linux" and not a.dry_run and not shutil.which("zstd"):
            say("  Ollama の入れかたには zstd が要ります。先に sudo apt-get install zstd（Fedora は sudo dnf install zstd）")
            ok = False
        elif a.install_ollama and hw["os"] == "Linux" and not a.dry_run:
            say("  公式の入れかた（https://ollama.com/install.sh）で入れます。sudo のパスワードを聞かれます")
            code = subprocess.call(["sh", "-c", "curl -fsSL https://ollama.com/install.sh | sh"])
            if code != 0:
                say("  入れられませんでした")
                ok = False
        else:
            say("  まだありません。Linux・WSL: ./tabisaki ai setup --install-ollama"
                "（中身は curl -fsSL https://ollama.com/install.sh | sh）。macOS: https://ollama.com/download")
            ok = ok and a.dry_run  # --dry-run は並べるだけなので止めない
    if shutil.which("ollama") and not a.dry_run:
        say("  動いています" if start_ollama() else "  サーバーが起動しません（ollama serve を別の端末で）")

    say("5/5 学習データの書き出しを試す")
    if not a.dry_run and (hw["node"] or 0) >= MIN_NODE:
        code, out, err = run(["node", "--check", os.path.join(ROOT, "tools", "export_training_data.mjs")], timeout=60)
        say("  書き出せます" if code == 0 else f"  書き出しの道具が動きません: {err[-200:]}")
    say("")
    say("入りました。次は ./tabisaki ai train" if ok else "足りないものがあります。上に書いたものを直してから、もう一度 ./tabisaki ai setup")
    return 0 if ok else 1


# ---------------------------------------------------------------- 学習

QUICK = {"max_steps": 30, "limit": 300, "eval_limit": 50}


def config_for(ch, a):
    """学習の設定ファイルの場所。そのまま使える設定ファイルがあればそれを、無ければ .tabisaki/ai/config.json を書く。"""
    key = ch.get("key")
    template = os.path.join(HERE, "configs", f"gemma4-{key}.json") if key else ""
    if a.config:
        return a.config
    plain = not (a.quick or ch.get("load_4bit") or a.noncommercial or a.corpus)
    if key and os.path.exists(template) and plain:
        return os.path.relpath(template, ROOT)
    base = C.load_config(template if key and os.path.exists(template) else os.path.join(HERE, "configs", "gemma4-e2b.json"))
    cfg = {"_": f"./tabisaki ai train が書いたもの（{ch['label']}）。消してもまた作られます",
           "model": ch["hf"] if not key else key,
           "lora": dict(base.get("lora", {})), "train": dict(base.get("train", {})),
           "export_args": base.get("export_args", "")}
    if ch.get("load_4bit"):
        cfg["train"]["load_4bit"] = True
    if a.quick:
        cfg["train"].update(QUICK)
    extra = []
    if a.noncommercial:
        extra.append("--noncommercial --verify=high")
    if a.corpus:
        extra.append("--corpus")  # 場所は CORPUS で渡す（pipeline.sh）
    cfg["export_args"] = " ".join(x for x in [cfg["export_args"], *extra] if x).strip()
    path = os.path.join(STATE, "config.json")
    save_json(path, cfg)
    return os.path.relpath(path, ROOT)


def train_env(ch, a, cfg_path, tag):
    env = dict(os.environ)
    bindir = os.path.dirname(venv_python() or "")
    if bindir:
        env["PATH"] = bindir + os.pathsep + env.get("PATH", "")
        env["VIRTUAL_ENV"] = VENV
    env.update({"CONFIG": cfg_path, "NAME": ch["name"], "TAG": tag, "OLLAMA": ollama_url()})
    if a.dry_run:
        env["DRY_RUN"] = "1"
    if a.corpus:
        env["CORPUS"] = os.path.abspath(os.path.expanduser(a.corpus))
    if a.epochs:
        env["EPOCHS"] = str(a.epochs)
    if a.quick:
        env.setdefault("EVAL_LIMIT", "20")
    return env


def cmd_train(a, hw=None):
    hw = hw or detect(check_venv=False)
    ch = current_choice()
    if a.model or not ch:
        rec = recommend(hw)
        name = a.model or (rec[0] if rec else "e2b")
        ch = make_choice(name, hw, a.name or (ch or {}).get("name"), True if a.load_4bit else None)
        save_json(choice_path(), ch)
        say(f"モデル: {ch['label']}（{'指定' if a.model else 'この PC に勧めるもの'}。変えるときは ./tabisaki ai choose）")
    elif a.name:
        ch["name"] = a.name
        save_json(choice_path(), ch)
    for n in choice_notes(ch, hw):
        say(f"注意: {n}")
    if not ch.get("fit") and ch.get("info") and not (a.dry_run or a.quick or a.force):
        say("この PC では学習できない見込みなので止めました。--dry-run（見積もりだけ）・--quick（数十歩だけ試す）・"
            "--force（それでも回す）のどれかを付けてください")
        return 1
    if not a.dry_run and not venv_python():
        say("学習の道具がまだありません。先に ./tabisaki ai setup")
        return 1
    if not a.dry_run and not start_ollama():
        say("Ollama が動いていません（./tabisaki ai setup で確かめられます）")
        return 1
    cfg = config_for(ch, a)
    tag = a.tag or time.strftime("%Y%m%d-%H%M") + ("-quick" if a.quick else "")
    env = train_env(ch, a, cfg, tag)
    say(f"設定 {cfg}・結果は runs/{tag}/")
    code = subprocess.call(["bash", os.path.join(HERE, "pipeline.sh")], cwd=ROOT, env=env)
    last = {"tag": tag, "run": f"runs/{tag}", "name": ch["name"], "model": ch["model"], "hf": ch["hf"],
            "config": cfg, "dry_run": bool(a.dry_run), "quick": bool(a.quick), "exit": code,
            "finished_at": time.strftime("%Y-%m-%dT%H:%M:%S%z")}
    save_json(os.path.join(STATE, "last-run.json"), last)
    if a.dry_run:
        return code
    if code == 0:
        say(f"合格しました。./tabisaki ai use で、CUI を {ch['name']} に向けます")
    elif code == 1 and os.path.exists(os.path.join(ROOT, "runs", tag, "gate.md")):
        say(f"学習はできましたが、採点が下限に届きませんでした（runs/{tag}/gate.md）。それでも使うなら ./tabisaki ai use")
    else:
        say(f"途中で止まりました（終了コード {code}）。上の出力と runs/{tag}/ を見てください")
    return code


# ---------------------------------------------------------------- 使う

def has_model(models, name):
    want = name if ":" in name else name + ":latest"
    return any(m == name or m == want for m in models or [])


def cmd_use(a, hw=None):
    ch = current_choice() or {}
    last = load_json(os.path.join(STATE, "last-run.json"), {}) or {}
    name = a.name or ch.get("name") or last.get("name") or DEFAULT_NAME
    if not start_ollama():
        say("Ollama が動いていません（ollama serve か、アプリを起動）")
        return 1
    models = ollama_models() or []
    if not has_model(models, name):
        say(f"Ollama に「{name}」がありません。先に ./tabisaki ai train（ほかの PC で作った GGUF なら docs/local-ai.md の「GGUF を持ってくる」）")
        if models:
            say("  いまあるもの: " + ", ".join(models[:12]))
        return 1
    base = short_base(ch) if ch else "custom"
    say(f"1/2 CUI の設定を {name} に向けます（~/.tabisaki/settings.json）")
    code = subprocess.call(["node", CLI, "settings", "ai", "own", f"--model={name}", f"--base={base}"], cwd=ROOT)
    if code != 0:
        return code
    say("2/2 答えるか確かめます")
    code = subprocess.call(["node", CLI, "local", "setup", f"--model={name}", f"--llm-url={ollama_url()}"], cwd=ROOT)
    if code != 0:
        return code
    say("")
    say("使えます:")
    say('  ./tabisaki plan "週末に温泉でのんびり" --local')
    say('  ./tabisaki plan "京都で紅葉と寺めぐり" --hybrid      # 迷ったときだけクラウドに聞く（docs/model-router.md）')
    say("携帯アプリから使うときは、中継の OWN_MODEL_URL にこの PC の Ollama を向けます（docs/own-model.md）")
    return 0


def cmd_start(a):
    hw = detect(check_venv=False)
    say("== 1. この PC を調べる")
    cmd_doctor(argparse.Namespace(json=False))
    say("")
    say("== 2. モデルを選ぶ")
    if a.model or not current_choice():
        code = cmd_choose(argparse.Namespace(model=a.model, name=a.name, load_4bit=a.load_4bit), hw)
        if code:
            return code
    else:
        ch = current_choice()
        say(f"選んであるもの: {ch['label']}（変えるときは ./tabisaki ai choose）")
    say("")
    say("== 3. 入れる")
    code = cmd_setup(argparse.Namespace(dry_run=False, install_ollama=a.install_ollama, no_build=a.no_build), hw)
    if code:
        return code
    hw = detect(check_venv=False)
    say("")
    say("== 4. 学習")
    a.model = None  # 2 で選んだものを使う
    code = cmd_train(a, hw)
    last = load_json(os.path.join(STATE, "last-run.json"), {}) or {}
    # 合格（0）か、採点まで済んで下限に届かなかった（1）ときだけ、使えるようにする
    if a.dry_run or code not in (0, 1) or not os.path.exists(os.path.join(ROOT, last.get("run", "-"), "eval.json")):
        return code
    say("")
    say("== 5. 使えるようにする")
    return cmd_use(a, hw)


# ---------------------------------------------------------------- 入口

def build_parser():
    p = argparse.ArgumentParser(prog="./tabisaki ai", description=__doc__,
                                formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd")

    d = sub.add_parser("doctor", help="この PC で何ができるか")
    d.add_argument("--json", action="store_true", help="調べた中身を JSON でも出す")
    sub.add_parser("models", help="選べるモデルと、この PC で学習できるか")
    c = sub.add_parser("choose", help="元にするモデルを決める")
    c.add_argument("model", nargs="?", help="e2b・e4b・26b-a4b・31b、Hugging Face の名前、手元のフォルダ")
    c.add_argument("--name", help="出来上がりの Ollama の名前（既定 tabisaki-gemma）")
    c.add_argument("--4bit", dest="load_4bit", action="store_true", help="4bit（QLoRA）で学習する")
    s = sub.add_parser("setup", help="学習の道具と Ollama を入れる")
    s.add_argument("--install-ollama", action="store_true", help="Linux・WSL で Ollama が無ければ公式の方法で入れる")
    s.add_argument("--dry-run", action="store_true", help="入れるコマンドを出すだけ")
    s.add_argument("--no-build", action="store_true", help="llama-quantize を組み立てない（GGUF は Q8_0 になる）")

    def train_opts(t):
        t.add_argument("--model", help="この回だけでなく、選んだものも変える")
        t.add_argument("--name", help="出来上がりの Ollama の名前")
        t.add_argument("--4bit", dest="load_4bit", action="store_true")
        t.add_argument("--quick", action="store_true", help="30歩・300行だけ（道具が最後まで通るかを見る。数分〜）")
        t.add_argument("--dry-run", action="store_true", help="重みを読まずに行数・歩数・メモリの目安だけ")
        t.add_argument("--force", action="store_true", help="メモリが足りない見込みでも回す")
        t.add_argument("--noncommercial", action="store_true", help="国土数値情報など非商用のデータも入れる（重みは公開しない）")
        t.add_argument("--corpus", help="観光地の説明文の束（spots-finetune.jsonl）の場所")
        t.add_argument("--epochs", type=float)
        t.add_argument("--tag", help="runs/<TAG>/ の名前")
        t.add_argument("--config", help="training/configs/*.json を自分で決める")

    t = sub.add_parser("train", help="学習 → GGUF → Ollama → 採点 → 合否")
    train_opts(t)
    u = sub.add_parser("use", help="CUI を、できたモデルに向ける")
    u.add_argument("--name", help="Ollama のモデルの名前（既定は選んだもの）")
    st = sub.add_parser("start", help="調べる → 選ぶ → 入れる → 学習 → 使う を続けて")
    train_opts(st)
    st.add_argument("--install-ollama", action="store_true")
    st.add_argument("--no-build", action="store_true")
    return p


def main(argv=None):
    p = build_parser()
    a = p.parse_args(argv)
    if not a.cmd:
        p.print_help()
        return 0
    return {"doctor": cmd_doctor, "models": cmd_models, "choose": cmd_choose, "setup": cmd_setup,
            "train": cmd_train, "use": cmd_use, "start": cmd_start}[a.cmd](a)


if __name__ == "__main__":
    sys.exit(main() or 0)
