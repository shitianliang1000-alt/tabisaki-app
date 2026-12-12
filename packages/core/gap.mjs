// 隙間時間レーダーの Node 側（収録と駅を読んで、場所の名前を座標にする）。
//
// 計算そのものは packages/core/src/gap.js にあり、ブラウザでもそのまま動きます。
// ここは「kb/ を読む」「駅の名前を引く」だけです。外へは通信しません。

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildSpatialIndex, gapRadar } from "./src/gap.js";
import { haversineKm } from "./src/feasibility.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

let cache = null;

/** 収録の全スポットと駅を読み、空間索引を作ります（1回だけ）。 */
export async function loadGapData(root = ROOT) {
  if (cache?.root === root) return cache;
  const index = JSON.parse(await readFile(path.join(root, "kb", "index.json"), "utf8"));
  const spots = [];
  for (const shard of index.shards ?? []) {
    const data = JSON.parse(await readFile(path.join(root, "kb", shard.file), "utf8"));
    for (const s of data.spots ?? []) spots.push(s);
  }
  let stations = [];
  try {
    const rail = JSON.parse(await readFile(path.join(root, "kb", "stops-rail.json"), "utf8"));
    stations = (rail.stops ?? []).map(([lat, lng, name]) => ({ lat, lng, name }));
  } catch { /* 駅が読めなくても、座標とスポット名では引けます */ }
  cache = { root, spots, stations, index: buildSpatialIndex(spots) };
  return cache;
}

const norm = (s) => String(s ?? "").normalize("NFKC").replace(/\s+/g, "").replace(/駅$/, "");

/**
 * 「松本駅」「35.68,139.76」「松本城」を座標にします。
 * @returns {{lat,lng,name,kind,others:number}|null}
 */
export function resolvePlace(text, data) {
  const raw = String(text ?? "").trim();
  const m = /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/.exec(raw);
  if (m) return { lat: Number(m[1]), lng: Number(m[2]), name: null, kind: "point", others: 0 };
  const q = norm(raw);
  if (!q) return null;
  const st = distinctPlaces(data.stations.filter((s) => norm(s.name) === q));
  if (st.length) {
    // 同じ名前の駅が離れて複数あるときは、周りに収録のスポットが多いほう（旅の行き先らしいほう）。
    const best = st.length === 1 ? st[0]
      : st.map((s) => ({ s, n: data.index.within(s, 2).length })).sort((a, b) => b.n - a.n)[0].s;
    return { lat: best.lat, lng: best.lng, name: `${best.name}駅`, kind: "station", others: st.length - 1 };
  }
  const sp = data.spots.filter((s) => norm(s.name) === q);
  if (sp.length) return { lat: sp[0].lat, lng: sp[0].lng, name: sp[0].name, kind: "spot", others: sp.length - 1 };
  return null;
}

/** 1km 以内の同名は、同じ駅の別の路線として1つにまとめます。 */
function distinctPlaces(list) {
  const out = [];
  for (const s of list) if (!out.some((o) => haversineKm(o, s) < 1)) out.push(s);
  return out;
}

/** 場所の名前ごと受けて、gapRadar を回します。 */
export async function gapFrom(atText, req = {}, { root } = {}) {
  const data = await loadGapData(root);
  const at = resolvePlace(atText, data);
  if (!at) throw Object.assign(new Error(`場所が見つかりません: ${atText}（駅名・スポット名・「緯度,経度」で書いてください）`), { code: "not_found" });
  const result = gapRadar({ ...req, at, spots: data.index });
  if (at.others > 0) result.note = `同じ名前の${at.kind === "station" ? "駅" : "場所"}がほかに ${at.others} 件あります。違うときは「緯度,経度」で指定してください。`;
  return result;
}
