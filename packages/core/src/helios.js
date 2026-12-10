// 太陽光・標高・順光ルーティング（Helios Optical Routing。docs/helios.md）。
//
// 絶景や名所に着いた時刻がド逆光や日没後だった、を防ぎます。
//
//   1. 太陽の位置 … 緯度・経度・時刻から、太陽の方位角と高度を計算します（外部 API なし）。
//                  NOAA の太陽位置の式（Spencer の級数）に大気差の補正を足したもので、
//                  誤差は 0.1° 程度です。NREL の SPA（0.0003°）ほどの精度は要りません。
//   2. 稜線の遮り … その方角の地平線の高さ（仰角）より太陽が低ければ、日は当たりません。
//                  標高データ（DEM）を渡せば、方位ごとに数点を測って仰角を出します。
//                  渡さなければ平らな地平線（0°）とみなします（ロードマップ APP1-51 で
//                  OSM PBF / 国土地理院の DEM を入れたら差し替えます）。
//   3. 順光の窓   … カメラの向き（近づく方角から被写体へ）と太陽の方位から、順光・斜光・
//                  逆光を判定し、その日の「光の窓」を出します。
//   4. 光の窓つき最適化 … 1日の立ち寄りの順番を並べ替え、営業時間と帰りの時刻を守ったまま、
//                  写りのよい光で着く回り方を探します。

import { estimateMinutes, haversineKm } from "./feasibility.js";
import { openDuring, dayOf, clock } from "./gap.js";

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;
const MIN = 60000;
const JST = 9 * 3600000;

/**
 * 太陽の方位角（北から時計回り、度）と高度（度。大気差の補正込み）。
 * @param {Date|string|number} date
 */
export function solarPosition(date, lat, lng) {
  const d = new Date(date);
  const start = Date.UTC(d.getUTCFullYear(), 0, 1);
  const dayOfYear = Math.floor((d.getTime() - start) / 86400000) + 1;
  const hour = d.getUTCHours() + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600;
  const gamma = (2 * Math.PI / 365) * (dayOfYear - 1 + (hour - 12) / 24);
  const eqTime = 229.18 * (0.000075 + 0.001868 * Math.cos(gamma) - 0.032077 * Math.sin(gamma)
    - 0.014615 * Math.cos(2 * gamma) - 0.040849 * Math.sin(2 * gamma));
  const decl = 0.006918 - 0.399912 * Math.cos(gamma) + 0.070257 * Math.sin(gamma)
    - 0.006758 * Math.cos(2 * gamma) + 0.000907 * Math.sin(2 * gamma)
    - 0.002697 * Math.cos(3 * gamma) + 0.00148 * Math.sin(3 * gamma);
  const trueSolarMin = hour * 60 + eqTime + 4 * lng;
  const ha = (trueSolarMin / 4 - 180) * RAD;
  const latR = lat * RAD;
  const cosZ = Math.sin(latR) * Math.sin(decl) + Math.cos(latR) * Math.cos(decl) * Math.cos(ha);
  const zenith = Math.acos(Math.max(-1, Math.min(1, cosZ)));
  let azimuth = Math.atan2(Math.sin(ha), Math.cos(ha) * Math.sin(latR) - Math.tan(decl) * Math.cos(latR)) * DEG + 180;
  azimuth = ((azimuth % 360) + 360) % 360;
  const geometric = 90 - zenith * DEG;
  // 大気差（Bennett の式）。地平線近くで太陽は 0.5° ほど持ち上がって見えます。
  const refraction = geometric > -1 ? 1.02 / Math.tan((geometric + 10.3 / (geometric + 5.11)) * RAD) / 60 : 0;
  return { azimuth, altitude: geometric + refraction };
}

/** a から b への方位（北から時計回り、度）。 */
export function bearing(a, b) {
  const p1 = a.lat * RAD; const p2 = b.lat * RAD; const dl = (b.lng - a.lng) * RAD;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return ((Math.atan2(y, x) * DEG) + 360) % 360;
}

/** 2つの方位の差（0〜180°）。 */
export const angleDiff = (a, b) => { const d = Math.abs(((a - b) % 360 + 540) % 360 - 180); return d; };

