#!/usr/bin/env node
// 観光地の「特徴」を収録（kb/）から調べ、観光地に特化した学習の指示（SFT の行）を作ります。
//
//   node tools/spot_features.mjs                          # 特徴の一覧を .tabisaki/training/features.jsonl に書く
//   node tools/spot_features.mjs --stats                  # 特徴ごとの件数だけ見る
//   node tools/spot_features.mjs --noncommercial --verify=high   # 範囲は export_training_data.mjs と同じ指定
//
// 学習データへの組み込みは tools/export_training_data.mjs が行います（既定で入ります。--no-features で外す）。
//
// **特徴は2種類あります。**
//   収録の値   分類・都道府県・エリア・営業時間・料金・見ごろ・人が確かめたタグ（kb/curated.json）
//   見立て     packages/core の規則で決めたもの。タグ（tags.js）・向いている時間帯と同行者・体の負担（spotProfile）・
//              屋内らしさ（replan.js の indoorness）・混みやすさ（crowd.js の crowdLevel。実測ではない）
// 見立ては答えの中でも「目安」と書きます。モデルが推定を事実として覚えないためです。
//
// 作る指示（meta.task）
//   spot_profile   「〇〇の特徴は？」           1件の特徴をまとめて答える
//   spot_when      「〇〇はいつ行くのがいい？」 時間帯・見ごろ・空いている時間
//   spot_rain      「雨でも〇〇は楽しめる？」   屋内らしさと、近くの屋内の代わり（10km 以内）
//   similar_spots  「〇〇に似た場所は？」       同じ県で、分類・タグが重なる場所
//   feature_search 「〇〇県で子ども連れに向いた場所は？」  県 × 特徴で探す
//   spot_compare   「AとB、どっちがいい？」     同じエリアの2か所を特徴で比べる
//
// 答えに出す場所は、学習に入れてよい場所（ライセンス・裏取りで残ったもの）だけです。
// 一覧は「・名前（分類）」の形にそろえ、tools/model_eval.mjs が採点できるようにします。
// 通信はしません。kb/ が同じなら、何度走らせても同じ中身になります。

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { crowdLevel, quietWindow } from "../packages/core/src/crowd.js";
import { indoorness } from "../packages/core/src/replan.js";
import { spotProfile, spotTags, TAGS } from "../packages/core/src/tags.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const FEATURE_VERSION = 1;

const TIME_LABEL = { morning: "朝", day: "日中", sunset: "夕方", night: "夜" };
const WHO_LABEL = { kids: "子ども連れ", couple: "ふたり旅", elderly: "年配の方と", solo: "ひとり旅" };
const EFFORT_LABEL = { easy: "体の負担は軽め", moderate: "少し歩く", hard: "山道・長く歩く覚悟が要る" };

/** 屋内らしさ（0〜1）を3段に。backup.js の INDOOR_ENOUGH（0.65）と同じ線で「屋内」とします。 */
export function indoorClass(v) {
  if (v >= 0.65) return "indoor";
  if (v <= 0.25) return "outdoor";
  return "mixed";
}
const INDOOR_LABEL = { indoor: "屋内が中心", outdoor: "屋外が中心", mixed: "屋内と屋外が半々くらい" };

// 混みやすさは、決まった日時で比べます（ローカル時刻で作るので、どの機械でも同じ値になります）。
// 平日 = 2026-06-10（水）10時、休日 = 2026-06-13（土）13時。どちらも混む時期（桜・連休・お盆・紅葉・年末年始）の外です。
const WEEKDAY_AT = () => new Date(2026, 5, 10, 10, 0);
const WEEKEND_AT = () => new Date(2026, 5, 13, 13, 0);

const hasHours = (s) => Number.isFinite(s.open) && Number.isFinite(s.close) && !(s.open === 0 && s.close === 24);

/** 8.75 → "8時45分"（export_training_data.mjs の clock と同じ書き方）。 */
function clock(h) {
  let H = Math.floor(h), M = Math.round((h - H) * 60);
  if (M === 60) { H += 1; M = 0; }
  return M ? `${H}時${M}分` : `${H}時`;
}
const md = (s) => { const [m, d] = String(s).split("-").map(Number); return `${m}月${d}日`; };

/**
 * 1件のスポットの特徴。収録の値（recorded）と見立て（estimated）を分けて持ちます。
 * @returns {object}
 */
