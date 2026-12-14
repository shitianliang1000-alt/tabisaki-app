// Phase 1 データ基盤ツール群のテスト（Issue #421 / #425 / #426 / #428）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stampSpots, countMissing, dateToMs } from "../tools/stamp_fetched_at.mjs";
import { buildSummaries, BLOCKS } from "../tools/build_summaries.mjs";
import { buildAttribution, validateAttribution } from "../tools/build_attribution.mjs";
import { analyzeAreaQuality, mismatchOf, qualityRates, regressions } from "../tools/area_quality.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// ---------- #421 fetchedAt ----------
test("stampSpots は不足分だけに付与し、既存値は保持する", () => {
  const spots = [{ id: "a" }, { id: "b", fetchedAt: 123 }, { id: "c", fetchedAt: "x" }];
  assert.equal(countMissing(spots), 2);
  const { spots: out, stamped } = stampSpots(spots, 999);
  assert.equal(stamped, 2);
  assert.equal(out[0].fetchedAt, 999);
  assert.equal(out[1].fetchedAt, 123);
  assert.equal(countMissing(out), 0);
});

test("dateToMs は YYYY-MM-DD を UTC 0時へ変換する", () => {
  assert.equal(dateToMs("2026-10-31"), Date.UTC(2026, 9, 31));
  assert.throws(() => dateToMs("2026/10/31"));
});

test("実 kb の全スポットに fetchedAt が付与されている（#421 の完了条件）", () => {
  const index = JSON.parse(readFileSync(path.join(ROOT, "kb", "index.json"), "utf8"));
  let total = 0, missing = 0;
  for (const shard of index.shards) {
    const data = JSON.parse(readFileSync(path.join(ROOT, "kb", shard.file), "utf8"));
    total += data.spots.length;
    missing += countMissing(data.spots);
  }
  // 国土数値情報の非商用データ（約1.3万件）は kb-private/ に移しました（docs/kokudo-licenses.md）。
  assert.ok(total > 38000, `スポット総数が想定外: ${total}`);
  assert.equal(missing, 0, `fetchedAt 未付与が ${missing} 件残っています`);
});

// #424 の属性タグは packages/core/src/facets.js に移しました（tests/facets.test.js）。

// ---------- #425 階層要約 ----------
test("buildSummaries は層1〜層3を実データから作る", () => {
  const regions = [{ id: "karuizawa", name: "軽井沢", prefecture: "長野県", tagline: "避暑地", spotCount: 2 }];
  const spots = [
    { id: "a", regionId: "karuizawa", prefecture: "長野県", name: "雲場池", category: "公園", fame_score: 69 },
    { id: "b", regionId: "karuizawa", prefecture: "長野県", name: "旧軽井沢銀座", category: "商店街", fame_score: 82 },
  ];
  const out = buildSummaries(regions, spots);
  assert.equal(out.layers.block.length, 8);
  const chubu = out.layers.block.find((b) => b.name === "中部");
  assert.ok(chubu.summary.includes("長野県"));
  const nagano = out.layers.prefecture.find((p) => p.name === "長野県");
  assert.equal(nagano.block, "中部");
  assert.ok(nagano.summary.includes("旧軽井沢銀座"));
  const area = out.layers.area.find((a) => a.id === "karuizawa");
  assert.ok(area.summary.includes("軽井沢"));
  assert.equal(BLOCKS["沖縄県"], "九州・沖縄");
});

test("kb/summaries.json が生成されていて47都道府県・8ブロックを含む", () => {
  assert.ok(existsSync(path.join(ROOT, "kb", "summaries.json")), "kb/summaries.json がありません");
  const data = JSON.parse(readFileSync(path.join(ROOT, "kb", "summaries.json"), "utf8"));
  assert.equal(data.layers.block.length, 8);
  assert.equal(data.layers.prefecture.length, 47);
  assert.ok(data.layers.area.length >= 300);
  assert.ok(data.license.fieldLicenses, "summaries.json にフィールド別ライセンスがありません");
});

// ---------- #426 ライセンス分離 ----------
test("attribution は全成果物の派生元を宣言済みソースで説明できる", () => {
  const data = buildAttribution();
  assert.deepEqual(validateAttribution(data), []);
  const wiki = data.sources.find((s) => s.id === "wikipedia");
  assert.equal(wiki.license, "CC BY-SA 4.0");
  assert.ok(existsSync(path.join(ROOT, "kb", "attribution.json")), "kb/attribution.json がありません");
  const onDisk = JSON.parse(readFileSync(path.join(ROOT, "kb", "attribution.json"), "utf8"));
  assert.deepEqual(validateAttribution(onDisk), []);
});

// ---------- #428 エリア品質 ----------
test("mismatchOf は名前とカテゴリの不整合を検出する", () => {
  assert.ok(mismatchOf({ name: "湯の峰温泉", category: "公園" }));
  assert.equal(mismatchOf({ name: "湯の峰温泉", category: "温泉" }), null);
  assert.ok(mismatchOf({ name: "姫路城", category: "テーマパーク" }));
  assert.equal(mismatchOf({ name: "姫路城", category: "城・史跡" }), null);
  assert.equal(mismatchOf({ name: "ただの公園", category: "公園" }), null);
});

test("analyzeAreaQuality は説明不足と不整合をエリア別に集計する", () => {
  const regions = [{ id: "r1", name: "エリア1", prefecture: "長野県" }];
  const spots = [
    { id: "a", regionId: "r1", name: "良いスポット", category: "公園", description: "十分な長さの説明文がここに入っています。散策路も案内しています。" },
    { id: "b", regionId: "r1", name: "説明なし", category: "公園", description: "" },
    { id: "c", regionId: "r1", name: "変な温泉", category: "商店街", description: "短い" },
  ];
  const rows = analyzeAreaQuality(regions, spots);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].descMissing, 1);
  assert.equal(rows[0].descShort, 1);
  assert.equal(rows[0].mismatchCount, 1);
  assert.ok(rows[0].score > 0);
});

test("エリアの品質は割合で基準と比べ、1ポイントより悪くなったら知らせる（#428）", () => {
  const rows = [{ spots: 80, descMissing: 40, descShort: 4, mismatchCount: 2 },
                { spots: 20, descMissing: 0, descShort: 1, mismatchCount: 0 }];
  const now = qualityRates(rows);
  assert.deepEqual(now, { spots: 100, descMissing: 40, descShort: 5, mismatch: 2 });
  assert.deepEqual(regressions(now, { descMissing: 39.5, descShort: 3.9, mismatch: 2 }),
    [{ key: "descShort", base: 3.9, now: 5 }]);
  assert.deepEqual(regressions(now, { descMissing: 41, descShort: 5, mismatch: 1.5 }), []);
});
