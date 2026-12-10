// 隙間時間レーダー（packages/core/src/gap.js・packages/core/gap.mjs・tabisaki gap・GET /v1/gap）の試験。
//
// いちばん大事なのは「出した候補は、必ず時間内に駅へ戻れる」ことです。
// 乗り遅れる候補を1件でも出したら、この機能の意味がありません。

import assert from "node:assert/strict";
import test from "node:test";

import {
  buildSpatialIndex, clock, diversityKey, gapFriendly, gapRadar, matchesVisited,
  minStayFor, openDuring, parseClock, walkMinutes, dayOf, formatGap,
} from "../packages/core/src/gap.js";
import { gapFrom, loadGapData, resolvePlace } from "../packages/core/gap.mjs";
import { haversineKm } from "../packages/core/src/feasibility.js";

const STATION = { name: "テスト駅", lat: 35.0, lng: 135.0 };
/** 駅から北へ km 進んだ点。 */
const north = (km) => ({ lat: 35.0 + km / 111.2, lng: 135.0 });
const spot = (id, km, extra = {}) => ({ id, name: id, category: "寺院", fame_tier: "known", ...north(km), ...extra });

test("徒歩の時間は直線距離×1.3÷4.2km/h（切り上げ）", () => {
  // 1km → 1.3km → 18.57分 → 19分
  assert.equal(walkMinutes(STATION, north(1)), 19);
  assert.equal(walkMinutes(STATION, north(1), { detour: 1, walkKmh: 6 }), 10);
});

test("最小滞在は分類の目安の35%を10〜30分に丸める。minDwell があればそれ", () => {
  assert.equal(minStayFor({ category: "神社" }), 10);   // 35分×0.35=12→10
  assert.equal(minStayFor({ category: "城" }), 30);     // 80分×0.35=28→30
  assert.equal(minStayFor({ category: "寺院", minDwell: 7 }), 7);
});

test("空間索引は半径内だけを返し、全件を舐めた結果と一致する", () => {
  const spots = [];
  for (let i = 0; i < 500; i++) spots.push({ id: `s${i}`, lat: 34.9 + (i % 25) * 0.008, lng: 134.9 + Math.floor(i / 25) * 0.01 });
  const idx = buildSpatialIndex(spots);
  for (const r of [0.3, 1, 2.5, 6]) {
    const got = idx.within(STATION, r).map((s) => s.id).sort();
    const want = spots.filter((s) => haversineKm(STATION, s) <= r).map((s) => s.id).sort();
    assert.deepEqual(got, want, `半径 ${r}km`);
  }
});

test("出した候補はすべて 往路+最小滞在+復路+余裕 ≤ 残り時間 を満たす", () => {
  const spots = [];
  for (let i = 1; i <= 40; i++) spots.push(spot(`p${i}`, i * 0.05));
  for (const min of [20, 30, 43, 60, 90]) {
    const r = gapRadar({ at: STATION, minutes: min, spots, limit: 100 });
    for (const c of r.candidates) {
      assert.ok(c.walkMin * 2 + c.minStayMin + r.margin <= min, `${min}分: ${c.name}`);
      assert.equal(c.walkMin * 2 + c.maxStayMin + r.margin, min, "余りは滞在に回す");
    }
  }
});

test("境目: ちょうど収まるものは出し、1分でも超えるものは出さない", () => {
  // 0.5km → 0.65km → 9.29 → 10分。往復20 + 寺院15 + 余裕7 = 42分
  const s = spot("境目寺", 0.5);
  assert.equal(gapRadar({ at: STATION, minutes: 42, spots: [s] }).candidates.length, 1);
  assert.equal(gapRadar({ at: STATION, minutes: 41, spots: [s] }).candidates.length, 0);
});

test("島・山・テーマパークは短い空き時間の候補にしない", () => {
  assert.equal(gapFriendly({ category: "島" }), false);
  assert.equal(gapFriendly({ category: "テーマパーク" }), false);
  assert.equal(gapFriendly({ category: "神社" }), true);
  const r = gapRadar({ at: STATION, minutes: 90, spots: [spot("山", 0.2, { category: "山" })] });
  assert.equal(r.candidates.length, 0);
  assert.equal(r.rejected.notForGaps, 1);
});

test("時刻を渡すと、閉まっている・最終入場に間に合わないものを外す", () => {
  const museum = spot("美術館", 0.3, { category: "美術館", open: 10, close: 17 });
  const day = "2026-12-10"; // 木曜
  assert.equal(gapRadar({ at: STATION, minutes: 60, spots: [museum], time: "09:00", date: day }).candidates.length, 0);
  assert.equal(gapRadar({ at: STATION, minutes: 60, spots: [museum], time: "13:00", date: day }).candidates.length, 1);
  // 美術館の最終入場は閉館の30分前の目安（hours.js）。16:40 に着くのは遅い
  const late = gapRadar({ at: STATION, minutes: 60, spots: [museum], time: "16:35", date: day });
  assert.equal(late.candidates.length, 0);
  assert.equal(late.rejected.closed, 1);
  const ok = gapRadar({ at: STATION, minutes: 60, spots: [museum], time: "13:00", date: day }).candidates[0];
  assert.equal(ok.leave, "13:00");
  assert.equal(ok.depart, "14:00");
  assert.equal(ok.backAt, "13:53");
});