/** 点 p から方位 az に km 進んだ点。 */
function destination(p, az, km) {
  const R = 6371; const dr = km / R; const th = az * RAD; const p1 = p.lat * RAD; const l1 = p.lng * RAD;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(dr) + Math.cos(p1) * Math.sin(dr) * Math.cos(th));
  const l2 = l1 + Math.atan2(Math.sin(th) * Math.sin(dr) * Math.cos(p1), Math.cos(dr) - Math.sin(p1) * Math.sin(p2));
  return { lat: p2 * DEG, lng: l2 * DEG };
}

const SAMPLE_KM = [0.3, 0.6, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 20];

/**
 * その方角の地平線の仰角（度）。
 *   spot.horizon（36個。北から10°ごと）があれば、それを補間します。
 *   dem（(lat,lng) → 標高 m）を渡せば、方位に沿って測ります（地球の丸みと大気差 0.13 込み）。
 *   どちらも無ければ 0°。
 */
export function horizonAngle(spot, az, { dem = null, eyeM = 1.6 } = {}) {
  if (Array.isArray(spot?.horizon) && spot.horizon.length === 36) {
    const x = (((az % 360) + 360) % 360) / 10;
    const i = Math.floor(x) % 36; const j = (i + 1) % 36; const f = x - Math.floor(x);
    return spot.horizon[i] * (1 - f) + spot.horizon[j] * f;
  }
  if (typeof dem !== "function") return 0;
  const h0 = (dem(spot.lat, spot.lng) ?? 0) + eyeM;
  let best = -90;
  for (const km of SAMPLE_KM) {
    const p = destination(spot, az, km);
    const h = dem(p.lat, p.lng);
    if (!Number.isFinite(h)) continue;
    const drop = (km * 1000) ** 2 / (2 * 6371000) * (1 - 0.13);
    best = Math.max(best, Math.atan2(h - h0 - drop, km * 1000) * DEG);
  }
  return best === -90 ? 0 : best;
}

// --- 光の質 -----------------------------------------------------------------

/** 光で写りが変わる度合い（屋内は0）。 */
const PHOTO_WEIGHT = {
  城: 1, 寺院: 0.8, 神社: 0.8, 建築: 0.8, 庭園: 0.9, 町並み: 0.8, 史跡: 0.6, 世界遺産: 0.9,
  展望台: 1, 山: 1, 丘: 0.9, 高原: 0.9, 岬: 1, 海岸: 1, 湖: 1, 灯台: 0.9, 滝: 0.7, 渓谷: 0.8,
  橋: 0.9, 公園: 0.6, 名勝: 0.9, 観光名所: 0.5, 商店街: 0.3, ダム: 0.6, 海水浴場: 0.8, 島: 0.8,
};
/** 景色そのものが被写体の分類（夕景・朝景のシルエットが主役）。 */
const LANDSCAPE = new Set(["展望台", "山", "丘", "高原", "岬", "海岸", "湖", "灯台", "海水浴場", "島", "名勝"]);

export const photoWeight = (spot) => PHOTO_WEIGHT[spot?.category] ?? 0;
export const isLandscape = (spot) => LANDSCAPE.has(spot?.category) || /展望|夕日|夕陽|日の出|岬/.test(spot?.name ?? "");

/**
 * その時刻の光。
 * @param {object} spot
 * @param {Date} time
 * @param {{cameraBearing?: number, dem?: Function}} [opts] cameraBearing は撮る向き（被写体を見る方位）
 * @returns {{score:number, kind:string, azimuth:number, altitude:number, horizon:number}}
 */
export function lightAt(spot, time, { cameraBearing = null, dem = null } = {}) {
  const { azimuth, altitude } = solarPosition(time, spot.lat, spot.lng);
  const horizon = horizonAngle(spot, azimuth, { dem });
  const above = altitude - horizon;
  const base = { azimuth, altitude, horizon };
  if (altitude < -6) return { ...base, score: 0, kind: "夜" };
  if (isLandscape(spot)) {
    // 景色は、太陽が稜線・水平線の近く（-2〜8°）にいるときがいちばん劇的です。
    if (above <= 8 && altitude >= -4) return { ...base, score: 1, kind: altitude > 0 && azimuth < 180 ? "朝景" : "夕景" };
    if (above < -2) return { ...base, score: 0.35, kind: "日陰（稜線の向こう）" };
    return { ...base, score: altitude <= 30 ? 0.75 : 0.55, kind: "日中" };
  }
  if (above <= 0) return { ...base, score: altitude < 0 ? 0.15 : 0.3, kind: altitude < 0 ? "薄明" : "日陰（稜線の向こう）" };
  const bearingTo = Number.isFinite(cameraBearing) ? cameraBearing : null;
  // 高さの質: 10〜45° がよく、真上に近いと影が硬く、低すぎると暗い。
  const altQ = above < 10 ? 0.8 : altitude <= 45 ? 1 : 0.7;
  if (bearingTo === null) return { ...base, score: 0.6 * altQ + 0.2, kind: "向き不明" };
  // 順光: 太陽がカメラの真後ろ（被写体を見る方位 + 180°）。
  const d = angleDiff(azimuth, (bearingTo + 180) % 360);
  const front = (1 + Math.cos(d * RAD)) / 2;
  const kind = d <= 60 ? "順光" : d <= 120 ? "斜光" : "逆光";
  return { ...base, score: 0.6 * front + 0.4 * altQ * (d <= 120 ? 1 : 0.5), kind };
}

