// 共有された旅程を、アプリが無くても読めるようにする（trip.html、#514）。
//
// サイトのブラウザ版（/app）をやめたので、アプリから共有したリンクの行き先をこのページにしました。
//
//   ・`#t=…`  画面に出ていた旅程そのもの（js/snapshot.js）。読み取り専用で並べます。
//   ・`?p=…`  条件だけのリンク（前の Web 版のもの）。条件を並べ、旅さきで組む方法を案内します。
//
// 旅程はリンクの # の後ろにあり、ブラウザはそこをサーバーへ送りません。このページも
// どこにも送りません（外へ出る fetch はありません）。書き込みは textContent だけです。

import { tripCodeFrom, unpackTrip } from "./snapshot.js";

const MARK = { transit: "移動", spot: "立寄", meal: "食事", lodging: "宿", luggage: "荷物", arrive: "着" };
const TZ = "Asia/Tokyo";

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = String(text);
  return e;
}

/** 日本時間の「9:05」。読めなければ「--:--」。 */
export function hm(v) {
  const t = new Date(v);
  if (!v || Number.isNaN(t.getTime())) return "--:--";
  const p = new Intl.DateTimeFormat("ja-JP", { timeZone: TZ, hour: "numeric", minute: "2-digit", hourCycle: "h23" }).formatToParts(t);
  const g = (k) => p.find((x) => x.type === k)?.value ?? "";
  return `${Number(g("hour"))}:${g("minute")}`;
}

/** 日本時間の「12月14日(日)」。 */
export function dayLabel(v) {
  const t = new Date(v);
  if (!v || Number.isNaN(t.getTime())) return "";
  return new Intl.DateTimeFormat("ja-JP", { timeZone: TZ, month: "long", day: "numeric", weekday: "short" }).format(t);
}

/** 旅程（凍結した itin）を、日ごとの行の並びにします。DOM に触らないので試せます。 */
export function tripRows(itin) {
  const days = Array.isArray(itin?.days) ? itin.days : [];
  return days.map((d, i) => ({
    label: [days.length > 1 ? `${i + 1}日目` : "", dayLabel(d?.date)].filter(Boolean).join(" ") || "旅程",
    items: (Array.isArray(d?.items) ? d.items : [])
      .filter((it) => it && it.kind !== "free")
      .map((it) => {
        const sub = [];
        if (it.kind === "meal" && (it.food?.spotName || it.food?.dish)) sub.push(it.food.spotName ?? it.food.dish);
        if (it.kind === "transit" && it.detail) sub.push(it.detail);
        if (it.backup?.text) sub.push(`代わり: ${it.backup.text}`);
        return { time: hm(it.start), mark: MARK[it.kind] ?? "", title: String(it.title ?? "").trim(), sub };
      }),
  }));
}

/** 前の Web 版の条件のリンク（?p=）。base64url の JSON。読めなければ null。 */
export function readConditions(code) {
  try {
    const b64 = String(code).replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(b64);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    const v = JSON.parse(new TextDecoder().decode(bytes));
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

/** 条件を、見出しと値の組にします。 */
export function conditionRows(v) {
  const rows = [];
  const add = (k, x) => { const s = String(x ?? "").trim(); if (s) rows.push([k, s.slice(0, 300)]); };
  add("したいこと", v?.note);
  add("出発", v?.from);
  add("帰り", v?.to);
  add("出発の時刻", v?.dep);
  add("着きたい時刻", v?.arr);
  if (Array.isArray(v?.purposes)) add("目的", v.purposes.join("・"));
  if (Array.isArray(v?.genres)) add("ジャンル", v.genres.join("・"));
  add("宿", v?.lodging);
  return rows;
}

function showError(body, title, text) {
  document.getElementById("trip-title").textContent = title;
  body.replaceChildren(el("p", "trip-error", text));
}

function showTrip(body, trip) {
  const itin = trip.itin ?? {};
  const title = itin.title || trip.title || "旅程";
  document.title = `${title} | 旅さき`;
  document.getElementById("trip-title").textContent = title;
  if (itin.subtitle) document.getElementById("trip-lead").textContent = itin.subtitle;
  const out = [];
  for (const d of tripRows(itin)) {
    const sec = el("section", "trip-day");
    sec.append(el("h2", null, d.label));
    const ul = el("ul", "trip-items");
    for (const it of d.items) {
      const li = el("li", "trip-item");
      li.append(el("span", "trip-time", it.time), el("span", "trip-mark", it.mark), el("span", "trip-what", it.title));
      for (const s of it.sub) li.append(el("span", "trip-sub", s));
      ul.append(li);
    }
    sec.append(ul);
    out.push(sec);
  }
  body.replaceChildren(...out);
}

function showConditions(body, v) {
  document.getElementById("trip-title").textContent = "共有された旅の条件";
  document.getElementById("trip-lead").textContent =
    "このリンクには、旅程ではなく条件だけが入っています。旅程にするには、旅さき（端末版・アプリ版）で組んでください。";
  const dl = el("dl", "trip-cond");
  for (const [k, x] of conditionRows(v)) dl.append(el("dt", null, k), el("dd", null, x));
  const cmd = `./tabisaki plan ${JSON.stringify(String(v?.note ?? "").slice(0, 200))}${v?.from ? ` --from=${String(v.from).replace(/\s/g, "")}` : ""}`;
  const fig = el("figure", "code");
  const cap = el("figcaption");
  cap.append(el("span", null, "端末版で組むとき"));
  fig.append(cap, el("pre", null, cmd));
  body.replaceChildren(dl, fig);
}

async function boot() {
  const body = document.getElementById("trip-body");
  if (!body) return;
  const code = tripCodeFrom(location.hash);
  if (code) {
    const out = await unpackTrip(code);
    if (out.ok && out.trip?.itin) showTrip(body, out.trip);
    else showError(body, "旅程を開けませんでした", out.error ?? "旅程のリンクではないようです。");
    return;
  }
  const p = new URLSearchParams(location.search).get("p");
  if (p) {
    const v = readConditions(p);
    if (v) showConditions(body, v);
    else showError(body, "条件を読めませんでした", "リンクが途中で切れているようです。送ってくれた人に、もう一度送ってもらってください。");
    return;
  }
  showError(body, "旅程が入っていません", "このページは、旅さきで共有された旅程のリンクを開くためのものです。");
}

if (typeof document !== "undefined" && typeof location !== "undefined") {
  boot();
  addEventListener("hashchange", boot);
}
