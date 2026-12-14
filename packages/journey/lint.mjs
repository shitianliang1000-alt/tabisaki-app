// tabisaki lint / tabisaki fmt（旅程ファイルの検査と、決まった形への書き直し）。#364
//
// lint は、旅程を組む前に分かるまちがいと気がかりを出します。
//   error   … このままでは組めない（YAML として読めない・形が違う・時刻の前後が逆）
//   warning … 組めるが、たぶん思ったとおりにならない（過去の日付・休みの日・遠すぎる移動 など）
//   format  … 書きかたの形だけの違い。tabisaki fmt で直せます（自動で直せるのはこれだけ）
//
// fmt は、項目の並び（schema.mjs の FIELDS の順）・字下げ（空白2つ）・引用のつけかたを
// 決まった形にします。何度かけても同じ結果になります（冪等）。値は変えません。
// ファイルの先頭の注釈（# の行）は残します。本文の途中の注釈は残せないので、
// 本文に注釈があるときは書き直さず、--drop-comments を付けたときだけ消して書きます。

import { parseYaml, stringifyYaml, YamlError } from "./yaml.mjs";
import { validate, withDefaults, fieldOrder } from "./schema.mjs";
import { hoursFor } from "../core/src/hours.js";

/** 検査の決まり。code は CI で読むための固定の名前です（docs/journey-as-code.md に一覧）。 */
export const LINT_RULES = {
  "yaml-syntax": { level: "error", doc: "YAML として読めない" },
  schema: { level: "error", doc: "項目の形・値が違う、知らない項目、要る項目が無い" },
  "time-order": { level: "error", doc: "日帰りなのに、帰りの時刻が出発の時刻より前（か同じ）" },
  "short-day": { level: "warning", doc: "日帰りで、出発から帰りまでが3時間に満たない" },
  "date-past": { level: "warning", doc: "出発日が今日より前" },
  "date-far": { level: "warning", doc: "出発日が1年より先（時刻表・営業日が分からない）" },
  "too-many-must": { level: "warning", doc: "must_visit の数が max_spots_per_day × 日数 を超える" },
  duplicate: { level: "warning", doc: "must_visit・avoid に同じ名前が2回ある" },
  "unknown-spot": { level: "warning", doc: "must_visit・avoid の名前が収録に無い（tabisaki build は止まります）" },
  "closed-day": { level: "warning", doc: "must_visit の場所が、旅のどの日も休み" },
  "far-leg": { level: "warning", doc: "must_visit の場所が、ほかのどこからも max_leg_minutes では着かないほど遠い" },
  format: { level: "format", doc: "書きかたの形が tabisaki fmt の形と違う（tabisaki fmt --write で直ります）" },
};

const DAY_MS = 86400000;

/** 今日の日付（日本時間、YYYY-MM-DD）。 */
export function todayJst(now = new Date()) {
  return new Date(now.getTime() + 9 * 3600000).toISOString().slice(0, 10);
}

const minutesOf = (hm) => { const [h, m] = String(hm).split(":").map(Number); return h * 60 + m; };

