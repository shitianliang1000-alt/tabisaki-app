#!/usr/bin/env node
// 旅さき — スポットに優先度（A・B・C）を付け、人の手で補う順番と作業表を作ります
// （Issue #427、統合ドキュメント §3.3 Phase 4）。運用は docs/spot-priority.md。
//
//     node tools/spot_priority.mjs                     # data/spot-priority.json と A の作業表を作る
//     node tools/spot_priority.mjs --check             # 書かずに件数と足りない項目の内訳だけ
//     node tools/spot_priority.mjs --apply=sheet.csv   # 埋めた作業表を確かめる（書かない）
//     node tools/spot_priority.mjs --apply=sheet.csv --write   # kb/ のシャードに書き戻す
//
// 優先度の点（0〜100。生成日時を含めないので、収録が同じなら結果も同じ）
//   人気      … fame_tier（major 45・known 25・hidden 0）＋ fame_score があればその 15%
//   検索の需要 … ウィキペディアの記事がある（10）。閲覧数などの外のデータはまだ使っていません
//   一覧に載る … 都道府県の公式観光サイトの一覧に挙がっている（10）
//   定番      … 定番の回り方（kb/model_courses.json）に入っている（10）・人が補った（kb/curated.json、5）
//   エリアの代表 … エリアの中で上の点の順位が 1〜3 位（15）・4〜10 位（5）
// 行き先にならないもの（宿・閉館・休館中など、packages/core/src/notaspot.js）は外します。
//
// 足りない項目（旅程の計算と画面に要るもの）
//   description（説明）・hours（open/close）・fee・dwell・url（公式サイト）・verified（実在確認）

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { whyNotASpot } from "../packages/core/src/notaspot.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const SIZES = { A: 500, B: 5000 };
export const FIELDS = ["description", "hours", "fee", "dwell", "url", "verified"];
const TIER_POINTS = { major: 45, known: 25, hidden: 0 };
const VERIFIED = /^verified/;

/** エリア内の順位を足す前の点と、その内訳（純関数）。 */
export function baseScore(spot, ctx = {}) {
  const parts = {};
  parts.fame = (TIER_POINTS[spot.fame_tier] ?? 0) + (Number.isFinite(spot.fame_score) ? Math.round(spot.fame_score * 0.15) : 0);
  if (spot.wikipedia || ctx.wikiTitle?.has(spot.id)) parts.demand = 10;
  if (spot.listedIn || spot.listedAs || /tourlist/.test(spot.src ?? "")) parts.listed = 10;
  if (ctx.inCourse?.has(spot.id)) parts.course = 10;
  if (ctx.curated?.has(spot.id)) parts.curated = 5;
  const score = Object.values(parts).reduce((a, b) => a + b, 0);
  return { score, parts };
}

/** 足りない項目（純関数）。 */
export function missingFields(spot, verification) {
  const miss = [];
  if (!spot.description) miss.push("description");
  if (!(Number.isFinite(spot.open) && Number.isFinite(spot.close))) miss.push("hours");
  if (!Number.isFinite(spot.fee)) miss.push("fee");
  if (!Number.isFinite(spot.dwell)) miss.push("dwell");
  if (!spot.url && !spot.osmInfo?.website) miss.push("url");
  if (!VERIFIED.test(verification?.status ?? "")) miss.push("verified");
  return miss;
}

/**
 * 優先度を付けます（純関数）。spots は行き先になるものだけを渡してください。
 * 返り値は点の高い順。同点は id の順（結果がいつも同じになるように）。
 */
export function rankSpots(spots, ctx = {}, sizes = SIZES) {
  const rows = spots.map((s) => ({ spot: s, ...baseScore(s, ctx) }));
  // エリアの代表: エリアの中での順位
  const byRegion = new Map();
  for (const r of rows) {
    if (!byRegion.has(r.spot.regionId)) byRegion.set(r.spot.regionId, []);
    byRegion.get(r.spot.regionId).push(r);
  }
  const cmp = (a, b) => b.score - a.score || (a.spot.id < b.spot.id ? -1 : a.spot.id > b.spot.id ? 1 : 0);
  for (const list of byRegion.values()) {
    list.sort(cmp);
    list.forEach((r, i) => {
      const bonus = i < 3 ? 15 : i < 10 ? 5 : 0;
      if (bonus) { r.parts.region = bonus; r.score += bonus; }
      r.regionRank = i + 1;
    });
  }
  rows.sort(cmp);
  rows.forEach((r, i) => {
    r.rank = i + 1;
    r.tier = i < sizes.A ? "A" : i < sizes.A + sizes.B ? "B" : "C";
    r.missing = missingFields(r.spot, ctx.verification?.[r.spot.id]);
  });
  return rows;
}

