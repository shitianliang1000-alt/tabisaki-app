// 隙間時間レーダー（Gap-Time Radar）。
//
// 「次の列車まであと43分」のような中途半端な空き時間に、**歩いて往復して、
// 乗り遅れずに戻ってこられる**立ち寄り先を、収録の全スポットから選びます。
//
// 普通の「近くのスポット」は直線距離で並べるだけです。ここでは、次の不等式を
// 満たすものだけを残します（docs/gap-radar.md）。
//
//     残り時間 T ≥ 往路の徒歩 + 最小滞在 + 復路の徒歩 + 乗車の余裕
//
// 計算は手元だけで終わります（通信なし・API キー不要）。
//
// いまの近似（データが揃ったら差し替える場所）
// ------------------------------------------
//   ・徒歩の時間 … 直線距離 × 道のり係数 1.3 ÷ 時速 4.2km。
//                  OSM の歩道グラフ（ロードマップ APP1-51/57）が入ったら、
//                  walkMinutes を経路探索に置き換えます。
//   ・発車時刻   … 「残り何分か」を人が入れます。GTFS-JP（APP1-58）が入ったら、
//                  駅と時刻から次の発車を引いて T を決められます。
//   ・最小滞在   … 分類ごとの滞在の目安（feasibility.js）の 35%（10〜30分）。
//                  収録に minDwell があればそれを使います。
//
// 空間索引は、緯度経度を 0.01 度（約1km）の升目に分けた格子です。Geohash の
// 6桁程度の細かさで、半径数kmの探索なら周りの数十マスを見るだけで済みます。

import { genresForCategory, haversineKm, profileOf } from "./feasibility.js";
import { hoursFor, lastEntryOffsetFor } from "./hours.js";

export const GAP_DEFAULTS = Object.freeze({
  /** 歩く速さ（km/h）。feasibility.js の街なかの徒歩と同じ。 */
  walkKmh: 4.2,
  /** 直線距離に掛ける道のり係数（歩道の曲がりと信号のぶん）。 */
  detour: 1.3,
  /** 駅に戻ってから乗るまでの余裕（分）。 */
  margin: 7,
  limit: 10,
  cellDeg: 0.01,
});

export const GAP_LIMITS = Object.freeze({ minutes: [5, 600], margin: [0, 60], walkKmh: [2, 7], limit: [1, 100] });

/**
 * 短い空き時間に「ちょっと寄る」には向かない分類。
 * 島・山・スキー場・テーマパークは、着いた時点で数時間を前提にします。
 */
const NOT_FOR_GAPS = new Set(["島", "山", "登山", "高原", "スキー場", "テーマパーク", "遊園地",
  "国立公園", "国定公園", "動物園", "牧場"]);

/** 隙間時間に向く分類か。 */
export function gapFriendly(spot) {
  return !NOT_FOR_GAPS.has(spot?.category);
}

/** ジャンルの日本語名（「寺社が続いたから…」のような説明と、指定の読み取りに使います）。 */
const GENRE_LABEL = { history: "歴史", nature: "自然", sea: "水辺", art: "ミュージアム", food: "食",
  view: "眺め", onsen: "温泉", city: "街歩き" };

/** 分類のまとまり。寺院と神社は「寺社」として同じものと数えます。 */
const CATEGORY_GROUP = {
  寺院: "寺社", 神社: "寺社", 教会: "寺社",
  博物館: "ミュージアム", 美術館: "ミュージアム", 文化施設: "ミュージアム",
  公園: "公園・庭園", 庭園: "公園・庭園",
  商店街: "食・買い物", 市場: "食・買い物", 道の駅: "食・買い物", グルメ: "食・買い物", 飲食店: "食・買い物", 酒蔵: "食・買い物",
};

/** スポットの「種類のまとまり」（多様性の単位）。 */
export function diversityKey(spot) {
  return CATEGORY_GROUP[spot?.category] ?? spot?.category ?? "その他";
}

/** 指定された「もう行った種類」の語が、このスポットに当たるか。 */
export function matchesVisited(spot, visited) {
  if (!visited?.length) return false;
  const keys = new Set([spot.category, diversityKey(spot),
    ...genresForCategory(spot.category), ...genresForCategory(spot.category).map((g) => GENRE_LABEL[g])]);
  return visited.some((v) => keys.has(String(v).trim()));
}

