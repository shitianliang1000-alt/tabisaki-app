// 観光地の特徴（tools/spot_features.mjs）と、その採点（tools/model_eval.mjs の feature.*）。
// 本物の kb/ は読まず、手で作った小さな収録で確かめます。通信もしません。

import assert from "node:assert/strict";
import test from "node:test";

import { buildDataset, groupsFromArgs, DEFAULT_GROUPS } from "../tools/export_training_data.mjs";
import { featuresOf, indoorClass, km, similarity } from "../tools/spot_features.mjs";
import { evaluate, knownFromKb, listedNames, scoreRow } from "../tools/model_eval.mjs";

const regions = new Map([["r1", { id: "r1", name: "東山", prefecture: "京都府" }], ["r2", { id: "r2", name: "嵐山", prefecture: "京都府" }]]);
const spot = (id, extra) => ({ id, regionId: "r1", name: id, category: "寺院", prefecture: "京都府", fame_tier: "known",
  lat: 35.0, lng: 135.78, src: "wikidata", ...extra });
const fakeKb = () => {
  const spots = [
    spot("清水寺", { fame_tier: "major", fee: 500, open: 6, close: 18 }),
    spot("高台寺", { lat: 35.001 }),
    spot("建仁寺", { lat: 35.002 }),
    spot("八坂神社", { category: "神社", fee: 0 }),
    spot("京都国立博物館", { category: "博物館", lat: 35.003 }),
    spot("京都市美術館", { category: "美術館", lat: 35.004 }),
    spot("細見美術館", { category: "美術館", lat: 35.005 }),
    spot("円山公園", { category: "公園", fee: 0 }),
    spot("天龍寺", { regionId: "r2", lat: 35.015, lng: 135.67 }),
    spot("渡月橋", { regionId: "r2", category: "史跡", lat: 35.013, lng: 135.677, fee: 0 }),
    spot("非商用館", { category: "博物館", src: "kokudo" }),
    spot("ヤフー館", { category: "美術館", src: "tourlist-geocoded" }),
  ];
  return { kbHash: "x", regions, spots, verify: new Map(spots.map((s) => [s.id, { status: "verified" }])) };
};

test("特徴: 収録の値と見立てを分けて持つ", () => {
  const f = featuresOf(spot("清水寺", { fee: 500, open: 6, close: 18 }), regions.get("r1"));
  assert.equal(f.recorded.category, "寺院");
  assert.equal(f.recorded.region, "東山");
  assert.deepEqual(f.recorded.hours, { open: 6, close: 18 });
  assert.ok(f.estimated.tags.includes("temple"));
  assert.ok(f.estimated.bestTime.includes("morning"));
  assert.equal(f.estimated.quietWindow, "6時〜7時30分");
  assert.ok(f.estimated.crowdWeekend > f.estimated.crowdWeekday, "休日のほうが混む目安");
  assert.equal(indoorClass(0.98), "indoor");
  assert.equal(indoorClass(0.05), "outdoor");
  assert.equal(indoorClass(0.45), "mixed");
  assert.ok(km({ lat: 35, lng: 135 }, { lat: 35.1, lng: 135 }) > 11 && km({ lat: 35, lng: 135 }, { lat: 35.1, lng: 135 }) < 11.2);
});

test("似かた: 同じ分類 +2、タグの重なり +1", () => {
  const a = featuresOf(spot("A寺"));
  const b = featuresOf(spot("B寺"));
  const c = featuresOf(spot("C公園", { category: "公園" }));
  assert.ok(similarity(a, b) >= 3);
  assert.equal(similarity(a, c), 0);
});