export function featuresOf(spot, region = null) {
  const tags = spotTags(spot);
  const prof = spotProfile(spot);
  const ind = indoorness(spot);
  const weekday = crowdLevel(spot, WEEKDAY_AT());
  const weekend = crowdLevel(spot, WEEKEND_AT());
  return {
    id: spot.id,
    name: spot.name,
    recorded: {
      prefecture: spot.prefecture ?? null,
      region: region?.name ?? spot.region ?? null,
      regionId: spot.regionId ?? null,
      category: spot.category ?? "観光地",
      fameTier: spot.fame_tier ?? null,
      hours: hasHours(spot) ? { open: spot.open, close: spot.close } : null,
      fee: Number.isFinite(spot.fee) ? spot.fee : null,
      dwellMin: Number.isFinite(spot.dwell) ? spot.dwell : null,
      season: (spot.season ?? []).filter((x) => x?.label && x.from && x.to),
      curatedTags: (spot.tags ?? []).filter((t) => t in TAGS),
    },
    estimated: {
      tags,
      bestTime: prof.bestTime,
      suitableFor: prof.suitableFor,
      effort: prof.effort,
      indoorness: ind,
      indoor: indoorClass(ind),
      crowdWeekday: weekday.score,
      crowdWeekend: weekend.score,
      crowdLabel: { weekday: weekday.label, weekend: weekend.label },
      quietWindow: hasHours(spot) ? (({ from, to }) => `${clock(from)}〜${clock(to)}`)(quietWindow(spot)) : null,
    },
    lat: spot.lat, lng: spot.lng,
  };
}

/** 2点間の距離（km）。 */
export function km(a, b) {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
}

const where = (f) => (f.recorded.region && f.recorded.region !== f.recorded.prefecture
  ? `${f.recorded.prefecture}の${f.recorded.region}` : f.recorded.prefecture);
const tagText = (f) => f.estimated.tags.map((t) => TAGS[t]).filter((t) => t && t !== f.recorded.category);
const item = (f) => `・${f.name}（${f.recorded.category}）`;
const CAVEAT = "混みやすさや向き不向きは、分類と知名度からの目安です。出かける前に公式の案内で確かめてください。";

// --- 答えの文 ----------------------------------------------------------------

export function profileAnswer(f) {
  const r = f.recorded, e = f.estimated;
  const lines = [`${f.name}は、${where(f)}にある${r.category}です。`];
  const t = tagText(f);
  if (t.length) lines.push(`特徴: ${t.join("・")}。`);
  lines.push(`${INDOOR_LABEL[e.indoor]}で、${EFFORT_LABEL[e.effort]}です。`);
  if (e.suitableFor.length) lines.push(`${e.suitableFor.map((w) => WHO_LABEL[w]).join("・")}に向いています（目安）。`);
  if (e.bestTime.length) lines.push(`おすすめの時間帯は${e.bestTime.map((x) => TIME_LABEL[x] ?? x).join("・")}です（目安）。`);
  for (const s of r.season) lines.push(`${s.label}の見ごろはおよそ${md(s.from)}〜${md(s.to)}です。`);
  if (r.hours) lines.push(`開いている時間の目安は${clock(r.hours.open)}〜${clock(r.hours.close)}です。`);
  if (r.fee != null) lines.push(r.fee === 0 ? "入るのにお金はかかりません（目安）。" : `入場料の目安は${r.fee}円です。`);
  if (r.dwellMin) lines.push(`見て回るのにおよそ${r.dwellMin}分です。`);
  lines.push(`混みやすさの目安は、平日の午前が「${e.crowdLabel.weekday}」、休日の昼が「${e.crowdLabel.weekend}」です。`);
  lines.push(CAVEAT);
  return lines.join("");
}

export function whenAnswer(f) {
  const r = f.recorded, e = f.estimated;
  const lines = [];
  if (r.season.length) for (const s of r.season) lines.push(`${f.name}は${s.label}の時期（およそ${md(s.from)}〜${md(s.to)}）がいちばんの見ごろです。`);
  if (e.bestTime.length) lines.push(`時間帯は${e.bestTime.map((x) => TIME_LABEL[x] ?? x).join("・")}がおすすめです（目安）。`);
  if (e.quietWindow) lines.push(`空いているのは開いてすぐの${e.quietWindow}ごろです。`);
  if (e.crowdWeekend - e.crowdWeekday >= 10) lines.push(`休日は平日より混みやすいので、行けるなら平日がおすすめです（休日の昼は「${e.crowdLabel.weekend}」の目安）。`);
  else lines.push(`平日と休日で混みかたの差は大きくない目安です（休日の昼は「${e.crowdLabel.weekend}」）。`);
  if (e.indoor === "outdoor") lines.push("屋外が中心なので、晴れた日に行くのが向いています。");
  if (!lines.length || (!r.season.length && !e.bestTime.length && !e.quietWindow)) {
    lines.unshift(`${f.name}について、旅さきの収録には決まった見ごろの記録がありません。`);
  }
  lines.push(CAVEAT);
  return lines.join("");
}

