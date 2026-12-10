// Git-Merge Travel の Node 側（収録と地域を読んで、ブランチを合流させる）。
// 計算は packages/core/src/merge-travel.js にあり、ブラウザでもそのまま動きます。

import { readFile } from "node:fs/promises";
import path from "node:path";
import { loadGapData } from "./gap.mjs";
import { findArea, mergeTravel, readBranch } from "./src/merge-travel.js";

let regions = null;
async function loadRegions(root) {
  regions ??= JSON.parse(await readFile(path.join(root, "kb", "regions.json"), "utf8")).regions ?? [];
  return regions;
}

/**
 * @param {{branches?: Array<{name?:string,wish:string}>, tokens?: string[], area?: string}} req
 *   tokens は URL の merge= と with= の値（forkBranch で作ったもの）
 */
export async function mergeFrom(req = {}, { root } = {}) {
  const data = await loadGapData(root);
  const all = await loadRegions(data.root);
  const branches = [...(req.branches ?? []), ...(req.tokens ?? []).map(readBranch)];
  const area = findArea(all, [req.area, ...branches.map((b) => b.wish)]);
  if (!area) {
    throw Object.assign(new Error(req.area ? `地域が見つかりません: ${req.area}` : "旅の地域が決まりません（--area=鎌倉 のように指定するか、だれかの希望に地名を入れてください）"),
      { code: req.area ? "unknown_place" : "invalid_input" });
  }
  return mergeTravel({ ...req, branches, area, spots: data.index });
}