/** 最小滞在（分）。分類の滞在の目安の 35% を 10〜30分に丸めます。 */
export function minStayFor(spot) {
  if (Number.isFinite(spot?.minDwell)) return Math.max(5, Math.round(spot.minDwell));
  const dwell = profileOf(spot).dwell;
  return Math.min(30, Math.max(10, Math.round((dwell * 0.35) / 5) * 5));
}

/** 2点間の徒歩の時間（分）。直線距離 × 道のり係数 ÷ 歩く速さ。 */
export function walkMinutes(a, b, { walkKmh = GAP_DEFAULTS.walkKmh, detour = GAP_DEFAULTS.detour } = {}) {
  const km = haversineKm(a, b) * detour;
  return Math.ceil((km / walkKmh) * 60);
}

// --- 空間索引 ---------------------------------------------------------------

/**
 * 格子の空間索引を作ります。作るのは1回、引くのは何度でも。
 * @param {Array<{lat:number,lng:number}>} spots
 */
export function buildSpatialIndex(spots, cellDeg = GAP_DEFAULTS.cellDeg) {
  const grid = new Map();
  let size = 0;
  for (const s of spots ?? []) {
    if (!Number.isFinite(s?.lat) || !Number.isFinite(s?.lng)) continue;
    const key = `${Math.floor(s.lat / cellDeg)},${Math.floor(s.lng / cellDeg)}`;
    const list = grid.get(key);
    if (list) list.push(s); else grid.set(key, [s]);
    size++;
  }
  return {
    cellDeg, size,
    /** 中心から radiusKm 以内（直線）のスポット。 */
    within(point, radiusKm) {
      const dLat = radiusKm / 111.32;
      const dLng = radiusKm / (111.32 * Math.max(0.05, Math.cos((point.lat * Math.PI) / 180)));
      const out = [];
      for (let i = Math.floor((point.lat - dLat) / cellDeg); i <= Math.floor((point.lat + dLat) / cellDeg); i++) {
        for (let j = Math.floor((point.lng - dLng) / cellDeg); j <= Math.floor((point.lng + dLng) / cellDeg); j++) {
          for (const s of grid.get(`${i},${j}`) ?? []) {
            if (haversineKm(point, s) <= radiusKm) out.push(s);
          }
        }
      }
      return out;
    },
  };
}

// --- 時刻 -------------------------------------------------------------------

const pad = (n) => String(n).padStart(2, "0");
/** 分（0時からの通し）→ "HH:MM"。24時を越えたら「翌」を付けます。 */
export function clock(min) {
  const m = Math.round(min);
  const day = Math.floor(m / 1440);
  const r = ((m % 1440) + 1440) % 1440;
  return `${day > 0 ? "翌" : ""}${pad(Math.floor(r / 60))}:${pad(r % 60)}`;
}

/** "14:10" → 850。読めなければ null。 */
export function parseClock(text) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(text ?? "").trim());
  if (!m || Number(m[1]) > 29 || Number(m[2]) > 59) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

/** "2026-12-10" → 曜日と月日が日本の日付として正しく読める Date（正午）。 */
export function dayOf(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text ?? ""));
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12));
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * その時間帯に入れて、居られるか（営業時間）。
 * @returns {{ok:boolean, reason?:string, estimated?:boolean}}
 */
export function openDuring(spot, day, arriveMin, leaveMin) {
  const h = hoursFor(spot, day);
  if (h.closed) return { ok: false, reason: h.reason };
  if (h.alwaysOpen) return { ok: true, estimated: h.estimated };
  const open = h.openHour * 60;
  const close = h.closeHour * 60;
  const lastEntryHour = spot?.hours?.lastEntry ?? spot?.lastEntry;
  const lastEntry = Number.isFinite(lastEntryHour)
    ? Math.min(close, lastEntryHour * 60)
    : close - lastEntryOffsetFor(spot?.category);
  if (arriveMin < open) return { ok: false, reason: `${clock(open)} に開きます` };
  if (arriveMin > lastEntry) return { ok: false, reason: `最終入場 ${clock(lastEntry)} に間に合いません` };
  if (leaveMin > close) return { ok: false, reason: `${clock(close)} に閉まります` };
  return { ok: true, estimated: h.estimated };
}

// --- 本体 -------------------------------------------------------------------

const TIER_QUALITY = { major: 1, known: 0.72, hidden: 0.45 };