/** ふたつの点の直線距離（km）。 */
function km(a, b) {
  const r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r;
  const dLng = (b.lng - a.lng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

// 直線距離から見た、移動の手段ごとのいちばん速い目安（km/時）。これでも着かないものだけを出します。
const FASTEST_KMH = { walk: 5, local: 30, car: 80, transit: 200, any: 200 };

// ---- 書きかた（fmt） ----

/** 先頭の注釈（# の行と空行）と、本文に分けます。 */
function splitHeader(text) {
  const lines = String(text).replace(/^﻿/, "").split(/\r?\n/);
  let i = 0;
  while (i < lines.length && (lines[i].trim() === "" || lines[i].trimStart().startsWith("#"))) i++;
  const header = lines.slice(0, i).map((l) => l.trimEnd());
  while (header.length && header[header.length - 1] === "") header.pop();
  while (header.length && header[0] === "") header.shift();
  return { header, body: lines.slice(i) };
}

/** 本文の中の注釈の行の数（行の頭の # と、値の後ろの「 #」）。 */
function bodyComments(body) {
  let n = 0;
  let inBlock = -1; // | や > の複数行の文の中（その字下げ）。中の # は文字です。
  for (const raw of body) {
    const indent = raw.length - raw.trimStart().length;
    const t = raw.trim();
    if (inBlock >= 0) {
      if (t === "" || indent > inBlock) continue;
      inBlock = -1;
    }
    if (t.startsWith("#")) { n++; continue; }
    if (/(?:^|\s)#/.test(t.replace(/"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'/g, '""'))) n++;
    if (/:\s*[|>][-+]?\s*(?:#.*)?$/.test(t)) inBlock = indent;
  }
  return n;
}

/**
 * 旅程ファイルを決まった形に書き直します。
 * @param {string} text
 * @returns {{text: string, changed: boolean, droppedComments: number}}
 * @throws {YamlError} YAML として読めないとき
 */
export function formatJourney(text) {
  const src = String(text);
  const doc = parseYaml(src);
  const { header, body } = splitHeader(src);
  const yaml = doc === null || typeof doc !== "object" ? stringifyYaml(doc) : stringifyYaml(doc, { order: fieldOrder });
  const out = (header.length ? header.join("\n") + "\n" : "") + yaml;
  return { text: out, changed: out !== src, droppedComments: bodyComments(body) };
}

// ---- 検査（lint） ----

function push(problems, code, path, message, line = null) {
  problems.push({ level: LINT_RULES[code].level, code, path, line, message });
}

/**
 * 旅程ファイルを検査します。
 * @param {string} text ファイルの中身
 * @param {{today?: string, kb?: {spotsById: Map<string, object>}|null,
 *          findSpot?: (kb: object, name: string) => {spot: object|null, near: string[]},
 *          lineOf?: (text: string, where: string) => number|null}} [opts]
 *   kb を渡すと、must_visit・avoid の名前と、営業日・距離も確かめます。
 * @returns {{problems: {level: string, code: string, path: string, line: number|null, message: string}[],
 *            errors: number, warnings: number, formatted: boolean}}
 */
export function lintJourney(text, { today = todayJst(), kb = null, findSpot = null, lineOf = () => null } = {}) {
  const problems = [];
  let doc;
  try {
    doc = parseYaml(text);
  } catch (e) {
    if (!(e instanceof YamlError)) throw e;
    push(problems, "yaml-syntax", "", e.reason, e.line ?? null);
    return summarize(problems, false);
  }
  for (const p of validate(doc)) push(problems, "schema", p.path, p.message, lineOf(text, p.path));

  const formatted = !formatJourney(text).changed;
  if (!formatted) push(problems, "format", "", "書きかたの形が決まった形と違います（tabisaki fmt --write で直ります）");

  // 形が違うと、下の検査は読みまちがえるので、ここで止めます。
  if (problems.some((p) => p.level === "error")) return summarize(problems, formatted);

  const def = withDefaults(doc);
  const c = def.constraints;
  const at = (where) => lineOf(text, where);

  // 時刻
  const span = minutesOf(def.back) - minutesOf(def.start);
  if (def.days === 1 && span <= 0) {
    push(problems, "time-order", "back", `日帰りなのに、帰り（${def.back}）が出発（${def.start}）より前か同じです`, at("back"));
  } else if (def.days === 1 && span < 180) {
    push(problems, "short-day", "back", `出発 ${def.start} から帰り ${def.back} まで ${span}分しかありません。移動だけで終わるかもしれません`, at("back"));
  }

  // 日付
  if (def.date) {
    const diff = Math.round((Date.parse(`${def.date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS);
    if (diff < 0) push(problems, "date-past", "date", `出発日 ${def.date} は過ぎています（今日は ${today}）`, at("date"));
    else if (diff > 365) push(problems, "date-far", "date", `出発日 ${def.date} は1年より先です。時刻表や営業日は分かりません`, at("date"));
  }

  // 条件の数・重なり
  for (const key of ["must_visit", "avoid"]) {
    const seen = new Set();
    for (const n of c[key]) {
      if (seen.has(n)) push(problems, "duplicate", `constraints.${key}`, `「${n}」が2回書いてあります`, at(`constraints.${key}`));
      seen.add(n);
    }
  }
  const mustCount = new Set(c.must_visit).size;
  if (c.max_spots_per_day && mustCount > c.max_spots_per_day * def.days) {
    push(problems, "too-many-must", "constraints.must_visit",
      `必ず立ち寄る場所が ${mustCount}か所あり、1日 ${c.max_spots_per_day}か所 × ${def.days}日 に入りきりません`, at("constraints.must_visit"));
  }

  // 収録と照らす（kb があるときだけ）
  if (kb && findSpot) {
    const found = [];
    for (const key of ["must_visit", "avoid"]) {
      for (const name of new Set(c[key])) {
        const r = findSpot(kb, name);
        if (!r.spot) {
          push(problems, "unknown-spot", `constraints.${key}`,
            `「${name}」が収録にありません${r.near.length ? `（近い名前: ${r.near.join("・")}）` : ""}。このままでは tabisaki build が止まります`, at(`constraints.${key}`));
        } else if (key === "must_visit") found.push({ name, spot: r.spot });
      }
    }
    // 営業日: 旅のどの日も休みなら出します（日付が無いと曜日が分からないので見ません）。
    if (def.date) {
      for (const { name, spot } of found) {
        const reasons = [];
        for (let d = 0; d < def.days; d++) {
          const day = new Date(Date.parse(`${def.date}T12:00:00+09:00`) + d * DAY_MS);
          const h = hoursFor(spot, day);
          if (!h.closed) { reasons.length = 0; break; }
          reasons.push(h.reason);
        }
        if (reasons.length) {
          push(problems, "closed-day", "constraints.must_visit",
            `「${name}」は旅の${def.days === 1 ? "日" : "どの日"}も休みです（${[...new Set(reasons)].join("・")}）`, at("constraints.must_visit"));
        }
      }
    }
    // 移動: いちばん近い相手（ほかの must_visit か出発地）まででも、max_leg_minutes では着かないもの。
    if (c.max_leg_minutes && found.length) {
      const origin = findSpot(kb, def.from).spot;
      const places = found.filter(({ spot }) => Number.isFinite(spot.lat) && Number.isFinite(spot.lng));
      const speed = FASTEST_KMH[def.transport] ?? FASTEST_KMH.any;
      for (const p of places) {
        const others = [...places.filter((q) => q !== p).map((q) => q.spot), ...(origin && Number.isFinite(origin.lat) ? [origin] : [])];
        if (!others.length) continue;
        const nearest = Math.min(...others.map((o) => km(p.spot, o)));
        const need = Math.round((nearest / speed) * 60);
        if (need > c.max_leg_minutes) {
          push(problems, "far-leg", "constraints.max_leg_minutes",
            `「${p.name}」はいちばん近い立ち寄り先からも直線で ${Math.round(nearest)}km あり、${def.transport === "walk" ? "歩いて" : ""}${c.max_leg_minutes}分では着きません（速くても約${need}分）`, at("constraints.max_leg_minutes"));
        }
      }
    }
  }
  return summarize(problems, formatted);
}

function summarize(problems, formatted) {
  return {
    problems,
    errors: problems.filter((p) => p.level === "error").length,
    warnings: problems.filter((p) => p.level === "warning").length,
    formatted,
  };
}

const LEVEL_JA = { error: "まちがい", warning: "注意", format: "形" };

/** 端末に出す文。 */
export function lintText(file, result) {
  const lines = result.problems.map((p) => `${file}${p.line ? `:${p.line}` : ""}: ${LEVEL_JA[p.level]} [${p.code}] ${p.path ? `${p.path}: ` : ""}${p.message}`);
  if (!result.problems.length) lines.push(`${file}: 問題なし`);
  return lines.join("\n") + "\n";
}