const pad = (n) => String(n).padStart(2, "0");
/** JST の YYYY-MM-DD と、その日の分からの Date。 */
export const jstDay = (date) => new Date(new Date(date).getTime() + JST).toISOString().slice(0, 10);
const atJst = (day, min) => new Date(Date.parse(`${day}T00:00:00+09:00`) + min * MIN);
const jstMin = (date) => { const t = new Date(new Date(date).getTime() + JST); return t.getUTCHours() * 60 + t.getUTCMinutes(); };

/**
 * その日の光の窓。
 * @returns {{day:string, sunrise:string|null, sunset:string|null, effectiveSunset:string|null,
 *            frontLit:Array<{from:string,to:string}>, golden:Array<{from:string,to:string}>, silhouette:string|null}}
 */
export function lightWindows(spot, day, { cameraBearing = null, dem = null, stepMin = 5 } = {}) {
  const frontLit = []; const golden = [];
  let sunrise = null; let sunset = null; let effSet = null; let prevAlt = null; let prevAbove = null;
  let open = null; let gOpen = null;
  for (let m = 240; m <= 1260; m += stepMin) {
    const t = atJst(day, m);
    const l = lightAt(spot, t, { cameraBearing, dem });
    if (prevAlt !== null && prevAlt < 0 && l.altitude >= 0 && sunrise === null) sunrise = m;
    if (prevAlt !== null && prevAlt >= 0 && l.altitude < 0) sunset = m;
    const above = l.altitude - l.horizon;
    if (prevAbove !== null && prevAbove > 0 && above <= 0 && l.altitude > -1) effSet = m;
    prevAlt = l.altitude; prevAbove = above;
    const isFront = l.kind === "順光" && l.score >= 0.7;
    if (isFront && open === null) open = m;
    if (!isFront && open !== null) { frontLit.push({ from: clock(open), to: clock(m) }); open = null; }
    const isGolden = l.altitude >= -4 && above <= 8 && l.altitude < 12;
    if (isGolden && gOpen === null) gOpen = m;
    if (!isGolden && gOpen !== null) { golden.push({ from: clock(gOpen), to: clock(m) }); gOpen = null; }
  }
  if (open !== null) frontLit.push({ from: clock(open), to: "21:00" });
  if (gOpen !== null) golden.push({ from: clock(gOpen), to: "21:00" });
  return {
    day, sunrise: sunrise === null ? null : clock(sunrise), sunset: sunset === null ? null : clock(sunset),
    /** 稜線に日が隠れる時刻（平らな地平線なら日の入りと同じ）。シルエットの撮りどき。 */
    effectiveSunset: effSet === null ? null : clock(effSet),
    silhouette: effSet === null ? (sunset === null ? null : clock(sunset - 5)) : clock(effSet - 5),
    frontLit, golden,
  };
}

// --- 光の窓つきの並べ替え -----------------------------------------------------

const MAX_BRUTE = 8;

function permutations(n) {
  const out = [];
  const a = [...Array(n).keys()];
  const rec = (k) => {
    if (k === n) { out.push(a.slice()); return; }
    for (let i = k; i < n; i++) { [a[k], a[i]] = [a[i], a[k]]; rec(k + 1); [a[k], a[i]] = [a[i], a[k]]; }
  };
  rec(0);
  return out;
}

/**
 * 並びを1つ組み立て、時刻・営業時間・光の点を数えます。成り立たなければ null。
 */
