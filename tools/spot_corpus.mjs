// 観光地ごとの説明文の束（spots-finetune.jsonl）を、学習データの行に直します。
//
//   node tools/export_training_data.mjs --noncommercial --verify=high --corpus=path/to/spots-finetune.jsonl
//   node tools/spot_corpus.mjs path/to/spots-finetune.jsonl [--noncommercial] [--verify=high]   # 数だけ見る
//
// 束の1行は {id, name, category, region, prefecture, fame_tier, source, has_wikipedia, text,
//            address?, intro?, nearest_stop?, nearby?}。id は kb/ のスポットと同じです
// （source=public は kb/ の 40,843件、source=mlit は国土数値情報 P12・P27 の kb-private 分）。
//
// **束そのものはリポジトリに入れません。** Wikipedia の本文（CC BY-SA）と、国土数値情報（非商用・再配布不可）
// 由来の行・最寄りバス停（P11）が入っているためです。手元か、学習する機械に置いて --corpus で渡します。
//
// ライセンスは書き出し（export_training_data.mjs）と同じ区分で決めます。
//   - 行そのもの: kb/ のスポットの licenseOf（Yahoo! の座標・ODbL・CC0 …）。kb/ に無い source=mlit は国土数値情報
//   - 説明の本文（所在地・停留所などの決まった行と、束が作った紹介文以外）: Wikipedia や収録の説明文なので CC BY-SA 扱い
//   - 最寄り停留所: kb/stops-rail.json の駅名（商用可の N02）でなければ、国土数値情報 P11（バス停・非商用）扱い
// 入れてよくない部分は行ごと外すか、その行の中から消します。
// 評価用に回った場所（isEval）の行は学習に入れません（評価の答えを先に覚えさせないため）。

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** 束の既定の置き場所（.tabisaki/ は .gitignore 済み）。環境変数 SPOTS_CORPUS が先です。 */
export const DEFAULT_CORPUS = path.join(ROOT, ".tabisaki", "spots-finetune.jsonl");

const FIXED = /^(所在地|最寄り停留所|周辺スポット|出典|滞在目安|公式サイト|営業時間|入場料|料金|カテゴリ): ?/;

const ENTITIES = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", ensp: " ", emsp: " ", thinsp: " " };

/** &#8451; や &nbsp; を文字に戻します（束の Wikipedia 本文に残っています）。 */
export function decodeEntities(s) {
  return String(s)
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
}

/** 本文が「〇〇一覧（…）は」で始まる別の記事（灯台一覧など）のときは true。その本文はこの場所の説明ではありません。 */
export function isListArticle(line, name) {
  return /^[^。]{0,40}一覧（[^）]*）は/.test(line) && !String(name).includes("一覧");
}

/** kb/stops-rail.json の駅名の集まり（無ければ空）。 */
export function loadRailNames(file = path.join(ROOT, "kb", "stops-rail.json")) {
  if (!existsSync(file)) return new Set();
  const j = JSON.parse(readFileSync(file, "utf8"));
  return new Set((j.stops ?? []).map((s) => String(s[2] ?? s.name ?? "").replace(/駅$/, "")).filter(Boolean));
}

/**
 * 束の1行の区分（行そのもの）を決めます。
 * @param {object} row 束の1行
 * @param {Map} kbById  kb/ のスポット（id → スポット）
 * @param {(spot:object)=>{group:string,license:string,source:string}} licenseOf
 */
export function rowLicense(row, kbById, licenseOf) {
  const s = kbById.get(row.id);
  if (s) return licenseOf(s);
  if (row.source === "mlit") return { group: "kokudo-noncommercial", license: "国土数値情報（非商用）", source: /^p27/i.test(row.id) ? "kokudo-p27" : "kokudo-p12" };
  return { group: "unknown", license: "不明", source: String(row.source ?? "corpus") };
}

/**
 * 束の text を、許された部分だけの答えに直します。
 * @returns {{answer:string, dropped:string[]}} dropped は消した部分の種類（manifest に数える）
 */
export function cleanText(row, { allowText, allowBusStop, railNames = new Set() }) {
  const lines = decodeEntities(row.text ?? "").split("\n").map((l) => l.replace(/[ \t]+$/, ""));
  const out = [];
  const seen = new Set();
  const dropped = new Set();
  const intro = decodeEntities(row.intro ?? "");
  const stop = row.nearest_stop?.name ? String(row.nearest_stop.name) : "";
  const stopOk = !stop || allowBusStop || railNames.has(stop.replace(/駅$/, ""));
  let listArticle = false;
  lines.forEach((line, i) => {
    if (!line.trim()) return;
    if (i === 0 && line.trim() === row.name) return; // 見出しの名前は問いと重なるので外す
    if (seen.has(line)) { dropped.add("dup_line"); return; }
    seen.add(line);
    if (i <= 1 && /^カテゴリ: /.test(line)) { out.push(line); return; }
    if (line.startsWith("最寄り停留所:")) { if (stopOk) out.push(line); else dropped.add("bus_stop"); return; }
    if (line === intro) {
      // 紹介文は束が作った文。停留所の文だけ、停留所と同じ決まりで扱います
      const kept = stopOk ? line : line.split(/(?<=。)/).filter((x) => !x.includes("停留所")).join("");
      if (!stopOk && kept !== line) dropped.add("bus_stop");
      if (kept) out.push(kept);
      return;
    }
    if (FIXED.test(line)) { out.push(line); return; }
    // ここから先は説明の本文（Wikipedia か収録の説明文）
    if (!allowText) { dropped.add("free_text"); return; }
    if (isListArticle(line, row.name)) listArticle = true;
    if (listArticle) { dropped.add("list_article"); return; }
    out.push(line);
  });
  return { answer: out.join("\n"), dropped: [...dropped] };
}

