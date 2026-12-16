#!/usr/bin/env node
// エリアページで、収録の説明が読めないスポットに、ウィキペディアの書き出しを添えるための表（#428）。
//
//     node tools/area_descriptions.mjs <wiki-enrich の出力フォルダ>
//     # → data/wiki-enrich/area-descriptions.json
//
// 元は .github/workflows/wiki-enrich.yml の成果物（wiki-jpNN-*.json。CC BY-SA 4.0 で約30MB）。
// それはリポジトリに入れず、ここでは**収録の説明が読めないスポットの分だけ**、
// エリアページに出す長さ（DESC_MAX）に縮めて持ちます。
// 記事と確かに結び付いたもの（status ok・scope spot）だけを使います。
//
// ライセンス: 文は CC BY-SA 4.0（ウィキペディア日本語版の各記事）。ページには記事への
// リンクと「CC BY-SA 4.0」を添えます（tools/build_area_pages.mjs）。
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadKb } from "./kb_load.mjs";
import { readableDescription } from "./build_area_pages.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const OUT = path.join(ROOT, "data/wiki-enrich/area-descriptions.json");

/** 収録の説明が読めず、記事の書き出しは読めるスポットの表。 */
export function pickDescriptions(spots, wikiRecords) {
  const records = {};
  for (const s of spots) {
    if (readableDescription(s)) continue;
    const r = wikiRecords.get(s.id);
    if (r?.status !== "ok" || r.scope !== "spot" || !r.description || !r.source?.title) continue;
    const text = readableDescription({ name: s.name, description: r.description });
    if (!text) continue;
    records[s.id] = { t: text, w: r.source.title };
  }
  return records;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const dir = process.argv[2];
  if (!dir) { console.error("使いかた: node tools/area_descriptions.mjs <wiki-enrich の出力フォルダ>"); process.exit(2); }
  const wiki = new Map();
  let retrievedAt = "";
  for (const f of readdirSync(dir).filter((f) => /^wiki-jp\d{2}-[a-z]+\.json$/.test(f)).sort()) {
    for (const [id, r] of Object.entries(JSON.parse(readFileSync(path.join(dir, f), "utf8")).records ?? {})) {
      wiki.set(id, r);
      if ((r.source?.retrievedAt ?? "") > retrievedAt) retrievedAt = r.source.retrievedAt;
    }
  }
  const { spots } = loadKb(path.join(ROOT, "kb"));
  const records = pickDescriptions(spots, wiki);
  writeFileSync(OUT, JSON.stringify({
    generatedBy: "tools/area_descriptions.mjs",
    license: "CC BY-SA 4.0（ウィキペディア日本語版の各記事。w が記事名）",
    retrievedAt,
    records,
  }) + "\n");
  console.log(`${Object.keys(records).length} 件を ${path.relative(ROOT, OUT)} に書きました`);
}
