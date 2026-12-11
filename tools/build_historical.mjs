#!/usr/bin/env node
// 歴史的旅程DB（packages/core/src/historical.js、Issue #432）の GeoJSON を作ります。
//
//     node tools/build_historical.mjs           # 作り直して書く
//     node tools/build_historical.mjs --check   # いまのファイルと同じかだけ確かめる（違えば 1 で終わる）
//
// 宿場の位置は、収録の駅（国土数値情報 鉄道 N02・2008年度）と収録のスポットから引きます
// （packages/core/survival.mjs の resolveTokaido）。通信はしません。
// 書くもの:
//   data/historical/<id>.geojson          … GeoJSON（ほかの道具・地図ソフトで開ける形）
//   packages/core/src/historical-geo.js   … 同じ中身を JS にしたもの（ブラウザ・研究エージェントが読む）

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { HISTORICAL_ROUTES, toGeoJSON } from "../packages/core/src/historical.js";
import { resolveTokaido } from "../packages/core/survival.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RESOLVERS = { tokaido: () => resolveTokaido({ root: ROOT }) };

const geo = {};
for (const route of HISTORICAL_ROUTES) {
  if (route.status !== "ready" || !RESOLVERS[route.id]) continue;
  geo[route.id] = toGeoJSON(route, await RESOLVERS[route.id]());
}

const files = new Map();
for (const [id, fc] of Object.entries(geo)) files.set(path.join(ROOT, "data", "historical", `${id}.geojson`), JSON.stringify(fc, null, 1) + "\n");
files.set(path.join(ROOT, "packages", "core", "src", "historical-geo.js"),
  "// tools/build_historical.mjs が data/historical/*.geojson と同じ中身で作るファイルです。手で直さないでください。\n" +
  "// 位置: 国土数値情報（鉄道 N02・2008年度）の駅と旅さきの収録スポット。駅も収録も無い宿場はおおよその位置（approx）。\n" +
  `export const HISTORICAL_GEO = ${JSON.stringify(geo)};\n`);

if (process.argv.includes("--check")) {
  const stale = [...files].filter(([f, text]) => !existsSync(f) || readFileSync(f, "utf8") !== text).map(([f]) => path.relative(ROOT, f));
  if (stale.length) { console.log(`作り直しが要ります: ${stale.join("、")}`); process.exitCode = 1; }
  else console.log("歴史的旅程DB は最新です");
} else {
  for (const [f, text] of files) { mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, text); }
  for (const [id, fc] of Object.entries(geo)) console.log(`${id}: 宿場 ${fc.properties.stations} 件・${fc.properties.totalKm}km`);
  console.log(`書き出し: ${[...files.keys()].map((f) => path.relative(ROOT, f)).join("、")}`);
}
