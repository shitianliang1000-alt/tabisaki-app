// 歴史的旅程DB（Issue #432、統合ドキュメント §7.3）。
//
// 東海道五十三次・中山道のような旧街道は、収録（kb）のふつうの検索では扱えません。
// ここに街道ごとの「節」（起点・宿場・終点）と、現代の交通での たどりかた を持たせ、
// 宿場の位置は GeoJSON（data/historical/<id>.geojson と、同じ中身の historical-geo.js）で引きます。
//
// 街道を足すとき
//   1. 節の表（n・name・km・anchor。tokaido.js の TOKAIDO と同じ形）を書く
//   2. HISTORICAL_ROUTES に { id, name, re, from, to, edoDays, stations, sections } を足す
//   3. node tools/build_historical.mjs で GeoJSON を作る（位置は駅・収録のスポットから引くので、
//      座標を手で書くのは駅も収録も無い宿場だけ。そのときは approx: true）
// 中山道は、節の表がまだ無いので status: "planned" です（沿う街だけ答えます）。

import { TOKAIDO } from "./tokaido.js";
import { HISTORICAL_GEO } from "./historical-geo.js";

/** 歩きの目安（1日に歩く km）。江戸の旅人は 1日 35〜40km 歩いたと言われます。 */
export const WALK_KM_PER_DAY = 25;

/**
 * 東海道を現代の交通でたどるときの区間（from・to は節の番号）。
 * 主な鉄道・バスの目安で、乗り継ぎの時刻は含みません。
 */
const TOKAIDO_SECTIONS = Object.freeze([
  { from: 0, to: 9, modern: "JR東海道本線", note: "京急・小田急もほぼ並んで走ります" },
  { from: 9, to: 11, modern: "路線バス（箱根の山越え）", note: "箱根八里。小田原から箱根、箱根から三島へはバスで越えます" },
  { from: 11, to: 41, modern: "JR東海道本線", note: "鞠子・岡部・日坂は駅から離れていてバス、御油・赤坂・藤川は名鉄名古屋本線が近い" },
  { from: 41, to: 42, modern: "JR関西本線・近鉄名古屋線", note: "江戸時代は七里の渡し（海路）。いまは陸を鉄道で回ります" },
  { from: 42, to: 47, modern: "JR関西本線", note: "四日市は近鉄名古屋線も使えます" },
  { from: 47, to: 50, modern: "路線バス（鈴鹿峠）", note: "坂下・土山には鉄道がありません。峠越えはバスか徒歩です" },
  { from: 50, to: 53, modern: "近江鉄道・JR草津線・JR琵琶湖線", note: "水口は近江鉄道、石部から草津は草津線" },
  { from: 53, to: 54, modern: "京阪京津線", note: "逢坂山を越えて三条へ" },
]);

export const HISTORICAL_ROUTES = Object.freeze([
  {
    id: "tokaido",
    name: "東海道五十三次",
    re: /東海道五十三次|旧東海道|東海道五十三宿|^東海道$/,
    from: "日本橋", to: "三条大橋",
    edoDays: 14,
    status: "ready",
    stations: TOKAIDO,
    sections: TOKAIDO_SECTIONS,
  },
  {
    id: "nakasendo",
    name: "中山道",
    re: /中山道|中仙道|木曽街道/,
    from: "日本橋", to: "三条大橋",
    edoDays: null,
    status: "planned",
    stations: [],
    sections: [],
  },
]);

/** 名前（「旧東海道」「中仙道」など）から街道を探します。無ければ null。 */
export function findHistoricalRoute(name) {
  const s = String(name ?? "").trim();
  if (!s) return null;
  return HISTORICAL_ROUTES.find((r) => r.id === s || r.name === s || r.re.test(s)) ?? null;
}

/**
 * 解いた節（{ ...節, lat, lng, station:{name,lat,lng}, highlights:[{id,name}] }）を GeoJSON にします（純関数）。
 * 宿場ごとの Point と、宿場を順に結んだ LineString（道のりの形ではなく、宿場の順番を示す線）。
 */
