// 同行者のワガママを3-way Mergeする「Git-Merge Travel」（docs/git-merge-travel.md）。
//
// 「歴史巡りしたいA」「食べ歩きしたいB」「疲れたから休みたいC」。時間帯を割り振る
// （午前は城、午後はカフェ）のではなく、**徒歩10分圏に全員の望みが同居する場所**を
// 探します。
//
//   1. fork   … 同行者の1文（こだわり）を、それぞれブランチにします。ブランチは
//                URL に入る短い文字列で、アカウントもサーバーの保存も要りません。
//   2. 展開   … ブランチごとに、収録のスポットへの満足度 u_i(s) ∈ [0,1] を付けます。
//   3. 衝突   … 各自がいちばん行きたい場所が、互いに徒歩圏の外なら衝突（conflict）。
//   4. merge  … 徒歩圏（既定は片道10分）ごとに、各自の満足度 s_i = その圏で一番の u_i を取り、
//                ナッシュ交渉解 argmax Π (s_i − d_i) の圏を選びます（d_i は「これ以下なら
//                来た意味がない」点。既定 0.1）。全員が d_i を超える圏だけが候補です。
//
// 計算は手元だけで終わります。

import { extractKeywords } from "./keywords.js";
import { genresForCategory, haversineKm } from "./feasibility.js";
import { buildSpatialIndex, walkMinutes, gapFriendly } from "./gap.js";

export const MERGE_DEFAULTS = Object.freeze({
  /** 徒歩圏（片道の分）。 */
  walkMin: 10,
  /** 直線距離に掛ける道のり係数・歩く速さ（gap.js と同じ）。 */
  detour: 1.3, walkKmh: 4.2,
  /** 不同意点（これ以下の満足度なら、その人にとって来た意味がない）。 */
  disagreement: 0.1,
  /** 地域の中心から、どこまでを候補にするか（km）。 */
  scopeKm: 5,
  limit: 3,
});
export const MAX_BRANCHES = 6;

// --- ブランチ（URL に入る形） -------------------------------------------------