/** 優先度ごとの、足りない項目の数（純関数）。 */
export function gapSummary(rows) {
  const out = {};
  for (const r of rows) {
    const t = (out[r.tier] ??= { count: 0, complete: 0, missing: Object.fromEntries(FIELDS.map((f) => [f, 0])) });
    t.count++;
    if (!r.missing.length) t.complete++;
    for (const f of r.missing) t.missing[f]++;
  }
  return out;
}

// ---- 作業表（CSV） ---------------------------------------------------------

export const SHEET_COLUMNS = [
  "rank", "id", "name", "region", "prefecture", "score", "missing", "wikipedia", "current_url",
  // ここから右を人が埋めます（空のままの欄は書き換えません）
  "description", "open", "close", "fee", "dwell", "url", "source_url", "checked_at", "checked_by", "note",
];

function csvCell(v) {
  const s = v == null ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows, regionName = new Map()) {
  const lines = [SHEET_COLUMNS.join(",")];
  for (const r of rows) {
    const s = r.spot;
    const rec = {
      rank: r.rank, id: s.id, name: s.name, region: regionName.get(s.regionId) ?? s.region ?? "",
      prefecture: s.prefecture ?? "", score: r.score, missing: r.missing.join(" "),
      wikipedia: s.wikipedia ?? "", current_url: s.url ?? s.osmInfo?.website ?? "",
    };
    lines.push(SHEET_COLUMNS.map((c) => csvCell(rec[c])).join(","));
  }
  return lines.join("\n") + "\n";
}

/** CSV を行の配列に（引用符・改行入りの欄・BOM に対応）。 */
export function parseCsv(text) {
  const src = String(text).replace(/^﻿/, "");
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (q) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows.filter((r) => r.some((c) => c.trim() !== ""));
  if (!head) return [];
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] ?? "").trim()])));
}

const HOUR = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 0 && n <= 30 ? n : null; };

/**
 * 埋めた作業表の1行を、スポットに当てる変更にします（純関数）。
 * 何も埋めていない行は null。まちがいがあれば { errors }。
 */
