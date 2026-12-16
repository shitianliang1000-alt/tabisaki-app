// CHANGELOG から版の本文を抜き出す（tools/release_notes.mjs、#346）。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { notesFor, VERSION } from "../tools/release_notes.mjs";

const LOG = `# 変更の履歴

## まだ版にしていない変更

- まだのもの

## 0.2.0 — 2026-12-20

- 新しいもの
- もう1つ

## 0.1.0 — 2026-10-25（最初の版）

- 古いもの
`;

test("版の見出しの下から、次の見出しの前までを返す", () => {
  assert.equal(notesFor(LOG, "0.2.0"), "- 新しいもの\n- もう1つ");
  assert.equal(notesFor(LOG, "v0.1.0"), "- 古いもの");
});

test("無い版・形の違うタグは null", () => {
  assert.equal(notesFor(LOG, "0.3.0"), null);
  assert.equal(notesFor(LOG, "v0.2"), null);
  assert.equal(notesFor(LOG, "0.2.0-beta"), null);
  assert.equal(notesFor(LOG, "0.1.00"), null);
  assert.ok(VERSION.test("v1.10.0"));
});

test("いまの CHANGELOG の 0.1.0 が読める", () => {
  const log = readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8");
  assert.ok(notesFor(log, "0.1.0")?.length > 100);
});