function b64urlEncode(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64urlDecode(s) {
  const bin = atob(String(s).replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

/** 同行者の1文を、URL に入るブランチにします。 */
export function forkBranch({ name, wish }) {
  const w = String(wish ?? "").trim();
  if (!w) throw Object.assign(new Error("こだわりの1文が要ります"), { code: "invalid_input" });
  if (w.length > 120) throw Object.assign(new Error("こだわりは120字までにしてください"), { code: "invalid_input" });
  return b64urlEncode(JSON.stringify({ v: 1, n: String(name ?? "").trim().slice(0, 20) || null, w }));
}

/** ブランチを読みます。読めなければ invalid_input。 */
export function readBranch(token) {
  try {
    const o = JSON.parse(b64urlDecode(token));
    if (o?.v !== 1 || typeof o.w !== "string" || !o.w.trim()) throw new Error("形");
    return { name: o.n ?? null, wish: o.w.trim().slice(0, 120) };
  } catch {
    throw Object.assign(new Error("ブランチが読めません（URL が途中で切れていないか確かめてください）"), { code: "invalid_input" });
  }
}

/** "A:歴史巡りしたい" → {name:"A", wish:"歴史巡りしたい"} */
export function parseBranchArg(text) {
  const m = /^([^:：]{1,20})[:：](.+)$/.exec(String(text).trim());
  return m ? { name: m[1].trim(), wish: m[2].trim() } : { name: null, wish: String(text).trim() };
}

// --- 満足度 -----------------------------------------------------------------

/** 休みたい・疲れた、を表す語。ジャンルではないので別に読みます。 */
const REST_TERMS = ["休み", "休憩", "疲れ", "のんびり", "ゆっくり", "まったり", "座", "癒", "足湯", "カフェ", "お茶", "甘味"];
const REST_CATEGORIES = new Set(["温泉", "温泉地", "庭園", "公園", "商店街", "美術館", "道の駅"]);
const REST_WORDS_IN_SPOT = ["茶", "カフェ", "足湯", "甘味", "庭", "休憩"];
/** 歩く量の多い分類（休みたい人には向かない）。 */
const HARD_CATEGORIES = new Set(["山", "登山", "渓谷", "峠", "高原", "スキー場"]);

/**
 * 1文から「満足度の付けかた」を作ります。
 * @returns {{wish:string, keywords:string[], genres:string[], rest:boolean}}
 */
export function branchProfile(wish) {
  const { keywords, genres } = extractKeywords(wish);
  const rest = REST_TERMS.some((t) => wish.includes(t));
  return { wish, keywords: keywords.filter((k) => k.length >= 1), genres, rest };
}

/** スポットへの満足度 u ∈ [0,1]。 */
export function satisfaction(profile, spot) {
  let u = 0;
  const g = genresForCategory(spot.category);
  if (profile.genres.some((x) => g.includes(x) || (spot.genres ?? []).includes(x))) u += 0.55;
  const text = `${spot.name}${spot.category ?? ""}${spot.description ?? ""}`;
  if (profile.keywords.some((k) => text.includes(k))) u += 0.35;
  if (profile.rest) {
    if (REST_CATEGORIES.has(spot.category) || REST_WORDS_IN_SPOT.some((w) => text.includes(w))) u += 0.6;
    if (HARD_CATEGORIES.has(spot.category)) u -= 0.5;
  }
  if (u <= 0) return 0;
  const fame = { major: 1, known: 0.85, hidden: 0.7 }[spot.fame_tier] ?? 0.7;
  return Math.min(1, u) * fame;
}

// --- 地域 -------------------------------------------------------------------

/**
 * 希望の文か area から、旅の地域を1つ決めます。収録の地域名がいちばん長く当たるもの
 * （手で確かめた地域を、自動で作った地域より先に）。
 */
export function findArea(regions, texts) {
  const joined = texts.filter(Boolean).join(" ");
  let best = null;
  for (const r of regions ?? []) {
    const name = String(r.name ?? "").replace(/(市|町|村)$/, "");
    if (name.length < 2 || !joined.includes(name)) continue;
    const curated = !/^n\d+$/.test(r.id);
    const key = name.length * 10 + (curated ? 5 : 0);
    if (!best || key > best.key) best = { key, region: r };
  }
  return best?.region ?? null;
}

// --- merge ------------------------------------------------------------------

const round = (x, n = 3) => Math.round(x * 10 ** n) / 10 ** n;

/**
 * 同行者のブランチを合流させます。
 *
 * @param {object} req
 * @param {Array<{name?:string, wish:string}>} req.branches  2〜6人ぶん
 * @param {{lat:number,lng:number,name?:string,id?:string}} req.area  旅の地域
 * @param {Array|object} req.spots  スポットの配列か buildSpatialIndex の結果
 */
export function mergeTravel(req = {}) {
  const o = { ...MERGE_DEFAULTS, ...Object.fromEntries(Object.entries(req).filter(([k, v]) => k in MERGE_DEFAULTS && v !== undefined)) };
  const branches = (req.branches ?? []).map((b, i) => ({ name: b.name || String.fromCharCode(65 + i), wish: String(b.wish ?? "").trim() }));
  if (branches.length < 2 || branches.length > MAX_BRANCHES) {
    throw Object.assign(new Error(`同行者のこだわりは2〜${MAX_BRANCHES}人ぶん要ります`), { code: "invalid_input" });
  }
  if (branches.some((b) => !b.wish)) throw Object.assign(new Error("こだわりの1文が空のブランチがあります"), { code: "invalid_input" });
  const area = req.area;
  if (!area || !Number.isFinite(area.lat)) throw Object.assign(new Error("旅の地域が決まりません（希望に地名を入れるか、area を指定してください）"), { code: "invalid_input" });

  const index = typeof req.spots?.within === "function" ? req.spots : buildSpatialIndex(req.spots ?? []);
  const scope = index.within(area, o.scopeKm).filter(gapFriendly);
  const profiles = branches.map((b) => branchProfile(b.wish));
  const u = scope.map((s) => profiles.map((p) => satisfaction(p, s)));
  const radiusKm = (o.walkMin / 60) * o.walkKmh / o.detour;

  // 各自の単独の一番（ブランチをそのまま main に入れたら、どこへ行くか）。
  const solo = profiles.map((_, i) => {
    let bi = -1;
    for (let k = 0; k < scope.length; k++) if (u[k][i] > 0 && (bi < 0 || u[k][i] > u[bi][i])) bi = k;
    return bi < 0 ? null : { spot: scope[bi], u: u[bi][i] };
  });
  const conflicts = [];
  for (let i = 0; i < branches.length; i++) {
    for (let j = i + 1; j < branches.length; j++) {
      const a = solo[i]?.spot; const b = solo[j]?.spot;
      if (a && b && haversineKm(a, b) > radiusKm * 2) {
        conflicts.push({ between: [branches[i].name, branches[j].name], ours: a.name, theirs: b.name,
          walkMin: walkMinutes(a, b, o) });
      }
    }
  }
  const unmatched = branches.filter((_, i) => !solo[i]).map((b) => b.name);

  // 徒歩圏ごとに、ナッシュ積を数えます（中心は、だれかの満足度が付くスポット）。
  const pos = new Map(scope.map((s, k) => [s, k]));
  const areas = [];
  const seenSets = new Set();
  for (let c = 0; c < scope.length; c++) {
    if (!u[c].some((x) => x > 0)) continue;
    const members = index.within(scope[c], radiusKm).filter((s) => pos.has(s));
    const picks = profiles.map((_, i) => {
      let best = null;
      for (const s of members) {
        const v = u[pos.get(s)][i];
        if (v > 0 && (!best || v > best.u || (v === best.u && haversineKm(scope[c], s) < haversineKm(scope[c], best.spot)))) best = { spot: s, u: v };
      }
      return best;
    });
    if (picks.some((p) => !p || p.u <= o.disagreement)) continue;
    const key = picks.map((p) => p.spot.id).join("|");
    if (seenSets.has(key)) continue;
    seenSets.add(key);
    const nash = picks.reduce((acc, p) => acc * (p.u - o.disagreement), 1);
    // 同点なら、選んだ場所どうしが近いほう（歩く量が少ないほう）。
    let spread = 0;
    for (const a of picks) for (const b of picks) spread = Math.max(spread, haversineKm(a.spot, b.spot));
    areas.push({ center: scope[c], picks, nash, spread });
  }
  areas.sort((a, b) => b.nash - a.nash || a.spread - b.spread);

  const chosen = [];
  for (const a of areas) {
    // 似た圏（中心が徒歩圏の内側）は1つにまとめます。
    if (chosen.some((x) => haversineKm(x.center, a.center) < radiusKm)) continue;
    chosen.push(a);
    if (chosen.length >= o.limit) break;
  }
  const utilitarian = areas.slice().sort((a, b) => b.picks.reduce((s, p) => s + p.u, 0) - a.picks.reduce((s, p) => s + p.u, 0))[0] ?? null;

  const view = (a) => ({
    center: { id: a.center.id, name: a.center.name, lat: a.center.lat, lng: a.center.lng },
    nash: round(a.nash, 4),
    maxWalkMin: Math.max(...a.picks.flatMap((p) => a.picks.map((q) => walkMinutes(p.spot, q.spot, o)))),
    members: a.picks.map((p, i) => ({
      name: branches[i].name, wish: branches[i].wish,
      spot: { id: p.spot.id, name: p.spot.name, category: p.spot.category, lat: p.spot.lat, lng: p.spot.lng },
      satisfaction: round(p.u), ofSolo: solo[i] ? round(p.u / solo[i].u) : null,
    })),
  });
  return {
    area: { id: area.id ?? null, name: area.name ?? null, lat: area.lat, lng: area.lng },
    walkMin: o.walkMin, radiusKm: round(radiusKm, 2), disagreement: o.disagreement,
    branches: branches.map((b, i) => ({ ...b, genres: profiles[i].genres, rest: profiles[i].rest,
      solo: solo[i] ? { id: solo[i].spot.id, name: solo[i].spot.name, satisfaction: round(solo[i].u) } : null })),
    conflicts, unmatched,
    merged: chosen.map(view),
    /** 満足度の和だけを最大にしたとき（誰かが我慢する解）。比べるために出します。 */
    utilitarian: utilitarian ? view(utilitarian) : null,
    considered: scope.length,
    approximations: [
      `徒歩圏は片道${o.walkMin}分（直線距離×${o.detour}・時速${o.walkKmh}km の目安）`,
      "満足度は希望の文の語と、スポットの分類・名前・説明の一致から付けます（AI は使いません）",
    ],
  };
}

/** 端末向けの文（Git のマージの見た目に寄せます）。 */
export function formatMerge(r) {
  const out = [];
  out.push(`Merging ${r.branches.map((b) => `${b.name}「${b.wish}」`).join(" + ")} → ${r.area.name ?? "この地域"}`);
  for (const n of r.unmatched) out.push(`warning: ${n} のこだわりに当たる場所が、この地域の収録にありません`);
  if (!r.conflicts.length) out.push("衝突なし: 全員の一番が、もう徒歩圏に収まっています");
  for (const c of r.conflicts) {
    out.push(`CONFLICT (${c.between.join(" vs ")}): ${c.between[0]} は「${c.ours}」、${c.between[1]} は「${c.theirs}」（歩いて約${c.walkMin}分離れています）`);
  }
  out.push("");
  if (!r.merged.length) {
    out.push(`自動では合流できませんでした: 徒歩${r.walkMin}分圏に全員の望みが同居する場所が見つかりません。`);
    out.push("時間帯を分けるか、--walk を長くしてください。");
    return out.join("\n") + "\n";
  }
  r.merged.forEach((m, k) => {
    out.push(`${k === 0 ? "Resolved" : `案${k + 1}`}: 「${m.center.name}」のまわり（徒歩圏 片道${r.walkMin}分・いちばん離れた2か所で歩いて${m.maxWalkMin}分）`);
    for (const x of m.members) {
      const pct = x.ofSolo === null ? "" : `・本人の一番の ${Math.round(x.ofSolo * 100)}%`;
      out.push(`  + ${x.name}: ${x.spot.name}（${x.spot.category}）満足度 ${x.satisfaction.toFixed(2)}${pct}`);
    }
    out.push("");
  });
  out.push("選びかた: 全員の満足度の積（ナッシュ交渉解）がいちばん大きい徒歩圏。和を最大にすると、だれか1人が我慢する案になりやすいためです。");
  out.push(`目安: ${r.approximations.join("。")}。`);
  return out.join("\n") + "\n";
}
