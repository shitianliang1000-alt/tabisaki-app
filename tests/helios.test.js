// 順光ルーティング（packages/core/src/helios.js・tabisaki light・POST /v1/plan?opt=light）の試験。

process.env.TZ = "Asia/Tokyo";

import assert from "node:assert/strict";
import test from "node:test";
import {
  angleDiff, bearing, horizonAngle, isLandscape, lightAt, lightWindows, optimizeLight, photoWeight, solarPosition, formatLight,
} from "../packages/core/src/helios.js";
import { sunTimes } from "../packages/core/src/sun.js";

const TOKYO = { lat: 35.6812, lng: 139.7671 };

test("太陽の位置: 東京の夏至の南中はほぼ真南・高さ約78°、冬至の日没はほぼ南西で0°", () => {
  const noon = solarPosition("2026-06-21T11:43:00+09:00", TOKYO.lat, TOKYO.lng);
  assert.ok(Math.abs(noon.azimuth - 180) < 2, noon.azimuth);
  assert.ok(Math.abs(noon.altitude - 77.8) < 0.5, noon.altitude);
  const set = solarPosition("2026-12-21T16:32:00+09:00", TOKYO.lat, TOKYO.lng);
  assert.ok(Math.abs(set.azimuth - 241.5) < 1.5, set.azimuth);
  assert.ok(Math.abs(set.altitude) < 1.5, set.altitude);
  // 朝は東寄り、夕方は西寄り
  assert.ok(solarPosition("2026-03-20T07:00:00+09:00", TOKYO.lat, TOKYO.lng).azimuth < 110);
  assert.ok(solarPosition("2026-03-20T17:00:00+09:00", TOKYO.lat, TOKYO.lng).azimuth > 250);
});

test("日の入りは sun.js（別の式）と2分以内で合う", () => {
  for (const day of ["2026-03-20", "2026-06-21", "2026-12-12"]) {
    const w = lightWindows({ ...TOKYO, category: "城", name: "x" }, day, { stepMin: 1 });
    const { sunset } = sunTimes(new Date(`${day}T12:00:00+09:00`), TOKYO.lat, TOKYO.lng);
    const ref = new Date(sunset.getTime() + 9 * 3600000);
    const refMin = ref.getUTCHours() * 60 + ref.getUTCMinutes();
    const [h, m] = w.sunset.split(":").map(Number);
    assert.ok(Math.abs(h * 60 + m - refMin) <= 2, `${day}: ${w.sunset} vs ${refMin}`);
  }
});

test("方位の計算", () => {
  assert.ok(Math.abs(bearing({ lat: 35, lng: 135 }, { lat: 36, lng: 135 })) < 0.01);
  assert.ok(Math.abs(bearing({ lat: 35, lng: 135 }, { lat: 35, lng: 136 }) - 90) < 0.5);
  assert.equal(angleDiff(350, 10), 20);
  assert.equal(angleDiff(0, 180), 180);
});

test("順光と逆光: 北を向いて撮る城は昼に順光、南を向くと逆光", () => {
  const castle = { ...TOKYO, category: "城", name: "城" };
  const noon = new Date("2026-12-12T12:00:00+09:00");
  const north = lightAt(castle, noon, { cameraBearing: 0 });
  const south = lightAt(castle, noon, { cameraBearing: 180 });
  assert.equal(north.kind, "順光");
  assert.equal(south.kind, "逆光");
  assert.ok(north.score > south.score + 0.4);
  assert.equal(lightAt(castle, new Date("2026-12-12T22:00:00+09:00"), { cameraBearing: 0 }).kind, "夜");
});

test("景色の分類は、日の入りのころがいちばん（夕景）", () => {
  const view = { ...TOKYO, category: "展望台", name: "展望台" };
  assert.ok(isLandscape(view));
  const dusk = lightAt(view, new Date("2026-12-12T16:20:00+09:00"));
  const noon = lightAt(view, new Date("2026-12-12T12:00:00+09:00"));
  assert.equal(dusk.kind, "夕景");
  assert.ok(dusk.score > noon.score);
  assert.equal(photoWeight({ category: "博物館" }), 0, "屋内は光で変わらない");
});

test("稜線の遮り: 西に高い山がある盆地では、日の入りより早く日が隠れる", () => {
  const basin = { lat: 36.2, lng: 137.9, category: "城", name: "盆地の城" };
  // 西へ 2〜20km に標高 2,500m の尾根、ほかは 600m（にせの DEM）
  const dem = (lat, lng) => (lng < basin.lng - 0.02 ? 2500 : 600);
  const westHorizon = horizonAngle(basin, 270, { dem });
  assert.ok(westHorizon > 5, westHorizon);
  assert.ok(horizonAngle(basin, 90, { dem }) < 0.5);
  const flat = lightWindows(basin, "2026-12-12", { stepMin: 1 });
  const ridge = lightWindows(basin, "2026-12-12", { stepMin: 1, dem });
  const mins = (s) => { const [h, m] = s.split(":").map(Number); return h * 60 + m; };
  assert.ok(ridge.effectiveSunset, JSON.stringify(ridge));
  assert.ok(mins(ridge.effectiveSunset) < mins(flat.sunset) - 20, `${ridge.effectiveSunset} < ${flat.sunset}`);
  // 収録に horizon（36方位）があればそれを使う
  const prof = { ...basin, horizon: Array.from({ length: 36 }, (_, i) => (i >= 20 && i <= 30 ? 10 : 0)) };
  assert.equal(horizonAngle(prof, 250), 10);
  assert.equal(horizonAngle(prof, 90), 0);
});

