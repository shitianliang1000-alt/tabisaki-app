// 自分用のスポットの記録（#356）: タグ・評価・メモ・訪問の記録・行きたい場所。
//
// 置き場は TABISAKI_HOME（無ければ ~/.tabisaki）の personal.json です。公式の収録（kb/）にも、
// ユーザーKB（kbs/）にも混ぜません。旅程の計算にも使いません（自分の覚え書きです）。
//
//   {
//     "schema": "tabisaki.personal/1",
//     "spots": {
//       "<スポットの id>": {
//         "name": "清水寺",                       … 書いたときの名前（書き出しを読みやすくするため）
//         "tags": ["紅葉", "また行く"],
//         "rating": { "value": 4, "at": "2026-12-14T…Z" },   … 1〜5
//         "memo": { "text": "…", "at": "…" },
//         "visits": [{ "date": "2026-11-23", "note": "…", "at": "…" }],   … 日本時間の日付。何回でも
//         "wishlist": { "at": "…", "note": "…" }
//       }
//     }
//   }
//
// 日付は日本時間の YYYY-MM-DD で持ちます（旅先の日付で書くものなので、時刻は持ちません）。
// 同じ日に同じスポットを2回書いたときは、1つの訪問にまとめます（メモは新しい方）。

import { lstat, mkdir, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { userHome } from "./userdata.mjs";

export const SCHEMA = "tabisaki.personal/1";
export const LIMITS = Object.freeze({ tags: 30, tagLength: 30, memo: 2000, note: 500, visits: 200, backups: 5 });
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export class PersonalError extends Error {
  constructor(message) { super(message); this.name = "PersonalError"; }
}

export const personalPath = (env = process.env) => path.join(userHome(env), "personal.json");
export const backupDir = (env = process.env) => path.join(userHome(env), "personal-backups");

export function emptyPersonal() {
  return { schema: SCHEMA, spots: {} };
}

/** 日本時間の今日。 */
export function todayJst(now = new Date()) {
  return new Date(now.getTime() + 9 * 3600e3).toISOString().slice(0, 10);
}

/** タグの形をそろえます（前後の空白・全角半角。# は付けても付けなくても同じ）。 */
export function normalizeTag(t) {
  const s = String(t ?? "").normalize("NFKC").trim().replace(/^#/, "").replace(/\s+/g, " ");
  if (!s) throw new PersonalError("タグが空です");
  if (s.length > LIMITS.tagLength) throw new PersonalError(`タグは${LIMITS.tagLength}字までです: ${s}`);
  if (/[,\n]/.test(s)) throw new PersonalError(`タグに「,」や改行は使えません: ${s}`);
  return s;
}

/** 使ってよい id か（__proto__ などを鍵にすると、Object の元を書き換えてしまいます）。 */
function safeId(id) {
  const k = String(id ?? "");
  return k !== "" && k !== "__proto__" && k !== "constructor" && k !== "prototype";
}

/** 自分の記録にある、そのスポットの欄（無ければ undefined）。 */
function own(doc, id) {
  return safeId(id) && Object.hasOwn(doc.spots, id) ? doc.spots[id] : undefined;
}

function entry(doc, spot) {
  if (!spot?.id) throw new PersonalError("スポットがありません");
  const id = String(spot.id);
  if (id === "__proto__" || id === "constructor" || id === "prototype") throw new PersonalError(`使えない id です: ${id}`);
  if (!Object.hasOwn(doc.spots, id)) doc.spots[id] = {};
  const e = doc.spots[id];
  if (spot.name) e.name = spot.name;
  return e;
}

function prune(doc, id) {
  const e = own(doc, id);
  if (!e) return;
  if (e.tags && !e.tags.length) delete e.tags;
  if (e.visits && !e.visits.length) delete e.visits;
  if (!Object.keys(e).some((k) => k !== "name")) delete doc.spots[id];
}

export function addTags(doc, spot, tags) {
  const e = entry(doc, spot);
  const set = new Set(e.tags ?? []);
  for (const t of tags) set.add(normalizeTag(t));
  if (set.size > LIMITS.tags) throw new PersonalError(`タグは1つのスポットに${LIMITS.tags}個までです`);
  e.tags = [...set].sort((a, b) => a.localeCompare(b, "ja"));
  return doc;
}

export function removeTags(doc, spot, tags) {
  const e = own(doc, spot.id);
  if (!e?.tags) return doc;
  const drop = new Set(tags.map(normalizeTag));
  e.tags = e.tags.filter((t) => !drop.has(t));
  prune(doc, spot.id);
  return doc;
}

export function setRating(doc, spot, value, { now = new Date() } = {}) {
  if (value === null) { const e = own(doc, spot.id); if (e) { delete e.rating; prune(doc, spot.id); } return doc; }
  const v = Number(value);
  if (!Number.isInteger(v) || v < 1 || v > 5) throw new PersonalError("評価は 1〜5 の整数です");
  entry(doc, spot).rating = { value: v, at: now.toISOString() };
  return doc;
}

export function setMemo(doc, spot, text, { now = new Date() } = {}) {
  if (text === null) { const e = own(doc, spot.id); if (e) { delete e.memo; prune(doc, spot.id); } return doc; }
  const t = String(text ?? "").trim();
  if (!t) throw new PersonalError("メモが空です（消すときは --clear）");
  if (t.length > LIMITS.memo) throw new PersonalError(`メモは${LIMITS.memo}字までです`);
  entry(doc, spot).memo = { text: t, at: now.toISOString() };
  return doc;
}

export function addVisit(doc, spot, { date, note, now = new Date() } = {}) {
  const day = date ?? todayJst(now);
  if (!DAY_RE.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00Z`))) throw new PersonalError("日付は YYYY-MM-DD です");
  if (day > todayJst(now)) throw new PersonalError(`${day} はまだ来ていない日です（行きたい場所は wishlist add）`);
  if (note && note.length > LIMITS.note) throw new PersonalError(`訪問のメモは${LIMITS.note}字までです`);
  const e = entry(doc, spot);
  const visits = e.visits ?? [];
  const same = visits.find((v) => v.date === day);
  if (same) { if (note) same.note = note; same.at = now.toISOString(); }
  else {
    if (visits.length >= LIMITS.visits) throw new PersonalError(`訪問は1つのスポットに${LIMITS.visits}回まで記録できます`);
    visits.push({ date: day, ...(note ? { note } : {}), at: now.toISOString() });
  }
  e.visits = visits.sort((a, b) => a.date.localeCompare(b.date));
  // 行った場所は、行きたい場所の一覧から外します（また行きたいなら wishlist add し直す）。
  delete e.wishlist;
  return doc;
}

export function removeVisit(doc, spot, date) {
  const e = own(doc, spot.id);
  if (!e?.visits) return doc;
  e.visits = date ? e.visits.filter((v) => v.date !== date) : [];
  prune(doc, spot.id);
  return doc;
}

export function setWish(doc, spot, wish, { note, now = new Date() } = {}) {
  if (!wish) { const e = own(doc, spot.id); if (e) { delete e.wishlist; prune(doc, spot.id); } return doc; }
  if (note && note.length > LIMITS.note) throw new PersonalError(`メモは${LIMITS.note}字までです`);
  entry(doc, spot).wishlist = { at: now.toISOString(), ...(note ? { note } : {}) };
  return doc;
}

/** 探します。tag・visited・wish・minRating・q（名前・メモ・タグに含む字）で絞り、名前の順に。 */
export function search(doc, { tag, visited, wish, minRating, q, year } = {}) {
  const want = tag ? normalizeTag(tag) : null;
  const needle = q ? String(q).normalize("NFKC").toLowerCase() : null;
  return Object.entries(doc.spots)
    .map(([id, e]) => ({ id, ...e }))
    .filter((e) => !want || (e.tags ?? []).includes(want))
    .filter((e) => visited === undefined || Boolean(e.visits?.length) === visited)
    .filter((e) => !year || (e.visits ?? []).some((v) => v.date.startsWith(`${year}-`)))
    .filter((e) => wish === undefined || Boolean(e.wishlist) === wish)
    .filter((e) => !minRating || (e.rating?.value ?? 0) >= minRating)
    .filter((e) => !needle || [e.name, e.memo?.text, ...(e.tags ?? [])].some((x) => String(x ?? "").normalize("NFKC").toLowerCase().includes(needle)))
    .sort((a, b) => String(a.name ?? a.id).localeCompare(String(b.name ?? b.id), "ja"));
}

/** 形を確かめます。まちがいの一覧（空なら正しい）。 */
export function validatePersonal(doc) {
  const errors = [];
  if (doc?.schema !== SCHEMA) errors.push(`schema が ${doc?.schema} です（読めるのは ${SCHEMA}）`);
  if (!doc?.spots || typeof doc.spots !== "object" || Array.isArray(doc.spots)) { errors.push("spots がありません"); return errors; }
  for (const [id, e] of Object.entries(doc.spots)) {
    if (e.rating && !(Number.isInteger(e.rating.value) && e.rating.value >= 1 && e.rating.value <= 5)) errors.push(`${id}: rating は 1〜5`);
    if (e.tags && (!Array.isArray(e.tags) || e.tags.some((t) => typeof t !== "string"))) errors.push(`${id}: tags は文字の配列`);
    for (const v of e.visits ?? []) if (!DAY_RE.test(v?.date ?? "")) errors.push(`${id}: visits の date は YYYY-MM-DD`);
    if (e.memo && typeof e.memo.text !== "string") errors.push(`${id}: memo.text は文字`);
  }
  return errors;
}

const MAX_BYTES = 5 * 1024 * 1024;
const BAD_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export async function loadPersonal(file) {
  let st;
  try { st = await lstat(file); } catch (e) { if (e?.code === "ENOENT") return emptyPersonal(); throw e; }
  if (st.isSymbolicLink() || !st.isFile()) throw new PersonalError(`${file} はふつうのファイルではありません（リンクは読みません）`);
  if (st.size > MAX_BYTES) throw new PersonalError(`${file} が大きすぎます（5MBまで）`);
  const text = await readFile(file, "utf8");
  let doc;
  try { doc = JSON.parse(text, (k, v) => (BAD_KEYS.has(k) ? undefined : v)); } catch (e) { throw new PersonalError(`${file} が JSON として読めません: ${e.message}`); }
  const errors = validatePersonal(doc);
  if (errors.length) throw new PersonalError(`${file} の形がまちがっています:\n  ${errors.join("\n  ")}`);
  return doc;
}

/**
 * 書きます。前のファイルは backups/ に控え（新しい5つだけ残す）、別名で書いてから入れ替えます。
 */
export async function savePersonal(doc, file, { backups, now = new Date() } = {}) {
  const errors = validatePersonal(doc);
  if (errors.length) throw new PersonalError(`書けません:\n  ${errors.join("\n  ")}`);
  await mkdir(path.dirname(file), { recursive: true });
  if (backups) {
    try {
      const prev = await readFile(file, "utf8");
      await mkdir(backups, { recursive: true, mode: 0o700 });
      await writeFile(path.join(backups, `personal-${now.toISOString().replace(/[:.]/g, "-")}.json`), prev, { mode: 0o600 });
      const old = (await readdir(backups)).filter((f) => /^personal-.*\.json$/.test(f)).sort();
      for (const f of old.slice(0, Math.max(0, old.length - LIMITS.backups))) await unlink(path.join(backups, f));
    } catch (e) { if (e?.code !== "ENOENT") throw e; }
  }
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(doc, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
  await rename(tmp, file);
}

/** 書き出し（JSON はそのまま、CSV は1スポット1行）。 */
export function exportPersonal(doc, format = "json") {
  if (format === "json") return JSON.stringify(doc, null, 2) + "\n";
  if (format !== "csv") throw new PersonalError("書き出しの形は json か csv です");
  const cell = (v) => {
    let t = v == null ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`;
    return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const rows = [["id", "名前", "タグ", "評価", "メモ", "行った日", "行きたい"]];
  for (const e of search(doc)) {
    rows.push([e.id, e.name ?? "", (e.tags ?? []).join(" "), e.rating?.value ?? "", e.memo?.text ?? "",
      (e.visits ?? []).map((v) => v.date).join(" "), e.wishlist ? "はい" : ""]);
  }
  return "﻿" + rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

/** 取り込み（JSON）。同じスポットは、タグと訪問を足し合わせ、評価・メモ・行きたいは新しい方。 */
export function mergePersonal(into, from) {
  const errors = validatePersonal(from);
  if (errors.length) throw new PersonalError(`取り込めません:\n  ${errors.join("\n  ")}`);
  const newer = (a, b) => (!a ? b : !b ? a : (b.at ?? "") > (a.at ?? "") ? b : a);
  for (const [id, f] of Object.entries(from.spots)) {
    if (!safeId(id)) continue;
    if (!Object.hasOwn(into.spots, id)) into.spots[id] = {};
    const e = into.spots[id];
    if (f.name) e.name ??= f.name;
    if (f.tags) e.tags = [...new Set([...(e.tags ?? []), ...f.tags])].sort((a, b) => a.localeCompare(b, "ja"));
    for (const k of ["rating", "memo", "wishlist"]) { const v = newer(e[k], f[k]); if (v) e[k] = v; }
    if (f.visits) {
      const byDay = new Map((e.visits ?? []).map((v) => [v.date, v]));
      for (const v of f.visits) byDay.set(v.date, newer(byDay.get(v.date), v));
      e.visits = [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date));
    }
  }
  return into;
}