test("書き出しに特徴の指示が入り、外すべき出どころの場所は答えにも出ない", async () => {
  const ds = await buildDataset({ kb: fakeKb(), plans: false, evalRate: 0, features: true });
  const tasks = new Set(ds.train.map((r) => r.meta.task));
  for (const t of ["spot_profile", "feature_search", "spot_compare"]) assert.ok(tasks.has(t), t);
  assert.ok(["spot_when", "spot_rain", "similar_spots"].some((t) => tasks.has(t)));
  const all = JSON.stringify(ds.train);
  for (const bad of ["非商用館", "ヤフー館"]) assert.ok(!all.includes(bad), bad);
  assert.ok(ds.manifest.counts.features.spot_profile >= 10);
  assert.equal(ds.manifest.options.features, true);
  // 美術館・博物館は「雨の日でも楽しめる」で拾われる
  const rain = ds.train.find((r) => r.meta.task === "feature_search" && r.meta.feature === "rain");
  assert.ok(rain);
  assert.ok(rain.meta.answerNames.includes("京都国立博物館"));
  // 見立ては「目安」と書く
  const prof = ds.train.find((r) => r.meta.task === "spot_profile");
  assert.match(prof.messages[1].content, /目安/);
  // 特徴を入れないときは入らない
  const plain = await buildDataset({ kb: fakeKb(), plans: false, evalRate: 0 });
  assert.ok(!plain.train.some((r) => r.meta.task === "spot_profile"));
});

test("評価用に回った場所は、学習用の行の答えに出さない", async () => {
  const ds = await buildDataset({ kb: fakeKb(), plans: false, evalRate: 0.5, features: true });
  const evalSpots = new Set(ds.eval.filter((r) => r.meta.task === "spot_fact").map((r) => r.meta.spotIds[0]));
  for (const r of ds.train.filter((x) => x.meta.task === "feature_search" || x.meta.task === "spot_compare")) {
    for (const id of r.meta.spotIds) assert.ok(!evalSpots.has(id), `${r.meta.task} に評価用の ${id}`);
  }
});

test("手本の答えは feature.* で満点になる（採点の仕組みの確かめ）", async () => {
  const kb = fakeKb();
  const ds = await buildDataset({ kb, plans: false, evalRate: 0, features: true });
  const known = knownFromKb(kb.spots, [...kb.regions.values()]);
  const byName = new Map(kb.spots.map((s) => [s.name, [s.prefecture]]));
  const rows = ds.train.filter((r) => r.meta.task.startsWith("spot_") || ["feature_search", "similar_spots"].includes(r.meta.task));
  const { summary } = await evaluate(rows, { known, byName, selfCheck: true });
  for (const k of ["feature.match", "feature.grounded"]) assert.equal(summary[k], 1, k);
  assert.ok(summary["feature.category"] === 1 || summary["feature.category"] === null);
});

test("採点: 特徴に当たらない場所・作った名前は下がる", () => {
  const kb = fakeKb();
  const known = knownFromKb(kb.spots, [...kb.regions.values()]);
  const row = { messages: [{ role: "user", content: "京都府で雨の日でも楽しめる場所は？" }],
    meta: { task: "feature_search", answerNames: ["京都国立博物館", "京都市美術館"] } };
  const good = scoreRow(row, "・京都国立博物館（博物館）\n・京都市美術館（美術館）", known);
  assert.equal(good.match, 1);
  const bad = scoreRow(row, "・京都国立博物館（博物館）\n・円山公園（公園）", known);
  assert.equal(bad.match, 0.5);
  const rain = { messages: [], meta: { task: "spot_rain", indoor: "outdoor", answerNames: [] } };
  assert.equal(scoreRow(rain, "屋外が中心なので雨の日は足元に注意。", known).indoor, 1);
  assert.equal(scoreRow(rain, "屋内が中心なので雨の日でも楽しみやすい。", known).indoor, 0);
  assert.deepEqual(listedNames("・二見興玉神社（夫婦岩）（神社）\n・A: 寺院、無料"), ["二見興玉神社（夫婦岩）", "A"]);
});

test("引数から入れる区分を決める", () => {
  assert.deepEqual(groupsFromArgs([]), DEFAULT_GROUPS);
  assert.ok(groupsFromArgs(["--noncommercial"]).includes("kokudo-noncommercial"));
  assert.ok(groupsFromArgs(["--with-odbl"]).includes("odbl"));
});
