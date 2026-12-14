// tabisaki lint / tabisaki fmt（packages/journey/lint.mjs）の試験。#364

import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { lintJourney, formatJourney, LINT_RULES } from "../packages/journey/lint.mjs";
import { findSpot, lineOf, parseJourney } from "../packages/journey/index.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const BIN = path.join(ROOT, "packages/cli/bin/tabisaki-plan.mjs");
const SAMPLES = ["hakone.yaml", "hakone-quick.yaml"].map((f) => path.join(ROOT, "examples/trips", f));
const run = (...args) => spawnSync(process.execPath, [BIN, ...args], { encoding: "utf8", cwd: ROOT, env: { ...process.env, TZ: "UTC" } });
const tmp = mkdtempSync(path.join(tmpdir(), "tabisaki-lint-"));
const write = (name, text) => { const f = path.join(tmp, name); writeFileSync(f, text); return f; };

const TODAY = "2026-12-12";
const codes = (r) => r.problems.map((p) => p.code).sort();
const lint = (text, extra = {}) => lintJourney(text, { today: TODAY, lineOf, ...extra });

// 小さな収録。松本城は月曜休み（closedDays: [1]）にしてあります。
const KB = {
  spotsById: new Map([
    ["a", { id: "a", name: "松本城", lat: 36.2384, lng: 137.969, open: 8.5, close: 17, hours: { closedDays: [1] } }],
    ["b", { id: "b", name: "旧開智学校", lat: 36.242, lng: 137.967, open: 9, close: 17 }],
    ["c", { id: "c", name: "善光寺", lat: 36.6614, lng: 138.1875, open: 6, close: 16 }],
    ["s", { id: "s", name: "松本駅", lat: 36.2309, lng: 137.9644 }],
  ]),
};

const BASE = `version: 1
title: 松本の日帰り
wish: 松本城と旧開智学校
from: 松本駅
`;

test("見本の旅程ファイルは、まちがい無しで決まった形", () => {
  for (const f of SAMPLES) {
    const text = readFileSync(f, "utf8");
    const r = lint(text);
    assert.equal(r.errors, 0, f);
    assert.equal(r.formatted, true, f);
    assert.equal(formatJourney(text).changed, false, f);
  }
});

test("fmt: 並び・字下げ・引用をそろえ、2度かけても変わらない（冪等）", () => {
  const messy = `# 先頭の注釈は残す

transport:   transit
constraints:
    avoid: [ 縄手通り ]
    must_visit:
      - 松本城
start: 08:30
wish: "松本で城を見たい"
version: 1
title: '松本'
zzz_extra: 1
date: 2027-01-09
`;
  const once = formatJourney(messy);
  assert.equal(once.changed, true);
  assert.equal(once.text, `# 先頭の注釈は残す
version: 1
title: 松本
wish: 松本で城を見たい
date: "2027-01-09"
start: "08:30"
transport: transit
constraints:
  must_visit: [松本城]
  avoid: [縄手通り]
zzz_extra: 1
`);
  const twice = formatJourney(once.text);
  assert.equal(twice.changed, false);
  assert.equal(twice.text, once.text);
  assert.equal(once.droppedComments, 0);
});

test("fmt: 値は変えない（読み戻すと同じ中身）", () => {
  const text = `${BASE}days: 2\ndate: "2027-01-09"\nconstraints:\n  must_visit: ["It's", "a: b", "#x", "c, d", "[e]"]\n  budget_yen: 40000\n`;
  const out = formatJourney(text).text;
  assert.deepEqual(parseJourney(out).doc, parseJourney(text).doc);
});

test("fmt: 本文の注釈は数える（複数行の文の中の # は数えない）", () => {
  const r = formatJourney(`version: 1 # 版\ntitle: t\n# まん中\nwish: |\n  #ハッシュタグ\n  です\n`);
  assert.equal(r.droppedComments, 2);
});

test("lint: 形が違うだけなら format の1件（まちがいではない）", () => {
  const r = lint(`title: 松本\nversion: 1\nwish: x\n`);
  assert.deepEqual(codes(r), ["format"]);
  assert.equal(r.errors, 0);
  assert.equal(r.problems[0].level, "format");
});

test("lint: YAML・形のまちがいは error で、行の番号つき", () => {
  let r = lint(`version: 1\ntitle: [a\n`);
  assert.deepEqual(codes(r), ["yaml-syntax"]);
  assert.equal(r.errors, 1);
  r = lint(`${BASE}transport: wlk\n`);
  assert.deepEqual(codes(r), ["schema"]);
  assert.equal(r.problems[0].line, 5);
  assert.match(r.problems[0].message, /もしかして walk/);
});

test("lint: 時刻の前後と短すぎる日帰り", () => {
  assert.deepEqual(codes(lint(`${BASE}start: "18:00"\nback: "09:00"\n`)), ["time-order"]);
  assert.deepEqual(codes(lint(`${BASE}start: "10:00"\nback: "12:00"\n`)), ["short-day"]);
  // 泊まりの旅は、最終日の帰りが朝でも良い
  assert.deepEqual(codes(lint(`${BASE}days: 2\nstart: "18:00"\nback: "09:00"\n`)), []);
});

test("lint: 過ぎた日付と1年より先の日付", () => {
  assert.deepEqual(codes(lint(`${BASE}date: "2026-12-11"\n`)), ["date-past"]);
  assert.deepEqual(codes(lint(`${BASE}date: "2026-12-12"\n`)), []);
  assert.deepEqual(codes(lint(`${BASE}date: "2028-01-01"\n`)), ["date-far"]);
});