/** 午後、太陽が稜線・水平線から 8° 以下に下がる時刻（ms）。その日に無ければ null。 */
function afternoonGolden(spot, day, dem) {
  for (let m = 12 * 60; m <= 20 * 60; m += 5) {
    const tt = atJst(day, m);
    const { azimuth, altitude } = solarPosition(tt, spot.lat, spot.lng);
    if (altitude - horizonAngle(spot, azimuth, { dem }) <= 8) return tt.getTime();
  }
  return null;
}

function schedule(order, ctx) {
  const { spots, meal, origin, startMs, home, homeLegMin, lastOrig, deadlineMs, day, dem } = ctx;
  let t = startMs;
  let at = origin;
  let travel = 0;
  let score = 0;
  let mealDone = !meal;
  const rows = [];
  const putMeal = () => { rows.push({ kind: "meal", title: meal.title, start: new Date(t), end: new Date(t + meal.min * MIN) }); t += meal.min * MIN; mealDone = true; };
  const backFrom = (p) => (home ? Math.max(5, homeLegMin + estimateMinutes(p, home) - estimateMinutes(lastOrig, home)) : 0);
  for (let pos = 0; pos < order.length; pos++) {
    const s = spots[order[pos]];
    if (!mealDone && jstMin(t) >= 11 * 60 + 30) putMeal();
    const leg = estimateMinutes(at, s.place);
    travel += leg;
    rows.push({ kind: "transit", title: `${s.place.name}へ移動`, start: new Date(t), end: new Date(t + leg * MIN) });
    t += leg * MIN;
    // 最後に景色を見るなら、帰りに間に合う範囲で夕景の時刻まで待ちます（自由時間をそこへ回す）。
    if (pos === order.length - 1 && isLandscape(s.place)) {
      const golden = afternoonGolden(s.place, day, dem);
      const latest = deadlineMs - (s.min + backFrom(s.place) + (mealDone ? 0 : meal.min)) * MIN;
      const wait = Math.min(golden ?? t, latest);
      if (wait > t) { rows.push({ kind: "free", title: "夕景を待つ", start: new Date(t), end: new Date(wait) }); t = wait; }
    }
    const arrive = jstMin(t);
    if (!openDuring(s.place, dayOf(day), arrive, arrive + s.min).ok) return null;
    const cam = Number.isFinite(s.place.viewBearing) ? s.place.viewBearing : bearing(at, s.place);
    const light = lightAt(s.place, new Date(t + s.min * MIN / 2), { cameraBearing: cam, dem });
    score += photoWeight(s.place) * light.score;
    rows.push({ kind: "spot", title: s.place.name, spotId: s.item.spotId ?? s.place.id ?? null, start: new Date(t), end: new Date(t + s.min * MIN),
      light: { kind: light.kind, score: Math.round(light.score * 100) / 100, azimuth: Math.round(light.azimuth), altitude: Math.round(light.altitude * 10) / 10 } });
    t += s.min * MIN;
    at = s.place;
  }
  if (!mealDone) putMeal();
  // 帰りの移動は、元の長さを最後の立ち寄りの違いぶんだけ直します。
  const back = backFrom(at);
  if (home) rows.push({ kind: "transit", title: `${home.name ?? "帰り"}へ`, start: new Date(t), end: new Date(t + back * MIN) });
  t += back * MIN;
  if (t > deadlineMs) return null;
  return { order, rows, score, travel, returnMs: t };
}

/**
 * 1日ぶんの立ち寄りを、光がよくなる順に並べ替えます。成り立つ並びが元より良くなければ元のまま。
 * @param {object} itinerary core.plan の itinerary
 * @param {{arriveBy: Date|string}} request
 */
