// 旅程カオス・テスト ＆ 圏外サバイバル・カプセル（tabisaki chaos。docs/chaos-test.md）
//
// 出かける前に、旅程へわざと障害を入れて1,000回たどり、
//   ・最後まで回りきれる確率（完遂確率）
//   ・どこが崩れると全部が崩れるか（単一障害点 SPOF）
// を出します。さらに「+15分遅れたら」「+30分遅れたら」「急に雨が降ったら」の
// 組み直しを出発前に全部計算し、通信なしで開ける1枚の HTML（と JSON）に焼き込みます。
// 山の中で圏外になっても、その場で AI に聞かずに次の手が分かるようにするためです。
//
// 障害（1回たどるごとに、乱数で決めます）
//   ・公共交通の遅延 … 移動1回ごとに確率 pDelay で、5〜delayMax 分の遅れ
//   ・滞在の延長     … 立ち寄り1回ごとに確率 pOverstay で、滞在が overstay 倍（既定 1.4）
//   ・突発的な降雨   … 1日ごとに確率 pRain で、その日のどこかの時刻から雨。
//                      以後の屋外の立ち寄り（packages/core/src/replan.js の indoorness が低いもの）は見送り
//
// 時計の進め方は tabisaki simulate（packages/journey/simulate.mjs）と同じです。

import { simulateOnce, prng, hm } from "./simulate.mjs";
import { indoorness, pickIndoorAlternative } from "../core/src/replan.js";
import { haversineKm } from "../core/src/feasibility.js";

const MIN = 60000;

export const CHAOS_DEFAULTS = Object.freeze({
  runs: 1000, seed: 1,
  pDelay: 0.25, delayMax: 30,
  pOverstay: 0.2, overstay: 1.4,
  pRain: 0.15,
  /** 帰りがこの分数までの遅れなら「回りきれた」と数えます（最後の電車の遅れは旅程の弱さではないため）。 */
  graceMin: 30,
});
export const CHAOS_LIMITS = Object.freeze({ runs: [10, 20000], delayMax: [5, 180], graceMin: [0, 240] });

/** 回りきれたか: 立ち寄りがすべて成り立ち、帰りの遅れが graceMin 以内。 */
export function isComplete(run, graceMin = CHAOS_DEFAULTS.graceMin) {
  return run.problems.every((p) => p.kind === "late_return" && run.overMin <= graceMin);
}
/** 屋外とみなす境目（replan.js の OUTDOOR_LIMIT と同じ）。 */
export const OUTDOOR_LIMIT = 0.35;
/** カプセルに焼き込む分岐。 */
export const BRANCHES = Object.freeze([
  { key: "delay15", label: "電車が15分遅れた", extraMin: 15 },
  { key: "delay30", label: "電車が30分遅れた", extraMin: 30 },
  { key: "rain", label: "急に雨が降ってきた", rain: true },
]);

const isOutdoor = (place) => indoorness(place) < OUTDOOR_LIMIT;
const spotItems = (itin) => (itin.days ?? []).flatMap((d, di) => (d.items ?? []).map((it, ii) => ({ it, di, ii })))
  .filter((x) => x.it.kind === "spot");

/** 1回ぶんの障害の筋書き（乱数から決めます）。 */
function drawScenario(itinerary, random, o) {
  const rainFrom = new Map();
  (itinerary.days ?? []).forEach((d, di) => {
    const items = d.items ?? [];
    if (!items.length || random() >= o.pRain) return;
    const a = new Date(items[0].start).getTime();
    const b = new Date(items[items.length - 1].end).getTime();
    rainFrom.set(di, a + random() * Math.max(0, b - a));
  });
  return { rainFrom, faults: [] };
}

