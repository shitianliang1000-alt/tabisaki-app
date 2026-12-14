#!/usr/bin/env node
// 属性タグ（packages/core/src/facets.js、Issue #424）の付きかたを数え、誤りの疑いを拾います。
//
//     node tools/tag_report.mjs           # data/tag-report.json を書き、要約を出す
//     node tools/tag_report.mjs --check   # いまのファイルと同じかだけ確かめる（違えば 1 で終わる）
//
// 通信はしません。kb/ の公開の収録だけを読みます（非商用データは kb-private/ にあり、読みません）。
// 生成日時を入れないので、収録とルールが同じなら同じファイルになります。
// 誤りの傾向の読みかたは docs/tags.md。

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FACETS, FACET_NAMES, spotFacets } from "../packages/core/src/facets.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "data", "tag-report.json");
const SAMPLE = 15;

const manifest = JSON.parse(readFileSync(path.join(ROOT, "kb", "index.json"), "utf8"));
const spots = [];
for (const shard of manifest.shards ?? []) {
  for (const s of JSON.parse(readFileSync(path.join(ROOT, "kb", shard.file), "utf8")).spots ?? []) spots.push(s);
}
spots.sort((a, b) => String(a.id).localeCompare(String(b.id)));

const coverage = Object.fromEntries(FACET_NAMES.map((f) => [f, 0]));
const values = Object.fromEntries(FACET_NAMES.map((f) => [f, Object.fromEntries(Object.keys(FACETS[f].values).map((v) => [v, 0]))]));
const fallbackByCategory = {};
let fallback = 0;
let fallbackNoText = 0;
let noTag = 0;

// 誤りの疑い（ルールが拾う「分類と説明が食いちがう」もの）。
const suspects = {
  // 説明が「かつて…あった」「閉園」など。もう無い場所かもしれない
  maybeClosed: { re: /かつて.{0,40}(?:存在|あった)|閉園|閉館|廃止された|営業を終了|解体された/, hits: [] },
  // 説明が市町村そのものの記事（ウィキペディアの結び付けが広すぎる）
  municipalityText: { re: /^[^。]{0,40}(?:は、|は)[^。]{0,40}(?:にあった|にある)?(?:町|村|市|郡)(?:である|。)/, hits: [] },
  // 分類が動物園・水族館なのに、説明は遊園地
  zooButPark: { test: (s) => ["動物園", "水族館"].includes(s.category) && /遊園地|テーマパーク/.test(s.description ?? ""), hits: [] },
  // 分類が湖なのに、説明はダム
  lakeButDam: { test: (s) => s.category === "湖" && /ダム(?:\s|（|は|。)/.test((s.description ?? "").slice(0, 40)), hits: [] },
  // 分類は「観光名所」だが、説明は会社・体育館・劇場など観光地ではなさそうなもの
  notSpotText: { test: (s) => s.category === "観光名所" && /株式会社|メーカー|体育館|競技場|運営する企業|本社を置く/.test((s.description ?? "").slice(0, 80)), hits: [] },
};

for (const s of spots) {
  const f = spotFacets(s);
  let any = false;
  for (const name of FACET_NAMES) {
    if (f[name].length) coverage[name]++;
    for (const v of f[name]) { values[name][v]++; any = true; }
  }
  if (!any) noTag++;
  if (f.activity.length === 1 && f.activity[0] === "sightseeing") {
    fallback++;
    if (!s.description) fallbackNoText++;
    fallbackByCategory[s.category ?? "（なし）"] = (fallbackByCategory[s.category ?? "（なし）"] ?? 0) + 1;
  }
  for (const k of Object.keys(suspects)) {
    const r = suspects[k];
    const hit = r.re ? r.re.test(s.description ?? "") : r.test(s);
    if (hit) r.hits.push({ id: s.id, name: s.name, category: s.category ?? null, text: String(s.description ?? "").replace(/\s+/g, " ").slice(0, 60) });
  }
}

const sortObj = (o) => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
const report = {
  version: 1,
  spots: spots.length,
  withAnyTag: spots.length - noTag,
  coverage,
  values,
  fallback: { activitySightseeingOnly: fallback, withoutDescription: fallbackNoText, byCategory: sortObj(fallbackByCategory) },
  suspects: Object.fromEntries(Object.entries(suspects).map(([k, r]) => [k, { count: r.hits.length, sample: r.hits.slice(0, SAMPLE) }])),
};
const text = JSON.stringify(report, null, 1) + "\n";

if (process.argv.includes("--check")) {
  if (!existsSync(OUT) || readFileSync(OUT, "utf8") !== text) { console.log("data/tag-report.json の作り直しが要ります（node tools/tag_report.mjs）"); process.exitCode = 1; }
  else console.log("タグの集計は最新です");
} else {
  writeFileSync(OUT, text);
  const pct = (n) => `${((n / spots.length) * 100).toFixed(1)}%`;
  console.log(`スポット ${spots.length}件、タグの付いたもの ${report.withAnyTag}件（${pct(report.withAnyTag)}）`);
  for (const name of FACET_NAMES) console.log(`  ${name.padEnd(10)} ${String(coverage[name]).padStart(6)}件（${pct(coverage[name])}）`);
  console.log(`すること が「見物」だけ（手がかりが弱い）: ${fallback}件（うち説明文なし ${fallbackNoText}件）`);
  for (const [k, r] of Object.entries(report.suspects)) console.log(`誤りの疑い ${k}: ${r.count}件`);
}
