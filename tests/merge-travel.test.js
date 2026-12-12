// Git-Merge Travel（packages/core/src/merge-travel.js・tabisaki merge・GET /v1/merge）の試験。

import assert from "node:assert/strict";
import test from "node:test";
import {
  branchProfile, findArea, forkBranch, formatMerge, mergeTravel, parseBranchArg, readBranch, satisfaction,
} from "../packages/core/src/merge-travel.js";
import { mergeFrom } from "../packages/core/merge-travel.mjs";
import { haversineKm } from "../packages/core/src/feasibility.js";

const AREA = { id: "t", name: "試験町", lat: 35.0, lng: 135.0 };
/** 中心から東へ km 進んだ点。 */
const east = (km) => ({ lat: 35.0, lng: 135.0 + km / (111.32 * Math.cos(35 * Math.PI / 180)) });
const S = (id, km, category, extra = {}) => ({ id, name: id, category, fame_tier: "known", ...east(km), ...extra });

test("ブランチは URL に入る文字列で、往復しても同じ（日本語も）", () => {
  const t = forkBranch({ name: "父", wish: "お寺をゆっくり見たい" });
  assert.match(t, /^[A-Za-z0-9_-]+$/);
  assert.deepEqual(readBranch(t), { name: "父", wish: "お寺をゆっくり見たい" });
  assert.throws(() => readBranch("壊れた"), { code: "invalid_input" });
  assert.throws(() => forkBranch({ wish: "" }), { code: "invalid_input" });
  assert.deepEqual(parseBranchArg("B：食べ歩き"), { name: "B", wish: "食べ歩き" });
});

test("満足度: 歴史の人は寺、食べ歩きの人は商店街、休みたい人は庭園を好み山を嫌う", () => {
  const hist = branchProfile("歴史巡りしたい");
  const food = branchProfile("食べ歩きしたい");
  const rest = branchProfile("疲れたから休みたい");
  const temple = S("寺", 0, "寺院"); const street = S("通り", 0, "商店街"); const garden = S("庭", 0, "庭園"); const mt = S("山", 0, "山");
  assert.ok(satisfaction(hist, temple) > satisfaction(hist, street));
  assert.ok(satisfaction(food, street) > satisfaction(food, temple));
  assert.ok(satisfaction(rest, garden) > 0.3);
  assert.equal(satisfaction(rest, mt), 0);
  assert.equal(rest.rest, true);
});

test("ナッシュ交渉解: 和が最大の案（1人が我慢）ではなく、全員がそこそこの徒歩圏を選ぶ", () => {
  // 西の圏: 歴史の人には最高の寺（0.9）、食べ歩きの人には売店だけ（0.245）。和は 1.145
  // 東の圏（3km 先）: 寺も商店街もそこそこ（0.4675 ずつ）。和は 0.935 だが、積は東が大きい
  const spots = [
    S("大寺", 0, "寺院", { fame_tier: "major", description: "歴史ある寺" }),
    S("小さな売店", 0.15, "観光名所", { fame_tier: "hidden", description: "食べ歩きの名物" }),
    S("町の寺", 3, "寺院"), S("門前町", 3.1, "商店街"),
  ];
  const r = mergeTravel({ area: AREA, spots, branches: [{ name: "A", wish: "歴史巡りしたい" }, { name: "B", wish: "食べ歩きしたい" }] });
  const top = r.merged[0];
  const names = top.members.map((m) => m.spot.name);
  assert.ok(names.includes("門前町"), JSON.stringify(names));
  assert.ok(r.utilitarian.members.some((m) => m.spot.name === "大寺"), "和の最大は西（B が我慢する案）");
  for (const m of top.members) assert.ok(m.satisfaction > r.disagreement);
  // 選んだ場所どうしは徒歩圏（片道10分）の2倍以内
  const [a, b] = top.members.map((m) => m.spot);
  assert.ok(haversineKm(a, b) <= r.radiusKm * 2);
});

test("一番どうしが徒歩圏の外なら CONFLICT として出す", () => {
  const spots = [S("大寺", 0, "寺院", { fame_tier: "major" }), S("市場通り", 4, "商店街", { fame_tier: "major" }),
    S("町の寺", 2, "寺院"), S("門前町", 2.05, "商店街")];
  const r = mergeTravel({ area: AREA, spots, branches: [{ name: "A", wish: "歴史巡りしたい" }, { name: "B", wish: "食べ歩きしたい" }] });
  assert.equal(r.conflicts.length, 1);
  assert.deepEqual(r.conflicts[0].between, ["A", "B"]);
  assert.match(formatMerge(r), /CONFLICT \(A vs B\)/);
  assert.equal(r.merged[0].center.name === "町の寺" || r.merged[0].center.name === "門前町", true);
});