/** 筋書きを simulateOnce の perturb にします。入れた障害は sc.faults に書き残します。 */
function perturbFor(sc, random, o) {
  return ({ item, day, index, begin }) => {
    if (item.kind === "transit" && random() < o.pDelay) {
      const extraMin = 5 + Math.round(random() * (o.delayMax - 5));
      sc.faults.push({ type: "delay", day, index, title: item.title, extraMin });
      return { extraMin };
    }
    if (item.kind === "spot") {
      const rain = sc.rainFrom.get(day);
      if (rain !== undefined && begin.getTime() >= rain && isOutdoor(item.place)) {
        sc.faults.push({ type: "rain", day, index, title: item.title });
        return { outage: "急な雨で、屋外のため見送り" };
      }
      if (random() < o.pOverstay) {
        sc.faults.push({ type: "overstay", day, index, title: item.title });
        return { dwellFactor: o.overstay };
      }
    }
    return null;
  };
}

/** 完遂確率の 95% 区間（Wilson）。 */
export function wilson(k, n, z = 1.96) {
  if (!n) return [0, 0];
  const p = k / n;
  const d = 1 + z * z / n;
  const c = (p + z * z / (2 * n)) / d;
  const h = (z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}

function opts(o = {}) {
  const r = { ...CHAOS_DEFAULTS, ...Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) };
  for (const [k, [lo, hi]] of Object.entries(CHAOS_LIMITS)) {
    if (!Number.isFinite(r[k]) || r[k] < lo || r[k] > hi) {
      throw Object.assign(new Error(`${k} は ${lo}〜${hi} で指定してください`), { exitCode: 2, code: "invalid_input" });
    }
  }
  return r;
}

/** 障害を入れて runs 回たどり、成り立った割合だけを返します（SPOF の試算用の軽い版）。 */
function completionRate(itinerary, request, o, extra = {}) {
  const random = prng(o.seed);
  let ok = 0;
  for (let i = 0; i < o.runs; i++) {
    const sc = drawScenario(itinerary, random, o);
    const p = perturbFor(sc, random, o);
    const r = simulateOnce(itinerary, request, { perturb: (x) => extra.perturb?.(x) ?? p(x) });
    if (isComplete(r, o.graceMin)) ok++;
  }
  return ok / o.runs;
}

/**
 * カオス・テスト。
 * @param {object} itinerary core.plan の itinerary
 * @param {{arriveBy: Date|string}} request
 * @returns {{runs:number, completion:number, ci95:number[], causes:object, trouble:object[], spof:object[], baseOk:boolean}}
 */
export function chaosTest(itinerary, request, options = {}) {
  const o = opts(options);
  const random = prng(o.seed);
  let ok = 0;
  let strict = 0;
  const causes = { delay: 0, overstay: 0, rain: 0 };
  const trouble = new Map();
  for (let i = 0; i < o.runs; i++) {
    const sc = drawScenario(itinerary, random, o);
    const r = simulateOnce(itinerary, request, { perturb: perturbFor(sc, random, o) });
    if (r.ok) strict++;
    if (isComplete(r, o.graceMin)) { ok++; continue; }
    // 崩れた回は、最初の問題より前に入った障害を原因として数えます。
    const first = r.problems[0];
    const before = sc.faults.filter((f) => f.day <= first.day - 1);
    for (const t of new Set(before.map((f) => f.type))) causes[t]++;
    for (const p of r.problems) {
      const k = `${p.kind}\u0000${p.title}`;
      trouble.set(k, (trouble.get(k) ?? 0) + 1);
    }
  }
  const baseOk = isComplete(simulateOnce(itinerary, request), o.graceMin);
  const completion = ok / o.runs;

  // 単一障害点: その立ち寄りを外したとき、完遂確率がどれだけ上がるか（同じ乱数の種で比べます）。
  const light = { ...o, runs: Math.min(o.runs, 300) };
  const baseLight = completionRate(itinerary, request, light);
  const spof = [];
  for (const { it, di, ii } of spotItems(itinerary)) {
    const prev = (itinerary.days[di].items ?? [])[ii - 1];
    const without = completionRate(itinerary, request, light, {
      perturb: ({ day, index }) => (day === di && (index === ii || (index === ii - 1 && prev?.kind === "transit")) ? { skip: true } : undefined),
    });
    if (without - baseLight >= 0.02) spof.push({ title: it.title, spotId: it.spotId ?? null, day: di + 1, gain: without - baseLight, without });
  }
  spof.sort((a, b) => b.gain - a.gain);
  return {
    runs: o.runs, seed: o.seed, completion, ci95: wilson(ok, o.runs), baseOk,
    /** 帰りの遅れを1分も許さないときの割合。 */
    strictCompletion: strict / o.runs,
    conditions: { pDelay: o.pDelay, delayMax: o.delayMax, pOverstay: o.pOverstay, overstay: o.overstay, pRain: o.pRain, graceMin: o.graceMin },
    failedRuns: o.runs - ok,
    causes,
    trouble: [...trouble].map(([k, n]) => { const [kind, title] = k.split("\u0000"); return { kind, title, rate: n / o.runs }; })
      .sort((a, b) => b.rate - a.rate).slice(0, 8),
    spof: spof.slice(0, 3),
  };
}