export function rainAnswer(f, alternatives) {
  const e = f.estimated;
  const head = e.indoor === "indoor"
    ? `${f.name}は${INDOOR_LABEL.indoor}の${f.recorded.category}なので、雨の日でも楽しみやすい場所です（目安）。`
    : e.indoor === "outdoor"
      ? `${f.name}は${INDOOR_LABEL.outdoor}の${f.recorded.category}なので、雨の日は足元や景色の見えかたに注意が要ります（目安）。`
      : `${f.name}は${INDOOR_LABEL.mixed}の${f.recorded.category}です。小雨なら回れますが、強い雨の日は短めにするのが無難です（目安）。`;
  if (e.indoor === "indoor" || !alternatives.length) return `${head}${CAVEAT}`;
  return `${head}\n近くで雨でも過ごしやすい場所（10km 以内）:\n${alternatives.map(item).join("\n")}\n${CAVEAT}`;
}

export function similarAnswer(f, list) {
  if (!list.length) return `${f.name}に分類や特徴が近い場所は、${f.recorded.prefecture}の収録には見つかりませんでした。`;
  return `${f.name}（${f.recorded.category}）に分類や特徴が近い、${f.recorded.prefecture}の場所です。\n${list.map(item).join("\n")}\n`
    + "似ているかどうかは、分類とタグの重なりで選んでいます。";
}

// --- 県 × 特徴で探す --------------------------------------------------------

/** feature_search で使う特徴。test(f) に当たる場所を答えにします。 */
export const SEARCH_FEATURES = [
  { id: "kids", ask: (p) => `${p}で子ども連れに向いた場所を教えて。`, test: (f) => f.estimated.suitableFor.includes("kids") },
  { id: "couple", ask: (p) => `${p}でふたりで行くのにいい場所は？`, test: (f) => f.estimated.suitableFor.includes("couple") },
  { id: "elderly", ask: (p) => `${p}で親（年配）と無理なく回れる場所は？`, test: (f) => f.estimated.suitableFor.includes("elderly") && f.estimated.effort === "easy" },
  { id: "rain", ask: (p) => `${p}で雨の日でも楽しめる場所は？`, test: (f) => f.estimated.indoor === "indoor" },
  { id: "night", ask: (p) => `${p}で夜に楽しめる場所は？`, test: (f) => f.estimated.bestTime.includes("night") },
  { id: "quiet", ask: (p) => `${p}で人混みを避けてゆっくりできる場所は？`, test: (f) => f.estimated.crowdWeekend < 50 },
  { id: "free", ask: (p) => `${p}で入場無料の場所は？`, test: (f) => f.recorded.fee === 0 },
  ...["temple", "shrine", "museum", "art_museum", "onsen", "castle", "garden", "waterfall", "observatory", "historical_street", "autumn_foliage", "cherry_blossom", "world_heritage"]
    .map((t) => ({ id: `tag:${t}`, ask: (p) => `${p}の${TAGS[t]}を教えて。`, test: (f) => f.estimated.tags.includes(t) })),
];

const TIER = { major: 0, known: 1, local: 2, hidden: 3 };
const byFame = (a, b) => (TIER[a.recorded.fameTier] ?? 4) - (TIER[b.recorded.fameTier] ?? 4) || a.id.localeCompare(b.id);

/** 2つの場所の似かた（分類が同じで +2、タグが1つ重なるごとに +1）。 */
export function similarity(a, b) {
  let s = a.recorded.category === b.recorded.category ? 2 : 0;
  const tb = new Set(b.estimated.tags);
  for (const t of a.estimated.tags) if (tb.has(t)) s += 1;
  return s;
}

// --- 本体 ----------------------------------------------------------------------

/**
 * 学習に残ったスポットから、特徴の指示を作ります。
 * @param {object[]} spots  export_training_data.mjs の buildDataset で残ったもの（_lic・_verify つき）
 * @param {Map} regions
 * @param {{isEval: (key:string)=>boolean, unit: (key:string)=>number, metaOf: Function, maxList?: number}} h
 * @returns {{train: object[], eval: object[], counts: object}}
 */
