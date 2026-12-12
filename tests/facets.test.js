// 属性タグの8つの軸（packages/core/src/facets.js）の試験。#424

import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FACETS, FACET_NAMES, spotFacets, facetList, parseFacetQuery, filterByFacets } from "../packages/core/src/facets.js";
import { searchSpotsByKeyword } from "../packages/core/src/kb.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const BIN = path.join(ROOT, "packages/cli/bin/tabisaki-plan.mjs");
const run = (...args) => spawnSync(process.execPath, [BIN, ...args], { encoding: "utf8", cwd: ROOT });

test("軸は8つで、値の名前は軸をまたいで重ならない", () => {
  assert.deepEqual(FACET_NAMES, ["activity", "atmosphere", "time", "transport", "audience", "physical", "pricing", "special"]);
  const ids = FACET_NAMES.flatMap((f) => Object.keys(FACETS[f].values));
  assert.equal(new Set(ids).size, ids.length);
  const labels = FACET_NAMES.flatMap((f) => Object.values(FACETS[f].values));
  assert.equal(new Set(labels).size, labels.length);
});

test("分類から: 寺院は参拝・歴史、海水浴場は泳ぐ・海・夏", () => {
  const t = spotFacets({ name: "清水寺", category: "寺院", description: "世界遺産。紅葉の名所", fame_tier: "major", fee: 400 });
  assert.deepEqual(t.activity, ["worship"]);
  assert.ok(t.atmosphere.includes("history"));
  assert.ok(t.time.includes("morning"));
  assert.ok(t.time.includes("autumn"));
  assert.deepEqual(t.pricing, ["paid"]);
  assert.deepEqual(t.special, ["world_heritage", "famous"]);
  const b = spotFacets({ name: "白良浜", category: "海水浴場" });
  assert.deepEqual(b.activity, ["swimming"]);
  assert.deepEqual(b.atmosphere, ["sea"]);
  assert.ok(b.time.includes("summer"));
});

test("「観光名所」は説明文の書き出しと名前の終わりで補う", () => {
  assert.deepEqual(spotFacets({ name: "西教寺", category: "観光名所", description: "西教寺は、徳島県美馬市にある浄土真宗本願寺派の寺院である。山号は至心山。" }).activity, ["worship"]);
  assert.deepEqual(spotFacets({ name: "矢祭山", category: "観光名所", description: "矢祭山は、福島県東白川郡矢祭町にある山である。" }).activity, ["hiking"]);
  assert.deepEqual(spotFacets({ name: "平湯キャンプ場", category: "観光名所" }).activity, ["play"]);
  assert.deepEqual(spotFacets({ name: "青海神社", category: "観光名所" }).atmosphere, ["history"]);
  // 分類があれば、説明文の書き出しより分類を信じる
  assert.deepEqual(spotFacets({ name: "ある滝", category: "滝", description: "滝は、…にある山である。" }).activity, ["sightseeing"]);
});

test("手がかりが無ければ「見物」と「楽」だけ（全スポットに少なくとも1つ）", () => {
  const t = spotFacets({ name: "柳月", category: "観光名所" });
  assert.deepEqual(t.activity, ["sightseeing"]);
  assert.deepEqual(t.physical, ["easy"]);
  assert.deepEqual(facetList({ name: "x" }), ["activity:sightseeing", "physical:easy"]);
});

test("OpenStreetMap の料金と車いす", () => {
  assert.deepEqual(spotFacets({ name: "浅草寺", category: "寺院", osmInfo: { fee: "no", wheelchair: "yes" } }).pricing, ["free"]);
  assert.ok(spotFacets({ name: "浅草寺", category: "寺院", osmInfo: { wheelchair: "yes" } }).audience.includes("wheelchair"));
  assert.deepEqual(spotFacets({ name: "小諸城", category: "城", osmInfo: { charge: "500 JPY" } }).pricing, ["paid"]);
  // 収録の fee が OpenStreetMap より先
  assert.deepEqual(spotFacets({ name: "a", fee: 0, osmInfo: { fee: "yes" } }).pricing, ["free"]);
});

test("収録の全スポットにタグが付き、知らない値は出ない", () => {
  const manifest = JSON.parse(readFileSync(path.join(ROOT, "kb/index.json"), "utf8"));
  let n = 0;
  for (const shard of manifest.shards) {
    for (const s of JSON.parse(readFileSync(path.join(ROOT, "kb", shard.file), "utf8")).spots) {
      const f = spotFacets(s);
      n++;
      assert.ok(f.activity.length && f.physical.length, s.id);
      for (const name of FACET_NAMES) for (const v of f[name]) assert.ok(v in FACETS[name].values, `${s.id} ${name}:${v}`);
    }
  }
  assert.ok(n > 30000);
});

test("絞り込みの書きかた: 軸:値・値・日本語の名前、知らない値は止める", () => {
  assert.deepEqual(parseFacetQuery("activity:hiking, sea、秋"), [
    { facet: "activity", value: "hiking" }, { facet: "atmosphere", value: "sea" }, { facet: "time", value: "autumn" }]);
  assert.deepEqual(parseFacetQuery(["湯に浸かる"]), [{ facet: "activity", value: "bathing" }]);
  assert.throws(() => parseFacetQuery("温泉"), /知らないタグです: 温泉/);
  assert.throws(() => parseFacetQuery("time:hiking"), /知らないタグ/);
  assert.deepEqual(parseFacetQuery(""), []);
});

test("filterByFacets はすべてに当たるもの（AND）、検索は先に絞る", () => {
  const spots = [
    { id: "1", name: "鎌倉の寺", category: "寺院", fame_score: 60 },
    { id: "2", name: "由比ヶ浜", category: "海水浴場", fame_score: 70 },
    { id: "3", name: "海辺の寺", category: "寺院", description: "海岸に面した寺院", fame_score: 50 },
  ];
  assert.deepEqual(filterByFacets(spots, parseFacetQuery("worship")).map((s) => s.id), ["1", "3"]);
  assert.deepEqual(filterByFacets(spots, parseFacetQuery("worship,sea")).map((s) => s.id), ["3"]);
  assert.equal(filterByFacets(spots, []).length, 3);
  const kb = { spots };
  assert.deepEqual(searchSpotsByKeyword(kb, [], { facets: parseFacetQuery("sea") }).map((h) => h.spot.id), ["2", "3"]);
  assert.deepEqual(searchSpotsByKeyword(kb, ["寺"], { facets: parseFacetQuery("sea") }).map((h) => h.spot.id), ["3"]);
  assert.equal(searchSpotsByKeyword(kb, ["寺"]).length, 2, "facets が無ければ今までどおり");
});

test("CLI: tabisaki kb tags の一覧と絞り込み", () => {
  const list = run("kb", "tags", "--region=長野");
  assert.equal(list.status, 0, list.stderr);
  assert.match(list.stdout, /activity:bathing\s+湯に浸かる\s+\d+件/);
  const hit = run("kb", "tags", "--region=長野", "--tag=activity:skiing", "--limit=3", "--output=json");
  assert.equal(hit.status, 0, hit.stderr);
  const j = JSON.parse(hit.stdout);
  assert.ok(j.total > 0);
  assert.ok(j.results.length <= 3);
  for (const r of j.results) assert.ok(r.facets.activity.includes("skiing"));
  assert.equal(run("kb", "tags", "--tag=ありえない").status, 2);
});