// --- 圏外サバイバル・カプセル（分岐ツリーの事前計算） ----------------------

const iso = (d) => (d ? new Date(d).toISOString() : null);

/** 1回たどった結果を、カプセルに入れる軽い時刻表にします。 */
function timeline(run, swaps = new Map()) {
  return run.days.map((d) => ({
    day: d.n,
    items: d.rows.filter((r) => r.status !== "skipped").map((r) => ({
      kind: r.kind, title: swaps.get(r.title) ?? r.title, start: iso(r.start), end: iso(r.end),
      status: r.status, note: r.note || null,
    })),
  }));
}

/**
 * 「ここで +X 分遅れたら」「ここから雨なら」の組み直しを1つ求めます。
 * 遅れは、後ろの立ち寄りを点の低い順に飛ばして、帰りの時刻と営業時間を守れるまで減らします。
 * 雨は、以後の屋外の立ち寄りを近くの屋内に入れ替え（無ければ飛ばし）ます。
 */
export function recoverBranch(itinerary, request, at, branch, { candidates = [] } = {}) {
  const items = itinerary.days[at.day].items;
  const later = spotItems(itinerary).filter((x) => x.di > at.day || (x.di === at.day && x.ii > at.index));
  const skip = new Set();
  const swaps = new Map();
  // 遅れが入る移動: 立ち寄りのあとならその次の移動、出発前ならいちばん初めの移動。
  const delayIndex = items[at.index].kind === "transit" ? at.index : at.index + 1;
  if (branch.rain) {
    const used = new Set(spotItems(itinerary).map((x) => x.it.spotId ?? x.it.place?.id).filter(Boolean));
    for (const x of later) {
      if (!isOutdoor(x.it.place)) continue;
      const near = candidates.filter((c) => haversineKm(c, x.it.place ?? {}) <= 2);
      const alt = pickIndoorAlternative(x.it.place, near, { exclude: used });
      if (alt) { swaps.set(x.it.title, alt.name); used.add(alt.id); } else skip.add(`${x.di}:${x.ii}`);
    }
  }
  const run = () => simulateOnce(itinerary, request, {
    perturb: ({ item, day, index }) => {
      if (day === at.day && index === delayIndex && item.kind === "transit" && branch.extraMin) return { extraMin: branch.extraMin };
      if (skip.has(`${day}:${index}`)) return { skip: true };
      // 飛ばした立ち寄りへ向かう移動も飛ばします（前の場所から次の場所へ直接向かう近似）。
      const next = itinerary.days[day].items[index + 1];
      if (item.kind === "transit" && next?.kind === "spot" && skip.has(`${day}:${index + 1}`)) return { skip: true };
      return undefined;
    },
  });
  let r = run();
  // 遅れの吸収: 飛ばすなら、旅程の後ろのほう・推定の営業時間・屋外の順に飛ばします（必ず行く場所は最後）。
  const order = later.filter((x) => !skip.has(`${x.di}:${x.ii}`)).slice().reverse();
  while (!r.ok && order.length) {
    const failing = r.problems.find((p) => p.kind !== "late_return");
    const target = failing ? order.find((x) => x.it.title === failing.title) ?? order[0] : order[0];
    order.splice(order.indexOf(target), 1);
    skip.add(`${target.di}:${target.ii}`);
    r = run();
  }
  const dropped = later.filter((x) => skip.has(`${x.di}:${x.ii}`)).map((x) => x.it.title);
  let action;
  if (!r.ok) action = "どこを飛ばしても帰りの時刻に間に合いません。帰りの便を遅らせるか、宿を探してください。";
  else if (!dropped.length && !swaps.size) action = branch.rain ? "このあとは屋内か雨でも回れる場所なので、予定どおりで大丈夫です。"
    : `予定どおりで間に合います（帰りまで余り ${-r.overMin} 分）。`;
  else {
    const parts = [...swaps].map(([a, b]) => `「${a}」の代わりに「${b}」（屋内）へ行きます。`);
    if (dropped.length) parts.push(`${dropped.map((t) => `「${t}」`).join("・")}は飛ばします。`);
    action = `${parts.join("")}これで帰りの時刻に間に合います。`;
  }
  return { ok: r.ok, action, dropped, swaps: Object.fromEntries(swaps), returnAt: iso(r.returnAt), timeline: timeline(r, swaps) };
}