export function optimizeLight(itinerary, request, { dem = null, travelWeight = 0.004, minGain = 0.15 } = {}) {
  const deadlineAll = new Date(request.arriveBy).getTime();
  const days = (itinerary.days ?? []).map((d, di) => {
    const items = d.items ?? [];
    const first = items.findIndex((x) => x.kind === "spot");
    let last = -1; items.forEach((x, i) => { if (x.kind === "spot") last = i; });
    if (first < 0) return { day: di + 1, changed: false, reason: "立ち寄りがありません" };
    const spots = items.slice(first, last + 1).filter((x) => x.kind === "spot" && x.place && Number.isFinite(x.place.lat))
      .map((item) => ({ item, place: item.place, min: Math.round((new Date(item.end) - new Date(item.start)) / MIN) }));
    const mealItem = items.slice(first, last + 1).find((x) => x.kind === "meal");
    const meal = mealItem ? { title: mealItem.title, min: Math.round((new Date(mealItem.end) - new Date(mealItem.start)) / MIN) } : null;
    const inbound = items[first - 1];
    const origin = inbound?.kind === "transit" && inbound.from && Number.isFinite(inbound.from.lat) ? inbound.from : spots[0].place;
    const startMs = inbound?.kind === "transit" ? new Date(inbound.start).getTime() : new Date(spots[0].item.start).getTime();
    const homeLeg = items.slice(last + 1).reverse().find((x) => x.kind === "transit");
    const home = homeLeg?.to && Number.isFinite(homeLeg.to.lat) ? homeLeg.to : null;
    const homeLegMin = homeLeg ? Math.round((new Date(homeLeg.end) - new Date(homeLeg.start)) / MIN) : 0;
    const isLastDay = di === itinerary.days.length - 1;
    const deadlineMs = isLastDay ? deadlineAll : (homeLeg ? new Date(homeLeg.end).getTime() + 90 * MIN : deadlineAll);
    const ctx = { spots, meal, origin, startMs, home, homeLegMin, lastOrig: spots[spots.length - 1].place, deadlineMs, day: jstDay(spots[0].item.start), dem };
    const baseOrder = spots.map((_, i) => i);
    const base = schedule(baseOrder, ctx);
    const value = (s) => s.score - travelWeight * s.travel;
    let best = base;
    const consider = (order) => {
      const s = schedule(order, ctx);
      if (s && (!best || value(s) > value(best) + 1e-9)) best = s;
    };
    if (spots.length <= MAX_BRUTE) for (const p of permutations(spots.length)) consider(p);
    else {
      // 多いときは、隣どうしの入れ替えで良くなるあいだ続けます。
      let improved = true; let cur = baseOrder.slice();
      while (improved) {
        improved = false;
        for (let i = 0; i + 1 < cur.length; i++) {
          const next = cur.slice(); [next[i], next[i + 1]] = [next[i + 1], next[i]];
          const before = best; consider(next);
          if (best !== before) { cur = next; improved = true; }
        }
      }
    }
    // わずかな違いで順番を入れ替えると、かえって迷わせます。光の点が minGain 以上よくなるときだけ。
    if (best && base && best !== base && value(best) - value(base) < minGain) best = base;
    const changed = Boolean(best && base && best !== base && best.order.some((v, i) => v !== i));
    return {
      day: di + 1, date: ctx.day, changed,
      before: base ? { score: round(base.score), travelMin: base.travel, rows: base.rows } : null,
      after: best ? { score: round(best.score), travelMin: best.travel, rows: best.rows } : null,
      reason: !best ? "元の順番でも、並べ替えても、営業時間か帰りの時刻を守れません" : changed ? null : "元の順番がいちばんよい光です",
    };
  });
  return {
    days,
    approximations: [
      "太陽の位置は NOAA の式（誤差 0.1° 程度）",
      dem ? "稜線の遮りは渡された標高データで測りました" : "標高データが無いので、地平線は平ら（0°）とみなしています",
      "撮る向きは、ひとつ前の場所から被写体へ向かう方位（収録に viewBearing があればそれ）",
      "並べ替えたあとの移動の時間は、距離からの目安です",
    ],
  };
}

const round = (x) => Math.round(x * 100) / 100;
const hmJ = (d) => { const t = new Date(new Date(d).getTime() + JST); return `${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}`; };

/** 端末向けの文。 */
export function formatLight(r) {
  const out = [];
  for (const d of r.days) {
    out.push(`${d.day}日目${d.date ? `（${d.date}）` : ""}`);
    if (!d.after) { out.push(`  ${d.reason}`); continue; }
    const show = (label, plan) => {
      out.push(`  ${label}（光の点 ${plan.score.toFixed(2)}・移動 ${plan.travelMin}分）`);
      for (const x of plan.rows.filter((y) => y.kind === "spot")) out.push(`    ${hmJ(x.start)} ${x.title} — ${x.light.kind}（太陽 方位${x.light.azimuth}°・高さ${x.light.altitude}°）`);
    };
    if (d.changed) { show("元の順番", d.before); show("光で並べ替えた順番", d.after); } else { show("元の順番のまま", d.after); out.push(`  ${d.reason}`); }
  }
  out.push("");
  out.push(`目安: ${r.approximations.join("。")}。`);
  return out.join("\n") + "\n";
}
