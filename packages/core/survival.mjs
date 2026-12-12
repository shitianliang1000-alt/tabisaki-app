// 秘境「生還」保証つき・最長片道 ＆ 東海道タイムスリップ縦断（Node 側。docs/survival-journeys.md）
//
//   tokaidoCompressed … 東海道五十三次の宿場を錨にして、現代の鉄道と徒歩で N 日に圧縮した旅程
//   surviveStopover   … 最長片道切符の経路で、ある駅に途中下車して N 分滞在したあと、
//                        その日のうちに宿のある町まで生還できるか
//
// 時刻表（GTFS-JP）を渡せば、接続スキャン（packages/core/src/csa.js）で厳密に判定します。
// 渡さなければ「目安ダイヤ」（運転間隔と表定速度の仮定）で判定し、そう明記します。

import { readFile } from "node:fs/promises";
import path from "node:path";
import { loadGapData } from "./gap.mjs";
import { buildSpatialIndex, walkMinutes } from "./src/gap.js";
import { estimateMinutes, haversineKm } from "./src/feasibility.js";
import { TOKAIDO, compressJourney, highlightScore } from "./src/tokaido.js";
import { connectionsFromGtfs, parseCsv, survive, maxStay, journeyTo } from "./src/csa.js";

const norm = (s) => String(s ?? "").normalize("NFKC").replace(/\s+/g, "").replace(/駅$/, "");

/** 名前の同じ駅のうち、hint にいちばん近いもの。 */
function nearestNamed(stations, name, hint) {
  const list = stations.filter((s) => norm(s.name) === norm(name));
  if (!list.length) return null;
  if (!hint) return list[0];
  return list.reduce((a, b) => (haversineKm(a, hint) <= haversineKm(b, hint) ? a : b));
}

/** 点のいちばん近くの駅。 */
function nearestStation(stations, p) {
  let best = null; let bd = Infinity;
  for (const s of stations) {
    const d = haversineKm(s, p);
    if (d < bd) { bd = d; best = s; }
  }
  return best;
}

/** 東海道の宿場を、座標・最寄り駅・見どころつきに解きます。 */
export async function resolveTokaido({ root } = {}) {
  const data = await loadGapData(root);
  let prev = null;
  const nodes = [];
  for (const n of TOKAIDO) {
    let at = null;
    const a = n.anchor;
    if (a.station) at = nearestNamed(data.stations, a.station, prev ?? a.near);
    else if (a.spot) {
      const cands = data.spots.filter((s) => s.name === a.spot);
      const hint = prev ?? a.near;
      at = cands.length ? (hint ? cands.reduce((x, y) => (haversineKm(x, hint) <= haversineKm(y, hint) ? x : y)) : cands[0]) : null;
    } else if (a.at) at = a.at;
    if (!at) throw new Error(`${n.name} の位置が引けません（${JSON.stringify(a)}）`);
    const point = { lat: at.lat, lng: at.lng };
    const station = a.station ? { name: at.name, lat: at.lat, lng: at.lng } : nearestStation(data.stations, point);
    // 駅から歩ける距離（1.5km 以内）なら徒歩、それより遠ければバス・タクシーの目安。
    const accessMin = a.station ? 0 : haversineKm(point, station) <= 1.5 ? walkMinutes(point, station) : estimateMinutes(point, station);
    const highlights = data.index.within(point, 1.2)
      .map((s) => ({ id: s.id, name: s.name, category: s.category, score: highlightScore(s) }))
      .filter((h) => h.score > 0)
      .sort((x, y) => y.score - x.score)
      .slice(0, 5);
    nodes.push({ ...n, lat: point.lat, lng: point.lng, station, accessMin, highlights });
    prev = point;
  }
  return nodes;
}