export function rowToPatch(row) {
  const filled = ["description", "open", "close", "fee", "dwell", "url"].filter((k) => row[k] !== "" && row[k] != null);
  if (!filled.length) return null;
  const errors = [];
  const patch = {};
  if (!/^https:\/\//.test(row.source_url ?? "")) errors.push("source_url（確かめたページ）は https の URL が要ります");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(row.checked_at ?? "")) errors.push("checked_at（確かめた日）は YYYY-MM-DD で書いてください");
  if (row.description) {
    if (row.description.length > 400) errors.push("description は400字までです");
    else patch.description = row.description;
  }
  if (row.open !== "" || row.close !== "") {
    const o = HOUR(row.open), c = HOUR(row.close);
    if (o == null || c == null || c <= o) errors.push("open・close は 0〜30 の時（close は open より後）で、両方書いてください");
    else { patch.open = o; patch.close = c; }
  }
  if (row.fee !== "") {
    const f = Number(row.fee);
    if (!Number.isInteger(f) || f < 0) errors.push("fee は 0 以上の整数（円）です");
    else patch.fee = f;
  }
  if (row.dwell !== "") {
    const d = Number(row.dwell);
    if (!Number.isInteger(d) || d < 5 || d > 600) errors.push("dwell は 5〜600 の整数（分）です");
    else patch.dwell = d;
  }
  if (row.url) {
    if (!/^https?:\/\/[^\s]+$/.test(row.url)) errors.push("url は http(s) の URL です");
    else patch.url = row.url;
  }
  if (errors.length) return { id: row.id, errors };
  patch.manualCheck = { at: row.checked_at, source: row.source_url, ...(row.checked_by ? { by: row.checked_by } : {}),
    fields: Object.keys(patch).filter((k) => k !== "manualCheck") };
  return { id: row.id, patch };
}

// ---- 読み込みと書き出し ------------------------------------------------------

function readJson(p) { return JSON.parse(readFileSync(p, "utf8")); }

export function loadContext(kbDir) {
  const index = readJson(path.join(kbDir, "index.json"));
  const spots = [];
  const verification = {};
  for (const sh of index.shards) {
    for (const s of readJson(path.join(kbDir, sh.file)).spots ?? []) spots.push({ ...s, _shard: sh.file });
    const vf = path.join(kbDir, sh.file.replace(/^spots-/, "verification-"));
    if (existsSync(vf)) Object.assign(verification, readJson(vf).records ?? {});
  }
  const inCourse = new Set();
  for (const c of readJson(path.join(kbDir, "model_courses.json")).courses ?? []) for (const id of c.spots ?? []) inCourse.add(id);
  const curated = new Set(Object.keys(readJson(path.join(kbDir, "curated.json")).spots ?? {}));
  const wikiTitle = new Set(Object.entries(verification)
    .filter(([, v]) => v.wikiTitle && /^(verified|name_match_high)/.test(v.status)).map(([id]) => id));
  const regionName = new Map((readJson(path.join(kbDir, "regions.json")).regions ?? []).map((r) => [r.id, r.name]));
  return { index, spots, verification, inCourse, curated, wikiTitle, regionName };
}

function applySheet(kbDir, sheetFile, write) {
  const rows = parseCsv(readFileSync(sheetFile, "utf8"));
  const patches = new Map();
  let bad = 0;
  for (const row of rows) {
    const p = rowToPatch(row);
    if (!p) continue;
    if (p.errors) { bad++; console.log(`  ✗ ${row.id} ${row.name ?? ""}: ${p.errors.join(" / ")}`); continue; }
    patches.set(p.id, p.patch);
  }
  const index = readJson(path.join(kbDir, "index.json"));
  let applied = 0;
  for (const sh of index.shards) {
    const file = path.join(kbDir, sh.file);
    const doc = readJson(file);
    let touched = false;
    for (const s of doc.spots) {
      const p = patches.get(s.id);
      if (!p) continue;
      Object.assign(s, p);
      patches.delete(s.id);
      touched = true;
      applied++;
    }
    if (touched && write) writeFileSync(file, JSON.stringify(doc));
  }
  for (const id of patches.keys()) console.log(`  ✗ ${id}: 収録に見つかりません`);
  console.log(`当てる変更 ${applied} 件・まちがい ${bad} 件・見つからない ${patches.size} 件${write ? "（書き戻しました）" : "（--write を付けると書き戻します）"}`);
  return bad || patches.size ? 1 : 0;
}

function main(argv) {
  const opt = Object.fromEntries(argv.filter((a) => a.startsWith("--")).map((a) => {
    const [k, v] = a.slice(2).split("=");
    return [k, v ?? true];
  }));
  const kbDir = path.join(ROOT, "kb");
  if (opt.apply) return applySheet(kbDir, path.resolve(opt.apply), !!opt.write);

  const ctx = loadContext(kbDir);
  const live = ctx.spots.filter((s) => !whyNotASpot(s));
  const rows = rankSpots(live, ctx);
  const gaps = gapSummary(rows);
  console.log(`行き先になるスポット ${live.length} 件（外したもの ${ctx.spots.length - live.length} 件）`);
  for (const t of ["A", "B", "C"]) {
    const g = gaps[t];
    if (!g) continue;
    console.log(`  ${t}: ${g.count} 件・そろっている ${g.complete} 件・足りない ` +
      FIELDS.map((f) => `${f} ${g.missing[f]}`).join("、"));
  }
  if (opt.check) return 0;

  const outDir = path.join(ROOT, "data");
  mkdirSync(outDir, { recursive: true });
  const slim = (r) => ({ rank: r.rank, id: r.spot.id, name: r.spot.name, regionId: r.spot.regionId,
    score: r.score, parts: r.parts, missing: r.missing });
  writeFileSync(path.join(outDir, "spot-priority.json"), JSON.stringify({
    version: 1,
    generatedBy: "tools/spot_priority.mjs",
    about: "人の手で補う順番（Issue #427・docs/spot-priority.md）。A は手で高品質化、B は半自動で補完、C は自動生成と動的取得に任せます。",
    sizes: SIZES,
    criteria: {
      fame: "fame_tier（major 45・known 25・hidden 0）＋ fame_score×0.15",
      demand: "ウィキペディアの記事がある 10（閲覧数などは未使用）",
      listed: "都道府県の公式観光サイトの一覧に挙がっている 10",
      course: "定番の回り方に入っている 10", curated: "人が補った 5",
      region: "エリア内の順位 1〜3 位 15・4〜10 位 5",
    },
    gaps,
    A: rows.filter((r) => r.tier === "A").map(slim),
    B: rows.filter((r) => r.tier === "B").map((r) => { const o = slim(r); delete o.parts; return o; }),
    C: { count: rows.filter((r) => r.tier === "C").length },
  }) + "\n");
  writeFileSync(path.join(outDir, "spot-priority-a.csv"), "﻿" + toCsv(rows.filter((r) => r.tier === "A"), ctx.regionName));
  console.log("書き出し: data/spot-priority.json・data/spot-priority-a.csv");
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = main(process.argv.slice(2));
}
