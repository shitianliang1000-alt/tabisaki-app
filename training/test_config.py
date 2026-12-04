# -*- coding: utf-8 -*-
"""設定ファイル・モデルの呼び名・ドライランの試験（torch も transformers も要りません）。"""
import glob
import json
import os
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import config as C  # noqa: E402
import train_lora as T  # noqa: E402


class ResolveModel(unittest.TestCase):
    def test_known_names(self):
        self.assertEqual(C.resolve_model("e2b")["hf"], "unsloth/gemma-4-E2B-it")
        self.assertEqual(C.resolve_model("gemma4:e4b")["key"], "e4b")
        self.assertEqual(C.resolve_model("google/gemma-4-31B-it")["key"], "31b")
        self.assertEqual(C.resolve_model("unsloth/gemma-4-26B-A4B-it")["info"]["arch"], "moe")

    def test_names_that_do_not_exist_in_gemma4(self):
        for name in ("27b", "Gemma-4-27B", "E26B"):
            m = C.resolve_model(name)
            self.assertEqual(m["key"], "26b-a4b", name)
            self.assertTrue(m["warning"], name)
        self.assertIsNone(C.resolve_model("e2b")["warning"])

    def test_other_names_pass_through(self):
        m = C.resolve_model("tiny-random/gemma-4-e")
        self.assertEqual(m["hf"], "tiny-random/gemma-4-e")
        self.assertIsNone(m["key"])


class Configs(unittest.TestCase):
    def test_every_config_loads_and_resolves(self):
        files = sorted(glob.glob(os.path.join(HERE, "configs", "*.json")))
        self.assertGreaterEqual(len(files), 4)
        for f in files:
            cfg = C.load_config(f)
            a = T.parse(["--config", f])
            self.assertEqual(a.r, cfg["lora"]["r"], f)
            self.assertEqual(a.lr, cfg["train"]["lr"], f)
            if not cfg["model"].startswith("tiny-random"):
                self.assertIsNotNone(a.model_key, f)

    def test_cli_wins_over_config(self):
        f = os.path.join(HERE, "configs", "gemma4-26b-a4b.json")
        a = T.parse(["--config", f, "--r", "8", "--base", "e4b"])
        self.assertEqual(a.r, 8)
        self.assertEqual(a.base, "unsloth/gemma-4-E4B-it")

    def test_typo_in_config_is_an_error(self):
        with tempfile.TemporaryDirectory() as d:
            p = os.path.join(d, "bad.json")
            with open(p, "w", encoding="utf-8") as fp:
                json.dump({"model": "e2b", "train": {"learning_rate": 1e-4}}, fp)
            with self.assertRaises(ValueError):
                C.load_config(p)


class DryRun(unittest.TestCase):
    def test_dry_run_reads_data_and_writes_report_without_torch(self):
        with tempfile.TemporaryDirectory() as d:
            data = os.path.join(d, "data")
            os.makedirs(data)
            row = {"messages": [{"role": "user", "content": "清水寺の特徴は？"},
                                {"role": "assistant", "content": "清水寺は京都府の寺院です。"}],
                   "meta": {"task": "spot_profile"}}
            for name, n in (("train.jsonl", 20), ("eval.jsonl", 3)):
                with open(os.path.join(data, name), "w", encoding="utf-8") as fp:
                    fp.write("\n".join(json.dumps(row, ensure_ascii=False) for _ in range(n)) + "\n")
            out = os.path.join(d, "run")
            rep = T.main(["--config", os.path.join(HERE, "configs", "gemma4-26b-a4b.json"), "--base", "27b",
                          "--data", data, "--out", out, "--dry-run"])
            self.assertTrue(os.path.exists(os.path.join(out, "dry_run.json")))
            self.assertEqual(rep["model_key"], "26b-a4b")
            self.assertTrue(rep["model_warning"])
            self.assertEqual(rep["data"]["train_rows"], 20)
            self.assertEqual(rep["plan"]["effective_batch"], 16)
            self.assertEqual(rep["plan"]["steps"], 2)
            self.assertEqual(rep["plan"]["vram_gb_est"], 40)
            self.assertEqual(rep["data"]["tasks"], {"spot_profile": 20})
            self.assertNotIn("torch", sys.modules)

    def test_dry_run_reports_missing_data(self):
        with tempfile.TemporaryDirectory() as d:
            rep = T.main(["--data", os.path.join(d, "none"), "--out", os.path.join(d, "o"), "--dry-run"])
            self.assertTrue(any("train.jsonl" in p for p in rep["problems"]))


if __name__ == "__main__":
    unittest.main()