const clock = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(Math.round(m % 60)).padStart(2, "0")}`;

/**
 * 東海道を days 日に圧縮した一筆書きの旅程。
 * @param {{days?:number, stayMin?:number, dayStart?:string, dayEnd?:string}} opts
 */
export async function tokaidoCompressed({ days = 3, stayMin = 60, dayStart = "09:00", dayEnd = "18:30", root } = {}) {
  const nodes = await resolveTokaido({ root });
  const toMin = (s) => { const [h, m] = String(s).split(":").map(Number); return h * 60 + m; };
  // 宿場の駅どうしの移動は、距離からの目安（在来線と乗り換え・待ちを含む）です。
  const travel = (a, b) => estimateMinutes(a.station, b.station);
  const plan = compressJourney(nodes, { days, travel, stayMin, dayStart: toMin(dayStart), dayEnd: toMin(dayEnd) });
  if (!plan) throw Object.assign(new Error(`${days}日では、日本橋から三条大橋まで1日の時間内にたどれません。日数を増やしてください`), { code: "infeasible" });
  for (const d of plan.days) for (const s of d.stops) { s.arriveAt = clock(s.arrive); s.leaveAt = clock(s.leave); }
  return {
    title: `東海道五十三次を${days}日で（${days > 1 ? `${days - 1}泊${days}日` : "日帰り"}）`,
    totalKm: TOKAIDO.at(-1).km, historicalDays: 14,
    ...plan,
    approximations: [
      "宿場の駅どうしの移動時間は、距離からの目安です（実際の時刻表ではありません）",
      "鞠子・日坂・白須賀・土山はおおよその位置、石薬師・庄野は近くの駅で代えています",
      "見どころは宿場から1.2km 以内の収録スポット（本陣跡・関所・一里塚・寺社・城など）です",
    ],
  };
}

// --- 最長片道切符で、途中下車して生還できるか -----------------------------------

let lodgingCache = null;
/** 泊まれる駅（収録の地域の玄関口になっている駅）の位置。名前だけでは全国の同名の駅と取り違えるので、位置で持ちます。 */
export async function lodgingIndex({ root } = {}) {
  if (lodgingCache) return lodgingCache;
  const data = await loadGapData(root);
  const regions = JSON.parse(await readFile(path.join(data.root, "kb", "regions.json"), "utf8")).regions ?? [];
  lodgingCache = buildSpatialIndex(regions.filter((r) => Number.isFinite(r.stationLat))
    .map((r) => ({ name: norm(r.station), lat: r.stationLat, lng: r.stationLng, region: r.name })));
  return lodgingCache;
}

/** 経路の駅の名前を、ひとつ前の駅にいちばん近い同名の駅として座標にします。 */
export function locateRoute(names, stations) {
  const out = [];
  for (let i = 0; i < names.length; i++) {
    const cands = stations.filter((s) => norm(s.name) === norm(names[i]));
    if (!cands.length) { out.push(null); continue; }
    let hint = out.slice().reverse().find(Boolean);
    if (!hint && i + 1 < names.length) {
      // 最初の駅は、次の駅の候補にいちばん近いもの。
      const nexts = stations.filter((s) => norm(s.name) === norm(names[i + 1]));
      let best = null; let bd = Infinity;
      for (const a of cands) for (const b of nexts) { const d = haversineKm(a, b); if (d < bd) { bd = d; best = a; } }
      hint = best;
    }
    out.push(hint ? cands.reduce((a, b) => (haversineKm(a, hint) <= haversineKm(b, hint) ? a : b)) : cands[0]);
  }
  return out;
}

/** GTFS のフォルダ（stops.txt ほか）から、その日の接続を読みます。 */
export async function loadGtfsConnections(dir, ymd) {
  const read = async (f, optional = false) => {
    try { return parseCsv(await readFile(path.join(dir, f), "utf8")); } catch (e) { if (optional) return []; throw e; }
  };
  return connectionsFromGtfs({
    stops: await read("stops.txt"), trips: await read("trips.txt"), stopTimes: await read("stop_times.txt"),
    calendar: await read("calendar.txt", true), calendarDates: await read("calendar_dates.txt", true),
  }, ymd.replace(/-/g, ""));
}

/**
 * 目安ダイヤ: 経路の駅を、運転間隔 headwayMin・表定速度 speedKmh の各駅停車が走っているとみなした接続。
 * 始発 firstMin・終発 lastMin。途中下車の駅から先だけを作ります。
 */
export function nominalConnections(route, { headwayMin = 90, speedKmh = 40, firstMin = 330, lastMin = 1380 } = {}) {
  const out = [];
  const cum = [0];
  for (let i = 1; i < route.length; i++) cum.push(cum[i - 1] + route[i].km);
  let k = 0;
  for (let t0 = firstMin; t0 <= lastMin; t0 += headwayMin, k++) {
    for (let i = 0; i + 1 < route.length; i++) {
      const dep = t0 + (cum[i] / speedKmh) * 60;
      const arr = t0 + (cum[i + 1] / speedKmh) * 60;
      out.push({ trip: `n${k}`, from: route[i].name, to: route[i + 1].name, dep, arr });
    }
  }
  return out.sort((a, b) => a.dep - b.dep);
}

/**
 * 最長片道切符の経路の上で、stop で途中下車して stayMin 滞在したあと、その日のうちに
 * 宿のある駅へ着けるか。
 *
 * @param {object} req
 * @param {{stations: string[], legs: {line, from, to, km}[]}} req.ticket  createLongestTicketSolver の答え
 * @param {string} req.stop  途中下車する駅
 * @param {string} req.arrive  その駅に着く時刻 "HH:MM"
 * @param {number} req.stayMin
 * @param {object[]} [req.connections]  GTFS から作った接続（あれば厳密に判定）
 */
export async function surviveStopover({ ticket, stop, arrive, stayMin, connections = null, deadline = "23:59",
  headwayMin = 90, speedKmh = 40, lodging = null, root } = {}) {
  const stations = ticket.stations ?? [];
  const at = stations.findIndex((s) => norm(s) === norm(stop));
  if (at < 0) throw Object.assign(new Error(`「${stop}」はこの経路の上にありません`), { code: "invalid_input" });
  // 駅間の営業キロ（線ごとの区間を、駅の数で割って均します）。
  const kmOf = new Map();
  for (const l of ticket.legs ?? []) {
    const a = stations.indexOf(l.from); const b = stations.indexOf(l.to);
    if (a >= 0 && b > a) for (let i = a + 1; i <= b; i++) kmOf.set(i, l.km / (b - a));
  }
  const route = stations.slice(at).map((name, i) => ({ name: norm(name), km: i === 0 ? 0 : (kmOf.get(at + i) ?? 3) }));
  let lodge = lodging;
  if (!lodge) {
    const data = await loadGapData(root);
    const idx = await lodgingIndex({ root });
    const pts = locateRoute(stations.slice(Math.max(0, at - 1)), data.stations).slice(at > 0 ? 1 : 0);
    lodge = new Set(route.filter((r, i) => pts[i] && idx.within(pts[i], 2).length).map((r) => r.name));
  }
  const toMin = (s) => { const [h, m] = String(s).split(":").map(Number); return h * 60 + m; };
  const exact = Array.isArray(connections) && connections.length > 0;
  const conns = exact ? connections.map((c) => ({ ...c, from: norm(c.from), to: norm(c.to) }))
    : nominalConnections(route, { headwayMin, speedKmh });
  const req = { connections: conns, stop: norm(stop), arriveMin: toMin(arrive), stayMin, lodging: [...lodge], deadlineMin: toMin(deadline) };
  const r = survive(req);
  const longest = maxStay(req);
  return {
    stop: norm(stop), arrive, stayMin, deadline, mode: exact ? "timetable" : "nominal",
    ok: r.ok, departAt: clock(r.departMin), reach: r.reach ? { station: r.reach.stop, at: clock(r.reach.arr) } : null,
    legs: (r.legs ?? []).map((l) => ({ from: l.from, to: l.to, dep: clock(l.dep), arr: clock(l.arr), trip: l.trip })),
    maxStayMin: longest,
    note: exact ? "時刻表（GTFS）で、乗り継ぎ3分として判定しました。"
      : `時刻表が無いので、目安ダイヤ（${headwayMin}分おきの各駅停車・表定${speedKmh}km/h・始発5:30・終発23:00）で判定しました。ローカル線は1日数本のことがあるので、実際の時刻表（--timetable）で確かめてください。`,
  };
}

export { journeyTo };