test("openDuring は定休日・開館前・閉館後を理由つきで返す", () => {
  const d = dayOf("2026-12-07"); // 月曜
  const s = { category: "博物館", hours: { open: 9, close: 17, closedDays: [1] } };
  assert.equal(openDuring(s, d, 600, 620).ok, false);
  const tue = dayOf("2026-12-08");
  assert.equal(openDuring(s, tue, 500, 520).ok, false); // 8:20 着
  assert.equal(openDuring(s, tue, 600, 620).ok, true);
  assert.equal(openDuring(s, tue, 1015, 1030).ok, false); // 16:55 着（最終入場の後）
});

test("この旅で続いた種類は後ろへ。同じ種類ばかり並ばない", () => {
  const spots = [
    spot("寺A", 0.1, { category: "寺院" }), spot("寺B", 0.12, { category: "寺院" }),
    spot("社C", 0.14, { category: "神社" }), spot("甘味D", 0.3, { category: "商店街" }),
    spot("資料館E", 0.35, { category: "博物館" }),
  ];
  const r = gapRadar({ at: STATION, minutes: 60, spots, visited: ["寺社"] });
  const firstTwo = r.candidates.slice(0, 2).map((c) => diversityKey({ category: c.category }));
  assert.ok(!firstTwo.includes("寺社"), JSON.stringify(r.candidates.map((c) => c.name)));
  // 指定が無くても、寺社が上位3つを独占しない
  const plain = gapRadar({ at: STATION, minutes: 60, spots, limit: 3 });
  assert.ok(new Set(plain.candidates.map((c) => diversityKey({ category: c.category }))).size >= 2);
});

test("visited は分類・まとまり・ジャンルの日本語名のどれでも当たる", () => {
  const s = { category: "神社" };
  assert.ok(matchesVisited(s, ["寺社"]));
  assert.ok(matchesVisited(s, ["神社"]));
  assert.ok(matchesVisited(s, ["歴史"]));
  assert.ok(!matchesVisited(s, ["食"]));
});

test("入力のまちがいは bad_request", () => {
  assert.throws(() => gapRadar({ at: STATION, minutes: 2, spots: [] }), { code: "bad_request" });
  assert.throws(() => gapRadar({ minutes: 40, spots: [] }), { code: "bad_request" });
  assert.throws(() => gapRadar({ at: STATION, minutes: 40, spots: [], time: "25時" }), { code: "bad_request" });
});

test("時刻の読み書き", () => {
  assert.equal(parseClock("14:10"), 850);
  assert.equal(parseClock("x"), null);
  assert.equal(clock(850), "14:10");
  assert.equal(clock(1450), "翌00:10");
});

test("本物の収録: 松本駅から60分で、戻れる候補が出る", async () => {
  const data = await loadGapData();
  assert.ok(data.spots.length > 10000);
  const at = resolvePlace("松本駅", data);
  assert.equal(at.kind, "station");
  assert.ok(haversineKm(at, { lat: 36.231, lng: 137.964 }) < 1.5, "長野県の松本駅を選ぶ");
  const r = await gapFrom("松本駅", { minutes: 60 });
  assert.ok(r.candidates.length > 0);
  for (const c of r.candidates) assert.ok(c.walkMin * 2 + c.minStayMin + r.margin <= 60);
  assert.match(formatGap(r), /松本駅から 60 分/);
});

test("場所は 緯度,経度 でも引ける。無い名前は not_found", async () => {
  const data = await loadGapData();
  assert.deepEqual(resolvePlace("35.3185,139.5501", data).kind, "point");
  await assert.rejects(gapFrom("ありえない駅名ほげ", { minutes: 40 }), { code: "not_found" });
});

test("tabisaki gap（端末）", async () => {
  const { runGap } = await import("../packages/cli/bin/gap.mjs");
  const out = []; const err = [];
  const io = { stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) } };
  assert.equal(await runGap(["--at=鎌倉駅", "--min=50", "--output=json"], io), 0);
  const j = JSON.parse(out.join(""));
  assert.equal(j.at.name, "鎌倉駅");
  assert.ok(j.candidates.length > 0);
  assert.equal(await runGap(["--at=鎌倉駅"], io), 2);
  assert.equal(await runGap(["--at=鎌倉駅", "--min=50", "--nope=1"], io), 2);
});

test("GET /v1/gap（手元の API）", async () => {
  const realFetch = globalThis.fetch;
  const { createServer } = await import("../packages/server/server.mjs");
  const server = await createServer({ log: () => {} });
  globalThis.fetch = realFetch;
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const res = await fetch(`${base}/v1/gap?at=${encodeURIComponent("松本駅")}&min=43`);
    assert.equal(res.status, 200);
    const j = await res.json();
    assert.equal(j.ok, true);
    assert.equal(j.gap.minutes, 43);
    assert.equal((await fetch(`${base}/v1/gap?at=x`)).status, 400);
    assert.equal((await fetch(`${base}/v1/gap?at=${encodeURIComponent("ありえない駅名ほげ")}&min=40`)).status, 404);
    assert.equal((await fetch(`${base}/v1/gap?at=a&min=40`, { method: "POST" })).status, 405);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