const ASK = [
  (n) => `「${n}」について、場所や行きかたも含めて詳しく教えて。`,
  (n) => `${n}ってどんなところ？ 近くに何がある？`,
  (n) => `${n}の基本情報（どこにあるか・近くの見どころ）を教えてください。`,
];

/**
 * 束を学習の行にします。
 * @param {Iterable<object>} rows 束の行
 * @param {object} o
 * @param {Map} o.kbById kb/ のスポット
 * @param {Set<string>} o.groups 入れてよい区分（export_training_data の groupsFromArgs）
 * @param {Set<string>} o.acceptVerify 入れてよい裏取りの段
 * @param {Map} o.verify kb/ の裏取りの記録
 */
export function corpusRows(rows, { kbById, groups, acceptVerify, verify, licenseOf, verifyLevel, isEval, unit, railNames = new Set(), minChars = 40 }) {
  const allowed = new Set(groups);
  const allowText = allowed.has("cc-by-sa");
  const allowBusStop = allowed.has("kokudo-noncommercial");
  const train = [];
  const counts = { read: 0, used: 0, chars: 0 };
  const excluded = {};
  const dropped = {};
  const bump = (m, k) => { m[k] = (m[k] ?? 0) + 1; };
  for (const row of rows) {
    counts.read++;
    if (!row?.id || !row?.name || typeof row.text !== "string") { bump(excluded, "bad_row"); continue; }
    const lic = rowLicense(row, kbById, licenseOf);
    if (!allowed.has(lic.group)) { bump(excluded, `license:${lic.group}`); continue; }
    // 国土数値情報の行は kb/ の裏取りの記録が無い。国の一覧なので「high」と同じに扱います
    const v = kbById.has(row.id) ? verifyLevel(verify.get(row.id)?.status) : (row.source === "mlit" ? "high" : "none");
    if (!acceptVerify.has(v)) { bump(excluded, `verify:${v}`); continue; }
    if (isEval(row.id)) { bump(excluded, "eval_spot"); continue; }
    const { answer, dropped: d } = cleanText(row, { allowText, allowBusStop, railNames });
    for (const k of d) bump(dropped, k);
    if (answer.length < minChars) { bump(excluded, "too_short"); continue; }
    const ask = ASK[Math.floor(unit(`corpus:${row.id}`) * ASK.length)](row.name);
    const licenses = [lic.license];
    if (allowText && row.has_wikipedia && !d.includes("list_article")) licenses.push("CC-BY-SA-4.0（Wikipedia の本文）");
    train.push({
      messages: [{ role: "user", content: ask }, { role: "assistant", content: answer }],
      meta: { task: "spot_corpus", spotIds: [row.id], sources: [lic.source], licenses: [...new Set(licenses)], verified: [v], fame: row.fame_tier ?? null },
    });
    counts.used++;
    counts.chars += answer.length;
  }
  return { train, counts: { ...counts, excluded, dropped } };
}

/** JSONL を1行ずつ読みます（92MB ほどなので一度に読んで割ります）。 */
export function readCorpus(file) {
  const text = readFileSync(file, "utf8");
  const rows = [];
  let bad = 0;
  for (const l of text.split("\n")) {
    if (!l.trim()) continue;
    try { rows.push(JSON.parse(l)); } catch { bad++; }
  }
  return { rows, bad };
}

/** --corpus の値（値なし・"1" は既定の置き場所。SPOTS_CORPUS が先）から、束のパスを決めます。 */
export function corpusPath(value, env = process.env) {
  if (value && value !== "1" && value !== "true") return path.resolve(value);
  return path.resolve(env.SPOTS_CORPUS || DEFAULT_CORPUS);
}

// 単体で走らせると、数だけを出します（学習データは書きません）。
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = process.argv.slice(2);
  const file = corpusPath(args.find((a) => !a.startsWith("--")));
  const ex = await import("./export_training_data.mjs");
  const kb = ex.loadKb();
  const verifyOpt = args.find((a) => a.startsWith("--verify="))?.split("=")[1] ?? "verified";
  const accept = { verified: ["verified"], high: ["verified", "high"], any: ["verified", "high", "low", "none"] }[verifyOpt] ?? ["verified"];
  const { rows, bad } = readCorpus(file);
  const r = corpusRows(rows, {
    kbById: new Map(kb.spots.map((s) => [s.id, s])), groups: ex.groupsFromArgs(args), acceptVerify: new Set(accept),
    verify: kb.verify, licenseOf: ex.licenseOf, verifyLevel: ex.verifyLevel, isEval: (k) => ex.isEval(k), unit: ex.unit,
    railNames: loadRailNames(),
  });
  console.log(JSON.stringify({ file, badJson: bad, ...r.counts }, null, 1));
}
