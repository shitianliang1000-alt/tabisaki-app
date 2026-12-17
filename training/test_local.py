# -*- coding: utf-8 -*-
"""./tabisaki ai（training/local.py）と Modelfile の書き出しの試験。GPU も torch も Ollama も要りません。"""
import argparse
import os
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import local as L  # noqa: E402
import write_modelfile as W  # noqa: E402


def hw(kind="nvidia", vram=24, disk=500, os_name="Linux"):
    return {"os": os_name, "arch": "x86_64", "wsl": False, "ram_gb": 32, "disk_free_gb": disk,
            "gpu": {"kind": kind, "name": "test", "vram_gb": vram if kind != "none" else None},
            "budget_gb": vram if kind != "none" else 0,
            "backend": {"nvidia": "unsloth", "apple": "peft-mps"}.get(kind, "peft-cpu"),
            "python": "3.12", "python_ok": True, "node": 22,
            "ollama": {"cli": True, "url": "http://127.0.0.1:11434", "running": True, "models": []},
            "venv": {"path": "/x", "exists": False}}


def train_args(**kw):
    base = dict(model=None, name=None, load_4bit=False, quick=False, dry_run=False, force=False,
                noncommercial=False, corpus=None, epochs=None, tag=None, config=None)
    base.update(kw)
    return argparse.Namespace(**base)


class Recommend(unittest.TestCase):
    def test_picks_largest_lora_first(self):
        self.assertEqual(L.recommend(hw("nvidia", 24)), ("e4b", "lora"))      # 31B の 4bit（22GB）より E4B の LoRA
        self.assertEqual(L.recommend(hw("nvidia", 48)), ("26b-a4b", "lora"))
        self.assertEqual(L.recommend(hw("nvidia", 80)), ("31b", "lora"))
        self.assertEqual(L.recommend(hw("nvidia", 12)), ("e2b", "lora"))

    def test_falls_back_to_4bit_only_on_nvidia(self):
        self.assertEqual(L.recommend(hw("nvidia", 8)), ("e2b", "qlora"))
        self.assertIsNone(L.recommend(hw("apple", 8)))   # Mac は bitsandbytes が無いので 4bit にしない
        self.assertEqual(L.recommend(hw("apple", 22.4)), ("e4b", "lora"))

    def test_no_gpu(self):
        self.assertIsNone(L.recommend(hw("none")))


class Choose(unittest.TestCase):
    def test_near_miss_is_read_as_26b(self):
        ch = L.make_choice("27b", hw("nvidia", 48))
        self.assertEqual(ch["key"], "26b-a4b")
        self.assertTrue(ch["warning"])
        self.assertEqual(ch["fit"], "lora")
        self.assertEqual(ch["name"], L.DEFAULT_NAME)
        self.assertTrue(ch["gemma"])

    def test_any_hugging_face_model(self):
        ch = L.make_choice("Qwen/Qwen3-4B", hw(), "my-model")
        self.assertIsNone(ch["key"])
        self.assertEqual(ch["hf"], "Qwen/Qwen3-4B")
        self.assertFalse(ch["gemma"])
        self.assertEqual(ch["name"], "my-model")
        notes = " ".join(L.choice_notes(ch, hw()))
        self.assertIn("一覧", notes)
        self.assertIn("Gemma 以外", notes)

    def test_4bit_when_only_qlora_fits(self):
        self.assertTrue(L.make_choice("31b", hw("nvidia", 24))["load_4bit"])
        self.assertFalse(L.make_choice("e2b", hw("nvidia", 24))["load_4bit"])

    def test_notes_for_too_small_pc(self):
        notes = " ".join(L.choice_notes(L.make_choice("26b-a4b", hw("nvidia", 12, disk=50)), hw("nvidia", 12, disk=50)))
        self.assertIn("足りない", notes)
        self.assertIn("ディスク", notes)

    def test_short_base_fits_settings(self):
        self.assertEqual(L.short_base(L.make_choice("26b-a4b", hw())), "gemma-4-26b-a4b")
        self.assertEqual(L.short_base(L.make_choice("Qwen/Qwen3-4B", hw())), "qwen3-4b")


class Setup(unittest.TestCase):
    def test_requirements_per_machine(self):
        self.assertTrue(L.requirements_for(hw("nvidia")).endswith("cuda.txt"))
        self.assertTrue(L.requirements_for(hw("apple")).endswith("mac.txt"))
        self.assertTrue(L.requirements_for(hw("none")).endswith("cpu.txt"))
        for name in ("cuda.txt", "mac.txt", "cpu.txt"):
            self.assertTrue(os.path.exists(os.path.join(HERE, "requirements", name)), name)

    def test_cpu_gets_cpu_torch(self):
        cmds = L.pip_install_cmds("py", hw("none"))
        self.assertTrue(any("https://download.pytorch.org/whl/cpu" in c for c in cmds))
        self.assertFalse(any("https://download.pytorch.org/whl/cpu" in c for c in L.pip_install_cmds("py", hw("nvidia"))))

    def test_llama_cpp_is_cloned_when_missing(self):
        with tempfile.TemporaryDirectory() as d:
            cmds = L.llama_cpp_cmds("py", os.path.join(d, "llama.cpp"), build=False)
            self.assertEqual(cmds[0][:2], ["git", "clone"])
            self.assertIn("sentencepiece", cmds[-1])
            self.assertFalse(any(c[0] == "cmake" for c in cmds))