/**
 * 分岐ツリーを事前に計算します。節（node）は「この予定を終えたところ」、枝は BRANCHES の出来事です。
 * 同じ組み直しになる枝はまとめて1つにし、カプセルを小さくします。
 */
export function compileFallback(itinerary, request, { candidates = [], title = itinerary.title ?? "旅程" } = {}) {
  const nodes = [];
  (itinerary.days ?? []).forEach((d, di) => {
    (d.items ?? []).forEach((it, ii) => {
      // 決める時点は、立ち寄りを終えたところと、最初の出発の前。
      if (!(it.kind === "spot" || (di === 0 && ii === 0))) return;
      const at = { day: di, index: ii };
      const events = {};
      for (const b of BRANCHES) {
        const leg = it.kind === "transit" ? it : d.items[ii + 1];
        if (b.extraMin && leg?.kind !== "transit") continue;
        events[b.key] = recoverBranch(itinerary, request, at, b, { candidates });
      }
      nodes.push({ id: `d${di + 1}-${ii}`, day: di + 1, after: it.title, at: iso(it.end), events });
    });
  });
  const base = simulateOnce(itinerary, request);
  return {
    version: 1, kind: "tabisaki-fallback-capsule", title,
    compiledAt: new Date().toISOString(),
    deadline: iso(request.arriveBy),
    branches: BRANCHES.map(({ key, label }) => ({ key, label })),
    base: timeline(base),
    nodes,
    notes: [
      "移動の時間は旅程を組んだときの目安です（実際の時刻表ではありません）",
      "雨の入れ替え先は、近く（2km 以内）の屋内の収録スポットです。営業は現地でご確認ください",
    ],
  };
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** カプセルを、通信なしで開ける1枚の HTML にします（外部ファイル・外部の通信なし）。 */
export function capsuleHtml(capsule) {
  // </script> を閉じさせないよう、< を < にして埋め込みます。
  const data = JSON.stringify(capsule).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="ja"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>${esc(capsule.title)}（圏外カプセル）</title>
<style>
body{font:16px/1.55 system-ui,-apple-system,"Hiragino Sans",sans-serif;margin:0;padding:16px;background:#f7f5f0;color:#222}
h1{font-size:1.15rem;margin:0 0 4px}small{color:#666}
select,button{font:inherit;padding:8px 10px;margin:4px 4px 4px 0;border-radius:8px;border:1px solid #bbb;background:#fff}
button[aria-pressed=true]{background:#1f4e79;color:#fff;border-color:#1f4e79}
.card{background:#fff;border-radius:12px;padding:12px 14px;margin:12px 0;box-shadow:0 1px 3px #0002}
.act{font-weight:600}.ng{color:#a3261a}li{margin:2px 0}.t{font-variant-numeric:tabular-nums;color:#555;margin-right:6px}
@media (prefers-color-scheme:dark){body{background:#151515;color:#eee}.card{background:#222}select,button{background:#2a2a2a;color:#eee;border-color:#444}small,.t{color:#aaa}}
</style></head><body>
<h1>${esc(capsule.title)}</h1>
<small>圏外でも開けます。出発前（${esc(capsule.compiledAt.slice(0, 10))}）に計算した組み直しです。</small>
<div class="card"><label>いまどこ？<br><select id="node"></select></label><div id="ev"></div></div>
<div class="card" id="out"></div>
<small id="notes"></small>
<script>
const C=${data};
const tz={timeZone:"Asia/Tokyo",hour:"2-digit",minute:"2-digit",hour12:false};
const t=(s)=>s?new Date(s).toLocaleTimeString("ja-JP",tz):"";
const sel=document.getElementById("node"),ev=document.getElementById("ev"),out=document.getElementById("out");
C.nodes.forEach((n,i)=>{const o=document.createElement("option");o.value=i;o.textContent=n.day+"日目 "+t(n.at)+" 「"+n.after+"」のあと";sel.append(o);});
let cur="base";
function show(){const n=C.nodes[sel.value];ev.innerHTML="";
 const b0=document.createElement("button");b0.textContent="予定どおり";b0.setAttribute("aria-pressed",cur==="base");b0.onclick=()=>{cur="base";show()};ev.append(b0);
 C.branches.forEach(b=>{if(!n.events[b.key])return;const x=document.createElement("button");x.textContent=b.label;x.setAttribute("aria-pressed",cur===b.key);x.onclick=()=>{cur=b.key;show()};ev.append(x);});
 const e=cur==="base"?null:n.events[cur];const tl=e?e.timeline:C.base;out.innerHTML="";
 if(e){const p=document.createElement("p");p.className="act"+(e.ok?"":" ng");p.textContent=e.action;out.append(p);}
 tl.forEach(d=>{const h=document.createElement("h2");h.style.fontSize="1rem";h.textContent=d.day+"日目";out.append(h);const ul=document.createElement("ul");
  d.items.forEach(it=>{const li=document.createElement("li");const s=document.createElement("span");s.className="t";s.textContent=t(it.start);li.append(s,document.createTextNode(it.title+(it.status!=="ok"?"（"+(it.note||it.status)+"）":"")));if(it.status!=="ok")li.className="ng";ul.append(li);});out.append(ul);});
}
sel.onchange=()=>{show()};show();
document.getElementById("notes").textContent=C.notes.join("。")+"。";
</script></body></html>
`;
}

const KIND_J = { closed: "休み", missed: "入れない", short: "短い", late_return: "帰りが遅い", outage: "雨で見送り" };

/** 人が読む形。 */
export function chaosText(label, r) {
  const pct = (x) => `${Math.round(x * 100)}%`;
  const out = [`${label}: 完遂確率 ${pct(r.completion)}（${r.runs}回・95%区間 ${pct(r.ci95[0])}〜${pct(r.ci95[1])}。帰りの遅れ ${r.conditions.graceMin} 分までは成立）`];
  if (!r.baseOk) out.push("  ※ 障害なしでも成り立っていません");
  if (r.failedRuns) {
    const c = r.causes;
    out.push(`  崩れた ${r.failedRuns} 回の原因（重複あり）: 遅延 ${c.delay}・滞在の延長 ${c.overstay}・急な雨 ${c.rain}`);
  }
  for (const t of r.trouble.slice(0, 3)) out.push(`  ${pct(t.rate)} 「${t.title}」${KIND_J[t.kind] ?? t.kind}`);
  if (r.spof.length) {
    const s = r.spof[0];
    out.push(`  単一障害点: 「${s.title}」（外すと完遂確率 ${pct(s.without - s.gain)} → ${pct(s.without)}）`);
  } else out.push("  単一障害点: 目立つものはありません");
  return out.join("\n") + "\n";
}

export { hm };
