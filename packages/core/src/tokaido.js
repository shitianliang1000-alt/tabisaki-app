// 歴史的旅程DB（東海道五十三次）と、現代の数日への時間圧縮（docs/survival-journeys.md）。
//
// 江戸の旅人は日本橋から京都の三条大橋まで、およそ126里（約492km）を14日前後で歩きました。
// ここでは宿場を「錨（アンカー）」にして、現代の鉄道と徒歩で、2泊3日などに圧縮して
// 一筆書きでたどる旅程を組みます。各宿場では、まわりの収録スポット（本陣跡・関所・
// 一里塚・寺社・城）から見どころを選びます。
//
// 位置の決めかた（anchor）
//   station … 宿場のいちばん近くにある駅（国土数値情報 鉄道 2008年度の駅の位置）
//   spot    … 宿場そのものを指す収録のスポット（箱根関所・岡部宿大旅籠柏屋など）
//   at      … 駅も収録も無い宿場の、おおよその位置（approx: true。1km 程度ずれることがあります）
// 同じ名前の駅が全国にあるときは、ひとつ前の宿場にいちばん近いものを選びます。

/** 日本橋から三条大橋まで、55の節（起点・53の宿場・終点）。km は日本橋からのおおよその道のり。 */
export const TOKAIDO = Object.freeze([
  { n: 0, name: "日本橋", km: 0, anchor: { spot: "日本橋", near: { lat: 35.684, lng: 139.774 } } },
  { n: 1, name: "品川宿", km: 7.9, anchor: { station: "品川" } },
  { n: 2, name: "川崎宿", km: 17.6, anchor: { station: "川崎" } },
  { n: 3, name: "神奈川宿", km: 27.5, anchor: { station: "神奈川" } },
  { n: 4, name: "保土ケ谷宿", km: 32.4, anchor: { station: "保土ヶ谷" } },
  { n: 5, name: "戸塚宿", km: 41.2, anchor: { station: "戸塚" } },
  { n: 6, name: "藤沢宿", km: 49.0, anchor: { station: "藤沢" } },
  { n: 7, name: "平塚宿", km: 62.7, anchor: { station: "平塚" } },
  { n: 8, name: "大磯宿", km: 65.4, anchor: { station: "大磯" } },
  { n: 9, name: "小田原宿", km: 81.0, anchor: { station: "小田原" } },
  { n: 10, name: "箱根宿", km: 97.6, anchor: { spot: "箱根関所" }, pass: "箱根八里（山越え）" },
  { n: 11, name: "三島宿", km: 112.3, anchor: { station: "三島" } },
  { n: 12, name: "沼津宿", km: 118.2, anchor: { station: "沼津" } },
  { n: 13, name: "原宿", km: 124.0, anchor: { station: "原" } },
  { n: 14, name: "吉原宿", km: 135.8, anchor: { station: "吉原" } },
  { n: 15, name: "蒲原宿", km: 146.9, anchor: { station: "新蒲原" } },
  { n: 16, name: "由比宿", km: 150.8, anchor: { station: "由比" } },
  { n: 17, name: "興津宿", km: 159.9, anchor: { station: "興津" } },
  { n: 18, name: "江尻宿", km: 164.0, anchor: { station: "清水" } },
  { n: 19, name: "府中宿", km: 174.6, anchor: { station: "静岡" } },
  { n: 20, name: "鞠子宿", km: 180.2, anchor: { at: { lat: 34.9527, lng: 138.3445 }, approx: true } },
  { n: 21, name: "岡部宿", km: 188.1, anchor: { spot: "岡部宿大旅籠柏屋" } },
  { n: 22, name: "藤枝宿", km: 194.8, anchor: { station: "藤枝" } },
  { n: 23, name: "島田宿", km: 203.5, anchor: { station: "島田" } },
  { n: 24, name: "金谷宿", km: 207.4, anchor: { station: "金谷" }, pass: "大井川の渡し" },
  { n: 25, name: "日坂宿", km: 214.0, anchor: { at: { lat: 34.7838, lng: 138.0681 }, approx: true }, pass: "小夜の中山" },
  { n: 26, name: "掛川宿", km: 221.1, anchor: { station: "掛川" } },
  { n: 27, name: "袋井宿", km: 230.7, anchor: { station: "袋井" } },
  { n: 28, name: "見附宿", km: 236.6, anchor: { station: "磐田" } },
  { n: 29, name: "浜松宿", km: 252.9, anchor: { station: "浜松" } },
  { n: 30, name: "舞阪宿", km: 263.9, anchor: { station: "舞阪" } },
  { n: 31, name: "新居宿", km: 269.8, anchor: { station: "新居町" }, pass: "今切の渡し・新居関所" },
  { n: 32, name: "白須賀宿", km: 276.3, anchor: { at: { lat: 34.6936, lng: 137.4951 }, approx: true } },
  { n: 33, name: "二川宿", km: 282.2, anchor: { station: "二川" } },
  { n: 34, name: "吉田宿", km: 288.7, anchor: { station: "豊橋" } },
  { n: 35, name: "御油宿", km: 299.0, anchor: { station: "御油" } },
  { n: 36, name: "赤坂宿", km: 300.7, anchor: { station: "名電赤坂" } },
  { n: 37, name: "藤川宿", km: 309.7, anchor: { station: "藤川" } },
  { n: 38, name: "岡崎宿", km: 316.3, anchor: { station: "東岡崎" } },
  { n: 39, name: "池鯉鮒宿", km: 331.3, anchor: { station: "知立" } },
  { n: 40, name: "鳴海宿", km: 342.3, anchor: { station: "鳴海" } },
  { n: 41, name: "宮宿", km: 348.8, anchor: { station: "神宮前" }, pass: "七里の渡し（海路）" },
  { n: 42, name: "桑名宿", km: 376.3, anchor: { station: "桑名" } },
  { n: 43, name: "四日市宿", km: 389.0, anchor: { station: "近鉄四日市" } },
  { n: 44, name: "石薬師宿", km: 399.8, anchor: { station: "河曲" }, proxy: true },
  { n: 45, name: "庄野宿", km: 402.5, anchor: { station: "加佐登" }, proxy: true },
  { n: 46, name: "亀山宿", km: 410.4, anchor: { station: "亀山" } },
  { n: 47, name: "関宿", km: 416.3, anchor: { station: "関" } },
  { n: 48, name: "坂下宿", km: 422.8, anchor: { spot: "坂下宿" }, pass: "鈴鹿峠" },
  { n: 49, name: "土山宿", km: 432.7, anchor: { at: { lat: 34.9378, lng: 136.2786 }, approx: true } },
  { n: 50, name: "水口宿", km: 443.3, anchor: { station: "水口" } },
  { n: 51, name: "石部宿", km: 458.0, anchor: { station: "石部" } },
  { n: 52, name: "草津宿", km: 469.7, anchor: { station: "草津" } },
  { n: 53, name: "大津宿", km: 484.1, anchor: { station: "大津" } },
  { n: 54, name: "三条大橋", km: 495.5, anchor: { spot: "三条大橋" } },
]);