export function featureRows(spots, regions, { isEval, unit, metaOf, maxList = 6 }) {
  const feats = spots.map((s) => ({ f: featuresOf(s, regions.get(s.regionId)), s }));
  const train = [], evalSet = [];
  const counts = {};
  // 学習用の行の答えには、評価用に回った場所を出しません（評価の問いの答えを先に覚えさせないため）。
  const okFor = (key) => (isEval(key) ? () => true : (x) => !isEval(x.s.id));
  const put = (key, row) => {
    (isEval(key) ? evalSet : train).push(row);
    counts[row.meta.task] = (counts[row.meta.task] ?? 0) + 1;
  };
  const row = (user, assistant, task, used, extra = {}) => ({
    messages: [{ role: "user", content: user }, { role: "assistant", content: assistant }],
    meta: metaOf(task, used, extra),
  });

  // 県ごとにまとめる（近くの代わり・似た場所・特徴で探す、に使う）。
  const byPref = new Map();
  for (const x of feats) {
    const p = x.f.recorded.prefecture;
    if (!p) continue;
    if (!byPref.has(p)) byPref.set(p, []);
    byPref.get(p).push(x);
  }

  const PROFILE_ASK = [(n) => `${n}の特徴を教えて。`, (n) => `${n}ってどんな雰囲気の場所？`, (n) => `${n}はどんな人に向いてる？`];
  const EXTRA = ["when", "rain", "similar"];
  for (const { f, s } of feats) {
    // 1) 特徴のまとめ（全部の場所）
    const ask = PROFILE_ASK[Math.floor(unit(`fp:${s.id}`) * PROFILE_ASK.length)](f.name);
    put(s.id, row(ask, profileAnswer(f), "spot_profile", [s], { category: f.recorded.category, prefecture: f.recorded.prefecture }));

    // 2) もう1問（いつ・雨・似た場所のどれか。場所ごとに決まった1つ）
    const kind = EXTRA[Math.floor(unit(`fx:${s.id}`) * EXTRA.length)];
    const peers = (byPref.get(f.recorded.prefecture) ?? []).filter(okFor(s.id));
    if (kind === "when") {
      put(s.id, row(`${f.name}はいつ行くのがいい？`, whenAnswer(f), "spot_when", [s], { category: f.recorded.category }));
    } else if (kind === "rain") {
      const alt = f.estimated.indoor === "indoor" ? [] : peers
        .filter((p) => p.s.id !== s.id && p.f.estimated.indoor === "indoor" && km(f, p.f) <= 10)
        .sort((a, b) => km(f, a.f) - km(f, b.f) || a.s.id.localeCompare(b.s.id)).slice(0, 3);
      put(s.id, row(`雨の日でも${f.name}は楽しめる？`, rainAnswer(f, alt.map((p) => p.f)), "spot_rain", [s, ...alt.map((p) => p.s)],
        { indoor: f.estimated.indoor, answerNames: alt.map((p) => p.f.name) }));
    } else {
      const sim = peers
        .filter((p) => p.s.id !== s.id && similarity(f, p.f) >= 2)
        .sort((a, b) => similarity(f, b.f) - similarity(f, a.f) || km(f, a.f) - km(f, b.f) || a.s.id.localeCompare(b.s.id))
        .slice(0, 3);
      if (sim.length) {
        put(s.id, row(`${f.name}に似た場所は？`, similarAnswer(f, sim.map((p) => p.f)), "similar_spots", [s, ...sim.map((p) => p.s)],
          { answerNames: sim.map((p) => p.f.name) }));
      } else {
        put(s.id, row(`${f.name}はいつ行くのがいい？`, whenAnswer(f), "spot_when", [s], { category: f.recorded.category }));
      }
    }
  }

  // 3) 県 × 特徴で探す（当たる場所が3件以上のときだけ。有名な順に maxList 件）
  for (const [pref, list] of byPref) {
    for (const feat of SEARCH_FEATURES) {
      const hit = list.filter(okFor(`fs:${pref}:${feat.id}`)).filter((x) => feat.test(x.f)).sort((a, b) => byFame(a.f, b.f));
      if (hit.length < 3) continue;
      const top = hit.slice(0, maxList);
      const answer = `${pref}で旅さきに収録している場所から選びました（${hit.length}件のうち${top.length}件）。\n${top.map((x) => item(x.f)).join("\n")}\n${CAVEAT}`;
      put(`fs:${pref}:${feat.id}`, row(feat.ask(pref), answer, "feature_search", top.map((x) => x.s),
        { feature: feat.id, prefecture: pref, answerNames: hit.map((x) => x.f.name) }));
    }
  }

  // 4) 同じエリアの2か所を比べる（エリアごとに1組。分類が違う2か所）
  const byRegion = new Map();
  for (const x of feats) {
    if (!x.s.regionId) continue;
    if (!byRegion.has(x.s.regionId)) byRegion.set(x.s.regionId, []);
    byRegion.get(x.s.regionId).push(x);
  }
  for (const [rid, list] of byRegion) {
    const sorted = list.filter(okFor(`cmp:${rid}`)).sort((a, b) => byFame(a.f, b.f));
    const a = sorted[0];
    const b = sorted.find((x) => x !== a && x.f.recorded.category !== a.f.recorded.category);
    if (!a || !b) continue;
    put(`cmp:${rid}`, row(`${a.f.name}と${b.f.name}、どっちに行くのがいい？`, compareAnswer(a.f, b.f), "spot_compare", [a.s, b.s],
      { regionId: rid, answerNames: [a.f.name, b.f.name] }));
  }
  return { train, eval: evalSet, counts };
}