test("全員の望みが同居する圏が無ければ、合流できないと言う", () => {
  const spots = [S("大寺", 0, "寺院"), S("市場通り", 4, "商店街")];
  const r = mergeTravel({ area: AREA, spots, branches: [{ wish: "歴史巡りしたい" }, { wish: "食べ歩きしたい" }] });
  assert.equal(r.merged.length, 0);
  assert.match(formatMerge(r), /自動では合流できませんでした/);
});

test("人数の上限と、地域なしはまちがい", () => {
  assert.throws(() => mergeTravel({ area: AREA, spots: [], branches: [{ wish: "x" }] }), { code: "invalid_input" });
  assert.throws(() => mergeTravel({ spots: [], branches: [{ wish: "x" }, { wish: "y" }] }), { code: "invalid_input" });
});

test("地域は文の地名から決める（手で確かめた地域を先に）", () => {
  const regions = [{ id: "n0235", name: "鎌倉市", lat: 1, lng: 1 }, { id: "kamakura", name: "鎌倉", lat: 2, lng: 2 }, { id: "x", name: "京都", lat: 3, lng: 3 }];
  assert.equal(findArea(regions, ["鎌倉で歴史巡り"]).id, "kamakura");
  assert.equal(findArea(regions, [undefined, "どこでも"]), null);
});

test("本物の収録: 鎌倉で歴史・食べ歩き・休みたいの3人が、徒歩圏で合流する", async () => {
  const r = await mergeFrom({ area: "鎌倉", branches: [{ name: "A", wish: "歴史巡りしたい" }, { name: "B", wish: "食べ歩きしたい" }, { name: "C", wish: "疲れたから休みたい" }] });
  assert.equal(r.area.name, "鎌倉");
  assert.ok(r.merged.length >= 1);
  assert.equal(r.merged[0].members.length, 3);
  assert.ok(r.merged[0].maxWalkMin <= 20 + 1);
  // URL のブランチでも同じ答え
  const tokens = ["歴史巡りしたい", "食べ歩きしたい", "疲れたから休みたい"].map((w, i) => forkBranch({ name: "ABC"[i], wish: w }));
  const r2 = await mergeFrom({ area: "鎌倉", tokens });
  assert.deepEqual(r2.merged, r.merged);
});

test("tabisaki merge（fork と --url）", async () => {
  const { runMerge } = await import("../packages/cli/bin/merge.mjs");
  const io = () => { const out = []; const err = []; return { out, err, stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) } }; };
  const f = io();
  assert.equal(await runMerge(["fork", "A:歴史巡りしたい"], f), 0);
  const a = f.out.join("").split("\n")[0];
  const b = forkBranch({ name: "B", wish: "食べ歩きしたい" });
  const m = io();
  assert.equal(await runMerge([`--url=https://example.invalid/app?merge=${a}&with=${b}&area=鎌倉`, "--output=json"], m), 0);
  const j = JSON.parse(m.out.join(""));
  assert.deepEqual(j.branches.map((x) => x.name), ["A", "B"]);
  assert.equal(await runMerge(["--branch=A:歴史"], io()), 2);
});

test("GET /v1/merge", async () => {
  const realFetch = globalThis.fetch;
  const { createServer } = await import("../packages/server/server.mjs");
  const server = await createServer({ log: () => {} });
  globalThis.fetch = realFetch;
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const a = forkBranch({ name: "A", wish: "歴史巡りしたい" });
    const b = forkBranch({ name: "B", wish: "食べ歩きしたい" });
    const res = await fetch(`${base}/v1/merge?merge=${a}&with=${b}&area=${encodeURIComponent("鎌倉")}`);
    assert.equal(res.status, 200);
    assert.ok((await res.json()).merge.merged.length >= 1);
    assert.equal((await fetch(`${base}/v1/merge?merge=${a}`)).status, 400);
    assert.equal((await fetch(`${base}/v1/merge?merge=${a}&with=xx`)).status, 400);
    assert.equal((await fetch(`${base}/v1/merge?merge=${a}&with=${b}&walk=99`)).status, 400);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