class Train(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.old = L.STATE
        L.STATE = self.tmp.name

    def tearDown(self):
        L.STATE = self.old
        self.tmp.cleanup()

    def test_plain_choice_uses_ready_config(self):
        cfg = L.config_for(L.make_choice("e4b", hw()), train_args())
        self.assertEqual(cfg, os.path.join("training", "configs", "gemma4-e4b.json"))

    def test_quick_and_4bit_write_own_config(self):
        ch = L.make_choice("31b", hw("nvidia", 24))
        path = L.config_for(ch, train_args(quick=True, noncommercial=True))
        cfg = L.load_json(os.path.join(L.ROOT, path) if not os.path.isabs(path) else path)
        self.assertEqual(cfg["model"], "31b")
        self.assertTrue(cfg["train"]["load_4bit"])
        self.assertEqual(cfg["train"]["max_steps"], L.QUICK["max_steps"])
        self.assertIn("--noncommercial", cfg["export_args"])
        L.C.load_config(os.path.join(L.ROOT, path) if not os.path.isabs(path) else path)  # train_lora.py が読める形

    def test_other_model_writes_hf_name(self):
        path = L.config_for(L.make_choice("Qwen/Qwen3-4B", hw()), train_args())
        cfg = L.load_json(os.path.join(L.ROOT, path) if not os.path.isabs(path) else path)
        self.assertEqual(cfg["model"], "Qwen/Qwen3-4B")

    def test_env_for_pipeline(self):
        ch = L.make_choice("e2b", hw(), "mine")
        env = L.train_env(ch, train_args(dry_run=True, corpus="~/x.jsonl", quick=True), "c.json", "t1")
        self.assertEqual((env["CONFIG"], env["NAME"], env["TAG"], env["DRY_RUN"]), ("c.json", "mine", "t1", "1"))
        self.assertTrue(env["CORPUS"].endswith("x.jsonl") and os.path.isabs(env["CORPUS"]))
        self.assertEqual(env["EVAL_LIMIT"], "20")


class Ollama(unittest.TestCase):
    def test_has_model(self):
        self.assertTrue(L.has_model(["tabisaki-gemma:latest"], "tabisaki-gemma"))
        self.assertTrue(L.has_model(["x:q4"], "x:q4"))
        self.assertFalse(L.has_model(["tabisaki-gemma-2:latest"], "tabisaki-gemma"))

    def test_ollama_host(self):
        old = os.environ.get("OLLAMA_HOST")
        try:
            os.environ["OLLAMA_HOST"] = "0.0.0.0"
            self.assertEqual(L.ollama_url(), "http://0.0.0.0:11434")
            os.environ["OLLAMA_HOST"] = "http://box:9999"
            self.assertEqual(L.ollama_url(), "http://box:9999")
        finally:
            if old is None:
                os.environ.pop("OLLAMA_HOST", None)
            else:
                os.environ["OLLAMA_HOST"] = old


class Parser(unittest.TestCase):
    def test_commands(self):
        p = L.build_parser()
        a = p.parse_args(["start", "--model", "e4b", "--quick", "--install-ollama", "--no-build"])
        self.assertEqual((a.cmd, a.model, a.quick, a.install_ollama, a.no_build), ("start", "e4b", True, True, True))
        a = p.parse_args(["choose", "Qwen/Qwen3-4B", "--name", "q", "--4bit"])
        self.assertEqual((a.model, a.name, a.load_4bit), ("Qwen/Qwen3-4B", "q", True))


class Modelfile(unittest.TestCase):
    def test_gemma_gets_template(self):
        text = W.render("./m.gguf", True)
        self.assertIn("FROM ./m.gguf", text)
        self.assertIn("<|turn>model", text)

    def test_other_model_uses_own_template(self):
        text = W.render("./m.gguf", False)
        self.assertIn("FROM ./m.gguf", text)
        self.assertNotIn("TEMPLATE", text)

    def test_detect_from_run(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertTrue(W.detect_gemma(d))  # 分からなければ Gemma
            os.makedirs(os.path.join(d, "merged"))
            with open(os.path.join(d, "merged", "config.json"), "w") as fp:
                fp.write('{"model_type": "qwen3", "architectures": ["Qwen3ForCausalLM"]}')
            self.assertFalse(W.detect_gemma(d))
            with open(os.path.join(d, "run.json"), "w") as fp:
                fp.write('{"base": "unsloth/gemma-4-E2B-it"}')
            self.assertTrue(W.detect_gemma(d))


if __name__ == "__main__":
    unittest.main()