export function compareAnswer(a, b) {
  const lines = [`どちらも${where(a)}の場所です。違いを特徴で並べます（目安）。`];
  for (const f of [a, b]) {
    const bits = [f.recorded.category, INDOOR_LABEL[f.estimated.indoor], EFFORT_LABEL[f.estimated.effort]];
    if (f.recorded.fee != null) bits.push(f.recorded.fee === 0 ? "無料" : `入場料 ${f.recorded.fee}円`);
    bits.push(`休日の昼は「${f.estimated.crowdLabel.weekend}」`);
    lines.push(`・${f.name}: ${bits.join("、")}`);
  }
  const tips = [];
  if (a.estimated.indoor !== b.estimated.indoor) {
    const inner = a.estimated.indoorness > b.estimated.indoorness ? a : b;
    tips.push(`雨なら${inner.name}`);
  }
  if (a.estimated.crowdWeekend !== b.estimated.crowdWeekend) {
    const quiet = a.estimated.crowdWeekend < b.estimated.crowdWeekend ? a : b;
    tips.push(`混雑を避けたいなら${quiet.name}`);
  }
  if (tips.length) lines.push(`${tips.join("、")}が向いています。`);
  lines.push("時間があれば両方回るのもおすすめです。" + CAVEAT);
  return lines.join("\n");
}

// --- 走らせる ------------------------------------------------------------------

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = process.argv.slice(2);
  const opt = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=");
  const has = (name) => args.includes(`--${name}`);
  const ex = await import(pathToFileURL(path.join(ROOT, "tools", "export_training_data.mjs")).href);
  const groups = ex.groupsFromArgs(args);
  const kb = ex.loadKb();
  const kept = ex.selectSpots(kb, groups, opt("verify") ?? "verified").kept;
  const feats = kept.map((s) => featuresOf(s, kb.regions.get(s.regionId)));
  const stat = (key) => feats.reduce((m, f) => { for (const k of [].concat(key(f))) m[k] = (m[k] ?? 0) + 1; return m; }, {});
  const stats = {
    spots: feats.length, groups,
    indoor: stat((f) => f.estimated.indoor), effort: stat((f) => f.estimated.effort),
    suitableFor: stat((f) => f.estimated.suitableFor), bestTime: stat((f) => f.estimated.bestTime),
    tags: stat((f) => f.estimated.tags), withHours: feats.filter((f) => f.recorded.hours).length,
    withFee: feats.filter((f) => f.recorded.fee != null).length, withSeason: feats.filter((f) => f.recorded.season.length).length,
  };
  if (has("stats")) {
    console.log(JSON.stringify(stats, null, 1));
  } else {
    const out = path.resolve(opt("out") ?? path.join(ROOT, ".tabisaki", "training", "features.jsonl"));
    mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, feats.map((f) => JSON.stringify({ v: FEATURE_VERSION, ...f })).join("\n") + "\n");
    console.log(`${out} に ${feats.length} 件の特徴を書きました。`);
    console.log(JSON.stringify({ indoor: stats.indoor, effort: stats.effort, suitableFor: stats.suitableFor }));
  }
}