/** 光で並べ替える余地のある、手で作った旅程（東の寺と西の寺。どちらも南から近づく）。 */
const t = (h, m = 0) => new Date(`2026-12-12T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00+09:00`);
const station = { name: "駅", lat: 35.0, lng: 135.0 };
const lake = { id: "l", name: "夕日の湖", category: "湖", lat: 35.004, lng: 135.0, hours: { open: 0, close: 24 } };
const temple = { id: "t", name: "北の寺", category: "寺院", lat: 35.008, lng: 135.0, hours: { open: 0, close: 24 } };
const trip = () => ({
  days: [{
    date: t(0),
    items: [
      { kind: "transit", title: "駅 → 湖", from: station, to: lake, start: t(9), end: t(9, 10) },
      { kind: "spot", title: lake.name, spotId: "l", place: lake, start: t(9, 10), end: t(10, 10) },
      { kind: "transit", title: "寺へ", from: lake, to: temple, start: t(10, 10), end: t(10, 20) },
      { kind: "spot", title: temple.name, spotId: "t", place: temple, start: t(15), end: t(16) },
      { kind: "transit", title: "寺 → 駅", from: temple, to: station, start: t(16), end: t(16, 15) },
    ],
  }],
});

test("並べ替え: 景色（湖）は夕方へ、寺は日中へ。帰りの時刻を守れない並びは選ばない", () => {
  const r = optimizeLight(trip(), { arriveBy: t(18) });
  const d = r.days[0];
  assert.equal(d.changed, true, JSON.stringify(d.reason));
  const spots = d.after.rows.filter((x) => x.kind === "spot");
  assert.deepEqual(spots.map((x) => x.title), [temple.name, lake.name]);
  assert.ok(d.after.score > d.before.score);
  // 帰りを早くすると、湖を夕方にする余地が無い
  const tight = optimizeLight(trip(), { arriveBy: t(11, 30) });
  const last = tight.days[0].after?.rows.at(-1);
  if (last) assert.ok(new Date(last.end) <= t(11, 30));
  assert.match(formatLight(r), /光で並べ替えた順番/);
});

test("並べ替え: 営業時間の外になる並びは選ばない", () => {
  const closedEarly = { ...temple, hours: { open: 9, close: 11 } };
  const tr = trip();
  tr.days[0].items[3].place = closedEarly;
  const r = optimizeLight(tr, { arriveBy: t(18) });
  const spots = (r.days[0].after?.rows ?? []).filter((x) => x.kind === "spot");
  const tm = spots.find((x) => x.title === temple.name);
  if (tm) assert.ok(new Date(tm.end) <= t(11));
});

test("tabisaki light --spot と、旅程の並べ替え", async () => {
  const { runLight } = await import("../packages/cli/bin/light.mjs");
  const out = []; const err = [];
  const io = { stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) },
    core: async () => (await import("../packages/core/index.mjs")).createCore({ plugins: [], userData: false }) };
  assert.equal(await runLight(["--spot=松本城", "--date=2026-12-12", "--from=松本駅", "--output=json"], io), 0, err.join(""));
  const j = JSON.parse(out.join(""));
  assert.equal(j.spot.name, "松本城");
  assert.ok(j.frontLit.length >= 1);
  out.length = 0;
  const realFetch = globalThis.fetch;
  assert.equal(await runLight(["鎌倉でお寺と海を歩いて回りたい", "--date=2026-12-12", "--output=json"], io), 0, err.join(""));
  globalThis.fetch = realFetch;
  assert.ok(JSON.parse(out.join("")).light.days.length >= 1);
  assert.equal(await runLight(["--spot=松本城", "--date=12/12"], io), 2);
});

test("POST /v1/plan?opt=light", async () => {
  const realFetch = globalThis.fetch;
  const { createServer } = await import("../packages/server/server.mjs");
  const server = await createServer({ log: () => {} });
  globalThis.fetch = realFetch;
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const res = await fetch(`${base}/v1/plan?opt=light`, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ wish: "鎌倉でお寺と海", date: "2026-12-12" }) });
    assert.equal(res.status, 200);
    const j = await res.json();
    assert.ok(Array.isArray(j.light.days));
  } finally {
    await new Promise((r) => server.close(r));
  }
});
