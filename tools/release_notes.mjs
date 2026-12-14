#!/usr/bin/env node
// 旅さき — CHANGELOG.md から、ある版の部分だけを抜き出します（#346）。
// タグ v0.X.Y を送ると、.github/workflows/release.yml がこれで本文を作り、GitHub Releases に出します。
//
//     node tools/release_notes.mjs 0.2.0           # その版の本文（見出しの下から次の版の見出しの前まで）
//     node tools/release_notes.mjs v0.2.0 --check  # 本文があるかだけ（無ければ終了コード 1）
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const VERSION = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/** CHANGELOG の文から、版 version（v は付けても付けなくても）の本文。無ければ null。 */
export function notesFor(changelog, version) {
  const m = VERSION.exec(String(version ?? "").trim());
  if (!m) return null;
  const v = `${m[1]}.${m[2]}.${m[3]}`;
  const lines = String(changelog).split("\n");
  const head = lines.findIndex((l) => l === `## ${v}` || (l.startsWith(`## ${v}`) && /^\s/.test(l.slice(3 + v.length))));
  if (head < 0) return null;
  let end = lines.findIndex((l, i) => i > head && /^## /.test(l));
  if (end < 0) end = lines.length;
  const body = lines.slice(head + 1, end).join("\n").trim();
  return body || null;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const version = process.argv.slice(2).find((a) => !a.startsWith("--"));
  const notes = notesFor(readFileSync(path.join(ROOT, "CHANGELOG.md"), "utf8"), version);
  if (!notes) {
    console.error(`CHANGELOG.md に「## ${String(version ?? "").replace(/^v/, "")} — 日付」の見出しと本文がありません（docs/releases.md）`);
    process.exit(1);
  }
  if (!process.argv.includes("--check")) process.stdout.write(notes + "\n");
}