function check(name, value, [lo, hi]) {
  if (!Number.isFinite(value) || value < lo || value > hi) {
    throw Object.assign(new Error(`${name} は ${lo}〜${hi} で指定してください`), { code: "bad_request" });
  }
}

/**
 * 空き時間で往復できる立ち寄り先を選びます。
 *
 * @param {object} req
 * @param {{lat:number,lng:number,name?:string}} req.at  いる場所（駅など）
 * @param {number} req.minutes  次に乗るまでの残り時間（分）
 * @param {Array|object} req.spots  スポットの配列か buildSpatialIndex の結果
 * @param {number} [req.margin=7]  乗車の余裕（分）
 * @param {string} [req.date]  "YYYY-MM-DD"（time といっしょに渡すと営業時間も確かめます）
 * @param {string} [req.time]  "HH:MM" いまの時刻
 * @param {string[]} [req.visited]  この旅でもう続いた種類（「寺社」「城」「歴史」など）
 * @param {boolean} [req.hidden]  穴場を先に出す
 */
export function gapRadar(req = {}) {
  const at = req.at;
  if (!at || !Number.isFinite(at.lat) || !Number.isFinite(at.lng)) {
    throw Object.assign(new Error("いる場所（at）の座標が要ります"), { code: "bad_request" });
  }
  const minutes = Number(req.minutes);
  const margin = req.margin === undefined ? GAP_DEFAULTS.margin : Number(req.margin);
  const walkKmh = req.walkKmh === undefined ? GAP_DEFAULTS.walkKmh : Number(req.walkKmh);
  const detour = req.detour === undefined ? GAP_DEFAULTS.detour : Number(req.detour);
  const limit = req.limit === undefined ? GAP_DEFAULTS.limit : Number(req.limit);
  check("残り時間（分）", minutes, GAP_LIMITS.minutes);
  check("乗車の余裕（分）", margin, GAP_LIMITS.margin);
  check("歩く速さ（km/h）", walkKmh, GAP_LIMITS.walkKmh);
  check("件数", limit, GAP_LIMITS.limit);

  const index = typeof req.spots?.within === "function" ? req.spots : buildSpatialIndex(req.spots ?? []);
  const nowMin = req.time === undefined ? null : parseClock(req.time);
  if (req.time !== undefined && nowMin === null) {
    throw Object.assign(new Error("時刻は 14:10 のように書いてください"), { code: "bad_request" });
  }
  const day = nowMin === null ? null : (dayOf(req.date) ?? dayOf(new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10)));
  const visited = (req.visited ?? []).map(String).filter(Boolean);
  const walkOpts = { walkKmh, detour };

  // 往復に使える時間の上限から、探す半径（直線）を決めます。最小滞在は10分以上なので、
  // それを引いた残りを半分にしたぶんだけ歩けます。
  const budget = minutes - margin;
  const radiusKm = Math.max(0, ((budget - 10) / 2 / 60) * walkKmh / detour);

  const rejected = { tooFar: 0, closed: 0, notForGaps: 0 };
  const fits = [];
  const seenNames = new Set();
  for (const s of radiusKm > 0 ? index.within(at, radiusKm) : []) {
    if (!gapFriendly(s)) { rejected.notForGaps++; continue; }
    const one = walkMinutes(at, s, walkOpts);
    const stay = minStayFor(s);
    const need = one + stay + one + margin;
    if (need > minutes) { rejected.tooFar++; continue; }
    // 余った時間は、滞在を延ばすのに使えます（戻りの時刻はずらしません）。
    const slack = minutes - need;
    let hours = null;
    if (nowMin !== null) {
      const arrive = nowMin + one;
      hours = openDuring(s, day, arrive, arrive + stay);
      if (!hours.ok) { rejected.closed++; continue; }
    }
    const nameKey = `${s.name}@${s.lat.toFixed(3)},${s.lng.toFixed(3)}`;
    if (seenNames.has(nameKey)) continue;
    seenNames.add(nameKey);
    const used = (one * 2 + stay) / Math.max(1, budget);
    const quality = TIER_QUALITY[s.fame_tier] ?? 0.45;
    const fit = 1 - Math.min(1, Math.abs(0.8 - used) / 0.8);
    const novel = matchesVisited(s, visited) ? 0 : 1;
    const hiddenBonus = req.hidden && s.fame_tier === "hidden" ? 0.25 : 0;
    const base = 0.45 * quality + 0.3 * fit + 0.25 * novel + hiddenBonus;
    fits.push({ s, one, stay, slack, need, hours, novel, base });
  }

  // 同じ種類ばかりにならないよう、選ぶたびに同じまとまりの点を下げます。
  const picked = [];
  const used = new Map();
  const pool = fits.slice();
  while (picked.length < limit && pool.length) {
    let best = -1;
    let bestScore = -Infinity;
    for (let i = 0; i < pool.length; i++) {
      const c = pool[i];
      const score = c.base * 0.6 ** (used.get(diversityKey(c.s)) ?? 0);
      if (score > bestScore || (score === bestScore && c.one < pool[best].one)) { best = i; bestScore = score; }
    }
    const [c] = pool.splice(best, 1);
    used.set(diversityKey(c.s), (used.get(diversityKey(c.s)) ?? 0) + 1);
    picked.push({ ...c, score: bestScore });
  }

  const candidates = picked.map((c) => {
    const reasons = [];
    if (c.novel && visited.length) reasons.push(`この旅でまだの種類（${diversityKey(c.s)}）`);
    if (c.s.fame_tier === "hidden") reasons.push("穴場");
    if (c.s.fame_tier === "major") reasons.push("定番");
    if (c.slack >= 10) reasons.push(`最大 ${c.stay + c.slack} 分まで居られる`);
    const out = {
      id: c.s.id, name: c.s.name, category: c.s.category, lat: c.s.lat, lng: c.s.lng,
      fameTier: c.s.fame_tier ?? null,
      walkMin: c.one, minStayMin: c.stay, maxStayMin: c.stay + c.slack,
      slackMin: c.slack, needMin: c.need, score: Math.round(c.score * 1000) / 1000, reasons,
    };
    if (nowMin !== null) {
      out.leave = clock(nowMin);
      out.arrive = clock(nowMin + c.one);
      out.leaveSpotBy = clock(nowMin + minutes - margin - c.one);
      out.backAt = clock(nowMin + minutes - margin);
      out.depart = clock(nowMin + minutes);
      out.hoursEstimated = Boolean(c.hours?.estimated);
    }
    return out;
  });

  return {
    at: { name: at.name ?? null, lat: at.lat, lng: at.lng },
    minutes, margin, walkKmh, detour,
    radiusKm: Math.round(radiusKm * 100) / 100,
    considered: fits.length + rejected.tooFar + rejected.closed + rejected.notForGaps,
    feasible: fits.length,
    rejected,
    time: nowMin === null ? null : clock(nowMin),
    candidates,
    approximations: [
      `徒歩は直線距離×${detour}・時速${walkKmh}kmの目安（歩道の経路は未計算）`,
      "最小滞在は分類ごとの滞在の目安の35%（10〜30分）",
      nowMin === null ? "時刻を指定していないので営業時間は確かめていません" : "営業時間は収録か分類ごとの目安です",
    ],
  };
}

