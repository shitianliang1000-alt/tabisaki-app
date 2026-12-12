// 歴史的旅程DB（packages/core/src/historical.js、Issue #432）のテスト。

import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  HISTORICAL_ROUTES, describeHistoricalRoute, findHistoricalRoute, modernSummary, stationsOf, toGeoJSON,
} from "../packages/core/src/historical.js";
import { HISTORICAL_GEO } from "../packages/core/src/historical-geo.js";
import { TOKAIDO } from "../packages/core/src/tokaido.js";
import { searchHistoricalRouteTool } from "../packages/core/src/tools.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("街道は正式名・別名・id で引ける", () => {
  assert.equal(findHistoricalRoute("東海道五十三次").id, "tokaido");
  assert.equal(findHistoricalRoute("旧東海道").id, "tokaido");
  assert.equal(findHistoricalRoute("tokaido").id, "tokaido");
  assert.equal(findHistoricalRoute("中仙道").id, "nakasendo");
  assert.equal(findHistoricalRoute("甲州街道"), null);
  assert.equal(findHistoricalRoute("東海道新幹線"), null, "東海道の語だけでは旧街道にしない");
});

test("東海道の GeoJSON は55の節すべてに位置があり、順番どおり", () => {
  const fc = HISTORICAL_GEO.tokaido;
  assert.equal(fc.type, "FeatureCollection");
  const pts = fc.features.filter((f) => f.geometry.type === "Point");
  assert.equal(pts.length, 55);
  assert.deepEqual(pts.map((f) => f.properties.name), TOKAIDO.map((n) => n.name));
  for (const f of pts) {
    const [lng, lat] = f.geometry.coordinates;
    assert.ok(lat > 34.5 && lat < 35.8 && lng > 135.7 && lng < 139.9, `${f.properties.name} の位置が東海道の範囲の外です`);
  }
  // 隣どうしの直線距離は、道のりより長くならない（位置の取り違えの検出）
  const km = (a, b) => {
    const R = 6371, rad = Math.PI / 180;
    const [x1, y1] = a.geometry.coordinates, [x2, y2] = b.geometry.coordinates;
    const h = Math.sin(((y2 - y1) * rad) / 2) ** 2 + Math.cos(y1 * rad) * Math.cos(y2 * rad) * Math.sin(((x2 - x1) * rad) / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  };
  for (let i = 1; i < pts.length; i++) {
    const road = pts[i].properties.km - pts[i - 1].properties.km;
    assert.ok(km(pts[i - 1], pts[i]) <= road * 1.15 + 3, `${pts[i - 1].properties.name}→${pts[i].properties.name}`);
  }
  const line = fc.features.find((f) => f.geometry.type === "LineString");
  assert.equal(line.geometry.coordinates.length, 55);
  assert.ok(pts.find((f) => f.properties.name === "鞠子宿").properties.approx);
  assert.ok(pts.find((f) => f.properties.name === "石薬師宿").properties.proxy);
});

test("data/historical の GeoJSON と JS は同じ中身", () => {
  const file = JSON.parse(readFileSync(path.join(ROOT, "data/historical/tokaido.geojson"), "utf8"));
  assert.deepEqual(file, HISTORICAL_GEO.tokaido);
});

test("toGeoJSON は節を Point に、順番を LineString にする", () => {
  const route = HISTORICAL_ROUTES[0];
  const nodes = [
    { n: 0, name: "A", km: 0, lat: 35.1234567, lng: 139.1, anchor: { spot: "A" }, station: { name: "A駅", lat: 35.1, lng: 139.1 }, highlights: [{ id: "x", name: "X", score: 1 }] },
    { n: 1, name: "B", km: 5, lat: 35.2, lng: 139.2, anchor: { at: {}, approx: true }, pass: "峠", station: null },
  ];
  const fc = toGeoJSON(route, nodes);
  assert.deepEqual(fc.features[0].geometry.coordinates, [139.1, 35.123457]);
  assert.equal(fc.features[0].properties.anchor, "spot");
  assert.deepEqual(fc.features[0].properties.highlights, [{ id: "x", name: "X" }]);
  assert.equal(fc.features[1].properties.anchor, "approx");
  assert.equal(fc.features[1].properties.pass, "峠");
  assert.equal(fc.properties.totalKm, 5);
  assert.equal(fc.features[2].geometry.type, "LineString");
});

test("現代の交通の区間は日本橋から三条大橋まで切れ目なくつながる", () => {
  const route = findHistoricalRoute("東海道五十三次");
  let at = 0;
  for (const s of route.sections) { assert.equal(s.from, at); assert.ok(s.to > s.from); at = s.to; }
  assert.equal(at, route.stations.length - 1);
  const m = modernSummary(route);
  assert.equal(m.totalKm, 495.5);
  assert.equal(m.walkDays, 20);
  assert.equal(m.edoDays, 14);
  assert.equal(m.sections[0].from, "日本橋");
  assert.equal(m.sections.at(-1).to, "三条大橋");
});

test("宿場の一覧と、研究エージェントの道具の答え", async () => {
  const st = stationsOf("tokaido");
  assert.equal(st[10].name, "箱根宿");
  const d = describeHistoricalRoute("旧東海道");
  assert.equal(d.stations.length, 55);
  assert.equal(d.stations[24].pass, "大井川の渡し");
  const r = await searchHistoricalRouteTool.run({ name: "東海道五十三次" });
  assert.equal(r.found, true);
  assert.ok(r.along.includes("箱根"), "沿う街は前と同じ");
  assert.equal(r.stations.length, 55);
  assert.ok(r.stations.every((s) => Number.isFinite(s.lat) && Number.isFinite(s.lng)));
  assert.ok(r.modern.sections.length >= 5);
  const n = await searchHistoricalRouteTool.run({ name: "中山道" });
  assert.equal(n.found, true);
  assert.deepEqual(n.stations, []);
  assert.match(n.note, /まだ/);
});

test("CLI: tabisaki route historical", () => {
  const out = execFileSync(process.execPath, [path.join(ROOT, "packages/cli/bin/tabisaki-plan.mjs"), "route", "historical", "--name=旧東海道"], { cwd: ROOT, encoding: "utf8" });
  assert.match(out, /東海道五十三次（日本橋〜三条大橋/);
  assert.match(out, /箱根宿/);
  assert.match(out, /京阪京津線/);
});

test("GeoJSON は収録から作り直しても同じ（tools/build_historical.mjs --check）", () => {
  const out = execFileSync(process.execPath, [path.join(ROOT, "tools/build_historical.mjs"), "--check"], { cwd: ROOT, encoding: "utf8" });
  assert.match(out, /最新/);
});