export function toGeoJSON(route, nodes) {
  const r6 = (x) => Math.round(x * 1e6) / 1e6;
  const points = nodes.map((n) => ({
    type: "Feature",
    geometry: { type: "Point", coordinates: [r6(n.lng), r6(n.lat)] },
    properties: {
      n: n.n, name: n.name, km: n.km,
      anchor: n.anchor?.station ? "station" : n.anchor?.spot ? "spot" : "approx",
      ...(n.anchor?.approx ? { approx: true } : {}),
      ...(n.proxy || n.anchor?.proxy ? { proxy: true } : {}),
      ...(n.pass ? { pass: n.pass } : {}),
      station: n.station ? { name: n.station.name, lat: r6(n.station.lat), lng: r6(n.station.lng) } : null,
      highlights: (n.highlights ?? []).slice(0, 3).map((h) => ({ id: h.id, name: h.name })),
    },
  }));
  return {
    type: "FeatureCollection",
    name: route.id,
    properties: {
      id: route.id, name: route.name, from: route.from, to: route.to,
      totalKm: nodes.at(-1)?.km ?? null, stations: nodes.length,
      source: "位置: 国土数値情報（鉄道 N02・2008年度）の駅と旅さきの収録スポット、駅も収録も無い宿場はおおよその位置",
    },
    features: [
      ...points,
      {
        type: "Feature",
        geometry: { type: "LineString", coordinates: points.map((p) => p.geometry.coordinates) },
        properties: { kind: "order", note: "宿場を順に結んだ線（街道の道のりの形ではありません）" },
      },
    ],
  };
}

/** 現代の交通での目安（純関数）。 */
export function modernSummary(route) {
  const totalKm = route.stations.at(-1)?.km ?? null;
  if (!totalKm) return null;
  return {
    totalKm,
    edoDays: route.edoDays,
    walkDays: Math.ceil(totalKm / WALK_KM_PER_DAY),
    walkKmPerDay: WALK_KM_PER_DAY,
    railDays: { min: 1, recommended: 3, max: 14, note: "鉄道と徒歩で宿場を選んでたどる（tabisaki route tokaido --days=N。3日で13か所ほど）" },
    sections: route.sections.map((s) => ({
      from: route.stations[s.from]?.name, to: route.stations[s.to]?.name, modern: s.modern, note: s.note,
    })),
  };
}

/** GeoJSON の宿場（Point）だけを、節の番号の順で返します。 */
export function stationsOf(routeId, geo = HISTORICAL_GEO) {
  const fc = geo?.[routeId];
  if (!fc) return [];
  return fc.features.filter((f) => f.geometry.type === "Point")
    .map((f) => ({ ...f.properties, lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] }))
    .sort((a, b) => a.n - b.n);
}

/**
 * 研究エージェントの道具（search_historical_route）が返す形（純関数）。
 * 宿場（位置つき）と、現代の交通の目安。街道が見つからなければ null。
 */
export function describeHistoricalRoute(name, geo = HISTORICAL_GEO) {
  const route = findHistoricalRoute(name);
  if (!route) return null;
  if (route.status !== "ready") {
    return { id: route.id, name: route.name, status: route.status, stations: [], modern: null,
      note: "宿場のデータはまだありません（沿う街だけ答えます）" };
  }
  const stations = stationsOf(route.id, geo).map((s) => ({
    n: s.n, name: s.name, km: s.km, lat: s.lat, lng: s.lng,
    station: s.station?.name ?? null, ...(s.approx ? { approx: true } : {}), ...(s.proxy ? { proxy: true } : {}),
    ...(s.pass ? { pass: s.pass } : {}), highlights: (s.highlights ?? []).map((h) => h.name),
  }));
  return { id: route.id, name: route.name, status: route.status, from: route.from, to: route.to, stations, modern: modernSummary(route) };
}