/** 端末向けの文にします。 */
export function formatGap(r) {
  const lines = [];
  const where = r.at.name ?? `${r.at.lat.toFixed(4)},${r.at.lng.toFixed(4)}`;
  lines.push(`${where}から ${r.minutes} 分の空き時間（乗車の余裕 ${r.margin} 分）で歩いて往復できる候補`
    + (r.time ? `（いま ${r.time}・発車 ${clock(parseClock(r.time) + r.minutes)}）` : ""));
  if (!r.candidates.length) {
    lines.push("");
    lines.push(r.minutes - r.margin < 20
      ? "往復して戻るには短すぎます。駅の中で過ごすのが安全です。"
      : `半径 ${r.radiusKm}km に、時間内に往復できる立ち寄り先はありませんでした。`);
  }
  r.candidates.forEach((c, i) => {
    lines.push("");
    lines.push(`${i + 1}. ${c.name}（${c.category}）`);
    const times = c.arrive
      ? `  ${c.leave} 出発 → ${c.arrive} 着 → ${c.leaveSpotBy} までに出る → ${c.backAt} 駅`
      : `  片道 ${c.walkMin} 分・滞在 ${c.minStayMin}〜${c.maxStayMin} 分`;
    lines.push(times);
    if (c.reasons.length) lines.push(`  ${c.reasons.join("・")}`);
  });
  lines.push("");
  lines.push(`目安: ${r.approximations.join("。")}。`);
  return lines.join("\n") + "\n";
}