test("lint: must_visit の数と重なり", () => {
  const r = lint(`${BASE}constraints:\n  must_visit: [松本城, 旧開智学校, 善光寺, 松本城]\n  max_spots_per_day: 2\n`);
  assert.deepEqual(codes(r), ["duplicate", "too-many-must"]);
  assert.equal(r.errors, 0);
});

test("lint: 収録と照らす（無い名前・休みの日・遠すぎる移動）", () => {
  // 2027-01-11 は月曜（松本城の定休日）
  const text = `${BASE}date: "2027-01-11"\ntransport: walk\nconstraints:\n  must_visit: [松本城, 旧開智学校, 善光寺]\n  avoid: [どこにも無い寺]\n  max_leg_minutes: 60\n`;
  const r = lint(text, { kb: KB, findSpot });
  assert.deepEqual(codes(r), ["closed-day", "far-leg", "unknown-spot"]);
  assert.match(r.problems.find((p) => p.code === "closed-day").message, /松本城.*定休日/);
  assert.match(r.problems.find((p) => p.code === "far-leg").message, /善光寺/);
  // 火曜なら開いている。2日の旅で1日でも開いていれば出さない
  assert.ok(!codes(lint(text.replace("2027-01-11", "2027-01-12"), { kb: KB, findSpot })).includes("closed-day"));
  assert.ok(!codes(lint(text.replace("2027-01-11", "2027-01-10").replace("transport", "days: 2\ntransport"), { kb: KB, findSpot })).includes("closed-day"));
  // kb を渡さなければ照らさない
  assert.deepEqual(codes(lint(text)), []);
});

test("lint: 同じ入力なら同じ結果", () => {
  const text = `${BASE}date: "2027-01-11"\nconstraints:\n  must_visit: [松本城, 松本城]\n`;
  assert.deepEqual(lint(text, { kb: KB, findSpot }), lint(text, { kb: KB, findSpot }));
});

test("決まりの一覧は level が3種類のどれか", () => {
  for (const [code, rule] of Object.entries(LINT_RULES)) assert.ok(["error", "warning", "format"].includes(rule.level), code);
});

test("CLI: lint の終了コード（まちがい 1・注意だけ 0・--strict 1・無いファイル 2）", () => {
  const ok = write("ok.yaml", `${BASE}`);
  const warn = write("warn.yaml", `${BASE}start: "10:00"\nback: "12:00"\n`);
  const bad = write("bad.yaml", `${BASE}whish: x\n`);
  assert.equal(run("lint", "--no-kb", ok).status, 0);
  const w = run("lint", "--no-kb", warn);
  assert.equal(w.status, 0);
  assert.match(w.stdout, /warn\.yaml:6: 注意 \[short-day\]/);
  assert.equal(run("lint", "--no-kb", "--strict", warn).status, 1);
  const b = run("lint", "--no-kb", bad);
  assert.equal(b.status, 1);
  assert.match(b.stdout, /もしかして wish/);
  assert.equal(run("lint", "--no-kb", path.join(tmp, "nope.yaml")).status, 2);
  const j = run("lint", "--no-kb", "--output=json", warn, ok);
  const parsed = JSON.parse(j.stdout);
  assert.equal(parsed.files.length, 2);
  assert.equal(parsed.files[0].problems[0].code, "short-day");
  assert.ok(parsed.rules["far-leg"]);
});

test("CLI: lint は収録と照らす（--no-kb なしの既定）", () => {
  const f = write("kb.yaml", `${BASE}constraints:\n  must_visit: [松本城, ありえない名前の寺xyz]\n`);
  const r = run("lint", f);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /unknown-spot.*ありえない名前の寺xyz/);
  assert.doesNotMatch(r.stdout, /「松本城」が収録にありません/);
});

test("CLI: fmt の --check・--write・注釈の扱い", () => {
  const f = write("messy.yaml", `title: 松本\nversion: 1\nwish: x\n`);
  assert.equal(run("fmt", "--check", f).status, 1);
  assert.equal(run("fmt", "--check", ...SAMPLES).status, 0);
  const shown = run("fmt", f);
  assert.equal(shown.status, 0);
  assert.equal(shown.stdout, "version: 1\ntitle: 松本\nwish: x\n");
  assert.equal(readFileSync(f, "utf8"), "title: 松本\nversion: 1\nwish: x\n", "--write が無ければ書き換えない");
  assert.equal(run("fmt", "--write", f).status, 0);
  assert.equal(readFileSync(f, "utf8"), "version: 1\ntitle: 松本\nwish: x\n");
  assert.equal(run("fmt", "--check", f).status, 0);

  const c = write("comment.yaml", `title: t # 名前\nversion: 1\nwish: x\n`);
  const refused = run("fmt", "--write", c);
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /--drop-comments/);
  assert.equal(run("fmt", "--write", "--drop-comments", c).status, 0);
  assert.equal(readFileSync(c, "utf8"), "version: 1\ntitle: t\nwish: x\n");

  assert.equal(run("fmt", write("broken.yaml", "title: [a\n")).status, 2);
  assert.equal(run("fmt", "--write", "--check", f).status, 2);
  assert.equal(run("fmt", f, c).status, 2, "2つ以上は --write か --check が要る");
});