/** 宿場らしさの語（名前・説明にあれば点を足します）。 */
const SHUKUBA_WORDS = ["宿", "本陣", "旅籠", "関所", "一里塚", "松並木", "東海道", "常夜灯", "問屋場", "高札"];
const HISTORY_CATEGORIES = new Set(["史跡", "寺院", "神社", "町並み", "城", "博物館", "建築", "観光名所"]);

/** 宿場のまわりの見どころの点（0〜1）。 */
export function highlightScore(spot) {
  if (!HISTORY_CATEGORIES.has(spot.category)) return 0;
  const text = `${spot.name}${spot.description ?? ""}`;
  let s = { major: 0.8, known: 0.55, hidden: 0.35 }[spot.fame_tier] ?? 0.35;
  if (SHUKUBA_WORDS.some((w) => text.includes(w))) s += 0.4;
  // 宿場と関係の薄い施設（博物館・観光名所・建築）は、宿場らしさの語が無ければ下げます。
  if (["観光名所", "博物館", "建築"].includes(spot.category) && !SHUKUBA_WORDS.some((w) => text.includes(w))) s *= 0.6;
  return Math.min(1, s);
}

/**
 * 解いた宿場（{...TOKAIDO の節, lat, lng, station:{name,lat,lng}, accessMin, highlights:[...] }）から、
 * days 日の一筆書きの旅程を組みます（動的計画法。宿場の順番は変えません）。
 *
 * @param {object[]} nodes  宿場（日本橋から三条大橋の順）
 * @param {object} opts
 * @param {number} opts.days  日数
 * @param {(a, b) => number} opts.travel  駅から駅への移動（分）
 * @param {number} [opts.dayStart=540] 1日の始まり（分。9:00）
 * @param {number} [opts.dayEnd=1110]  1日の終わり（分。18:30）
 * @param {number} [opts.stayMin=60]   宿場ごとの滞在
 * @param {number} [opts.gapKm=60]     これより長く宿場を飛ばすと、1km ごとに gapPenalty を引く
 */
