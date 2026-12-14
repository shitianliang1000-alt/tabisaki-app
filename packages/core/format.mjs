// 組んだ旅程を、文字にする（Markdown・ふつうの文・JSON・CSV）。
// 時刻はすべて日本時間で出します（走らせる端末の時間帯によらず）。
// 決まった文は locales/*.json から引きます（{ lang: "en" } で英語。docs/i18n.md）。
// スポットの名前など、収録データの文は原文のままです。

import { i18nFor } from "./locales.mjs";
import { attributionText, itineraryLicenseSummary, sourcesOf, spotOfItem } from "./src/provenance.js";

const ja = i18nFor("ja");
export const hm = ja.time;

/** 旅程を、行の並びにします（形式によらない中身）。 */
export function rows(itinerary) {
  return (itinerary.days ?? []).map((day, i) => ({
    n: i + 1,
    date: day.date ?? day.items?.[0]?.start,
    items: (day.items ?? []).map((it) => ({
      kind: it.kind,
      start: it.start,
      end: it.end,
      title: it.title,
      detail: it.detail ?? "",
      hours: it.kind === "spot" ? (it.hoursText ?? "") : "",
      estimated: Boolean(it.estimated),
      km: it.kind === "transit" && Number.isFinite(it.km) ? it.km : null,
      // どこから来たデータか（#426）。収録の1件が付いている行にだけ出ます。
      ...(spotOfItem(it) ? { sources: sourcesOf(spotOfItem(it)) } : {}),
    })),
  }));
}

const mark = { spot: "📍", meal: "🍴", transit: "🚃", lodging: "🛏", rest: "☕" };

/** 手元の LLM を使ったときの一言（使えなかったときは、そう書きます）。 */
function aiLine(ai, i) {
  if (!ai) return null;
  return ai.used ? i.t("plan.aiLocal", { model: ai.model })
    : i.t("plan.aiLocalFailed", { model: ai.model, error: ai.error ?? "" });
}

export function toMarkdown({ request, itinerary, ai }, { lang } = {}) {
  const i = i18nFor(lang);
  const out = [];
  out.push(`# ${itinerary.title ?? i.t("plan.title")}`, "");
  out.push(`- ${i.t("plan.wish", { wish: request.wish })}`);
  out.push(`- ${i.t("plan.depart", { from: request.origin.name, date: i.date(request.departAt), time: i.time(request.departAt) })}`);
  out.push(`- ${i.t("plan.days", { n: request.days })}`);
  if (Number.isFinite(itinerary.totalCostYen)) out.push(`- ${i.t("plan.cost", { cost: i.yen(itinerary.totalCostYen) })}`);
  if (ai) out.push(`- ${aiLine(ai, i)}`);
  out.push("");
  if (itinerary.headline) out.push(`> ${itinerary.headline}`, "");
  for (const day of rows(itinerary)) {
    out.push(`## ${day.date ? i.t("plan.dayWithDate", { n: day.n, date: i.date(day.date) }) : i.t("plan.day", { n: day.n })}`, "");
    out.push(i.t("plan.tableHead"), "| --- | --- | --- | --- |");
    for (const it of day.items) {
      const memo = [it.hours, it.km !== null ? i.km(it.km) : ""].filter(Boolean).join("・");
      const cell = (s) => String(s).replace(/\|/g, "｜").replace(/\n/g, " ");
      const when = i.t("plan.timeRange", { start: i.time(it.start), end: i.time(it.end) });
      out.push(`| ${when} | ${mark[it.kind] ?? ""} | ${cell(it.title)} | ${cell(memo)} |`);
    }
    out.push("");
  }
  const warn = [...(itinerary.warnings ?? []), ...(itinerary.hoursWarnings ?? [])].map((w) => (typeof w === "string" ? w : w?.message)).filter(Boolean);
  if (warn.length) out.push(`## ${i.t("plan.warnings")}`, "", ...warn.map((w) => `- ${w}`), "");
  out.push("---", "", i.t("plan.footer"));
  // 出典は、使ったデータから自動で付けます（#426）。
  const credit = attributionText(itineraryLicenseSummary(itinerary, { lang: i.lang }), { lang: i.lang });
  if (credit) out.push("", credit);
  return out.join("\n") + "\n";
}

export function toPlainText({ request, itinerary, ai }, { lang } = {}) {
  const i = i18nFor(lang);
  const out = [i.t("plan.plainTitle", { title: itinerary.title ?? i.t("plan.title"), from: request.origin.name, n: request.days })];
  if (ai) out.push(aiLine(ai, i));
  for (const day of rows(itinerary)) {
    out.push("", day.date ? i.t("plan.dayPlain", { n: day.n, date: i.date(day.date) }) : i.t("plan.day", { n: day.n }));
    for (const it of day.items) out.push(`  ${i.time(it.start)}  ${it.title}`);
  }
  const credit = attributionText(itineraryLicenseSummary(itinerary, { lang: i.lang }), { lang: i.lang });
  if (credit) out.push("", credit);
  return out.join("\n") + "\n";
}

export function toJson({ request, itinerary, ai }) {
  return JSON.stringify({
    version: 1,
    request: {
      wish: request.wish, from: request.origin.name, days: request.days,
      departAt: new Date(request.departAt).toISOString(), arriveBy: new Date(request.arriveBy).toISOString(),
      transport: request.transport,
    },
    title: itinerary.title ?? null,
    totalCostYen: itinerary.totalCostYen ?? null,
    ...(ai ? { ai } : {}),
    days: rows(itinerary),
    // 使ったデータの出どころ・ライセンス・書くべき表記（#426）。
    license_summary: itineraryLicenseSummary(itinerary),
  }, null, 2) + "\n";
}

/** CSV の1つの欄（「,」「"」・改行を含むものは引用し、式として読まれる頭の字は ' で止める）。 */
export function csvCell(v) {
  let t = v == null ? "" : String(v);
  // 表計算ソフトが =・+・-・@ で始まる欄を式として動かすのを止めます（CSV injection）。
  if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`;
  return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

/**
 * 旅程を CSV にします（#378）。Excel・Google スプレッドシート・Notion にそのまま取り込めます。
 * 先頭に BOM を付けるので、Excel でも字化けしません。時刻は日本時間の HH:MM です。
 */
export function toCsv({ itinerary }) {
  const head = ["日目", "日付", "開始", "終了", "種類", "名前", "詳しく", "営業時間", "移動km", "推定", "出どころ"];
  const lines = [head];
  const date = (t) => (t ? new Date(new Date(t).getTime() + 9 * 3600e3).toISOString().slice(0, 10) : "");
  for (const d of rows(itinerary)) {
    for (const it of d.items) {
      lines.push([d.n, date(d.date), it.start ? hm(it.start) : "", it.end ? hm(it.end) : "", it.kind, it.title ?? "",
        it.detail, it.hours, it.km == null ? "" : Math.round(it.km * 10) / 10, it.estimated ? "はい" : "", (it.sources ?? []).join(" ")]);
    }
  }
  return "\ufeff" + lines.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
