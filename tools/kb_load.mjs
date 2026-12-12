// kb/ の公開の収録（regions.json と spots-*.json）を読みます。
// tools/build_summaries.mjs・tools/area_quality.mjs が使います（もとは tools/auto_tag.mjs にあったもの）。
import { readFileSync } from "node:fs";
import path from "node:path";

export function loadKb(kbDir) {
  const regions = JSON.parse(readFileSync(path.join(kbDir, "regions.json"), "utf8")).regions;
  const index = JSON.parse(readFileSync(path.join(kbDir, "index.json"), "utf8"));
  const spots = [];
  for (const shard of index.shards) {
    const data = JSON.parse(readFileSync(path.join(kbDir, shard.file), "utf8"));
    spots.push(...(data.spots ?? []));
  }
  return { regions, spots };
}