export function compressJourney(nodes, { days, travel, dayStart = 540, dayEnd = 1110, stayMin = 60, endStay = 30, gapKm = 60, gapPenalty = 0.02 } = {}) {
  if (!Number.isInteger(days) || days < 1 || days > 14) throw Object.assign(new Error("日数は1〜14です"), { code: "invalid_input" });
  const N = nodes.length;
  const value = nodes.map((n) => (n.highlights?.[0]?.score ?? 0) + 0.15 * Math.min(3, n.highlights?.length ?? 0) + (n.pass ? 0.2 : 0));
  const stay = (i) => (i === 0 || i === N - 1 ? endStay : stayMin);
  const leg = (i, j) => travel(nodes[i], nodes[j]) + (nodes[i].accessMin ?? 0) + (nodes[j].accessMin ?? 0);
  // best[d][j] = { t: その日の時刻（j を出る時刻）, v: 価値, prev }
  // 日をまたぐときは、前の宿場に泊まり、翌朝そこから出ます。
  const STEP = 10;
  const key = (d, j, t) => `${d}|${j}|${Math.round(t / STEP)}`;
  let layer = new Map([[key(0, 0, dayStart + stay(0)), { d: 0, j: 0, t: dayStart + stay(0), v: value[0], prev: null }]]);
  let finals = [];
  for (let step = 0; step < N - 1; step++) {
    const next = new Map();
    for (const s of layer.values()) {
      for (let j = s.j + 1; j < N; j++) {
        const l = leg(s.j, j);
        const cands = [];
        const sameDay = s.t + l + stay(j);
        if (sameDay <= dayEnd) cands.push({ d: s.d, t: sameDay, night: false });
        if (s.d + 1 < days) {
          const nextDay = dayStart + l + stay(j);
          if (nextDay <= dayEnd) cands.push({ d: s.d + 1, t: nextDay, night: true });
        }
        for (const c of cands) {
          // 一筆書きらしく、宿場を大きく飛ばす区間（gapKm 超）には点を引きます。
          const gap = Math.max(0, (nodes[j].km - nodes[s.j].km) - gapKm) * gapPenalty;
          const st = { d: c.d, j, t: c.t, v: s.v + value[j] - gap, prev: s, night: c.night, leg: l };
          const k = key(c.d, j, c.t);
          const old = next.get(k);
          if (!old || st.v > old.v) next.set(k, st);
          if (j === N - 1 && c.d === days - 1) finals.push(st);
        }
      }
    }
    // 状態が増えすぎないよう、(日, 宿場) ごとに価値の高い上位だけ残します。
    const byNode = new Map();
    for (const s of next.values()) {
      const k = `${s.d}|${s.j}`;
      const list = byNode.get(k) ?? [];
      list.push(s);
      byNode.set(k, list);
    }
    layer = new Map();
    for (const list of byNode.values()) {
      list.sort((a, b) => b.v - a.v || a.t - b.t);
      for (const s of list.slice(0, 6)) layer.set(key(s.d, s.j, s.t), s);
    }
    if (!layer.size) break;
  }
  if (!finals.length) return null;
  finals.sort((a, b) => b.v - a.v || a.t - b.t);
  const path = [];
  for (let s = finals[0]; s; s = s.prev) path.unshift(s);
  // 日ごとの時刻表に直します。
  const out = Array.from({ length: days }, (_, d) => ({ day: d + 1, stops: [], lodging: null }));
  path.forEach((s, k) => {
    const node = nodes[s.j];
    const end = s.t;
    const begin = end - stay(s.j);
    if (s.night && k > 0) out[path[k - 1].d].lodging = nodes[path[k - 1].j].name;
    out[s.d].stops.push({ n: node.n, name: node.name, arrive: begin, leave: end, travelMin: s.leg ?? 0,
      station: node.station?.name ?? null, approx: Boolean(node.anchor?.approx || node.proxy || node.anchor?.proxy), pass: node.pass ?? null,
      highlights: (node.highlights ?? []).slice(0, 2).map((h) => h.name) });
  });
  return { days: out, value: Math.round(finals[0].v * 100) / 100, visited: path.length, skipped: N - path.length };
}
