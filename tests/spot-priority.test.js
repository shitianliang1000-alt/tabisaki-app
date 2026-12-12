// 優先度ベースの手動補完（tools/spot_priority.mjs、Issue #427）のテスト。

import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, readFileSync } from "node:fs";

import {
  baseScore, gapSummary, missingFields, parseCsv, rankSpots, rowToPatch, toCsv,
} from "../tools/spot_priority.mjs";

const S = (id, over = {}) => ({ id, name: id, regionId: "r1", fame_tier: "hidden", ...over });

test("点は人気・記事・一覧・定番・人の補いから", () => {
  const ctx = { inCourse: new Set(["a"]), curated: new Set(["a"]) };
  const r = baseScore(S("a", { fame_tier: "major", fame_score: 80, wikipedia: "A", listedIn: ["x"] }), ctx);
  assert.deepEqual(r.parts, { fame: 57, demand: 10, listed: 10, course: 10, curated: 5 });
  assert.equal(r.score, 92);
  assert.equal(baseScore(S("b")).score, 0);
  assert.equal(baseScore(S("c", { src: "osm-tourlist" })).parts.listed, 10);
});

test("小さなエリアでも1位には代表の点が付く", () => {
  const spots = [
    ...Array.from({ length: 12 }, (_, i) => S(`big${i}`, { regionId: "big", fame_tier: "known" })),
    S("small1", { regionId: "small", fame_tier: "hidden", wikipedia: "x" }),
  ];
  const rows = rankSpots(spots, {}, { A: 3, B: 5 });
  const small = rows.find((r) => r.spot.id === "small1");
  assert.equal(small.parts.region, 15);
  assert.equal(small.regionRank, 1);
  assert.equal(rows.find((r) => r.spot.id === "big9").parts.region, undefined, "11位以下は代表点なし");
  assert.deepEqual(rows.map((r) => r.tier).slice(0, 9), ["A", "A", "A", "B", "B", "B", "B", "B", "C"]);
});

test("同点は id の順で、結果はいつも同じ", () => {
  const spots = [S("b"), S("a"), S("c")];
  const one = rankSpots(spots).map((r) => r.spot.id);
  const two = rankSpots([...spots].reverse()).map((r) => r.spot.id);
  assert.deepEqual(one, ["a", "b", "c"]);
  assert.deepEqual(two, one);
});

test("足りない項目を数える", () => {
  assert.deepEqual(missingFields(S("x"), null), ["description", "hours", "fee", "dwell", "url", "verified"]);
  const full = S("y", { description: "d", open: 9, close: 17, fee: 0, dwell: 60, osmInfo: { website: "https://e.jp" } });
  assert.deepEqual(missingFields(full, { status: "verified_web" }), []);
  assert.deepEqual(missingFields(full, { status: "name_match_low" }), ["verified"]);
  const g = gapSummary(rankSpots([full, S("z")], { verification: { y: { status: "verified" } } }, { A: 1, B: 1 }));
  assert.equal(g.A.complete, 1);
  assert.equal(g.B.missing.hours, 1);
});

test("作業表は CSV で書いて読める（引用符・改行・BOM）", () => {
  const rows = rankSpots([S("a", { name: "店, \"本館\"", description: "x" })]);
  const csv = "﻿" + toCsv(rows, new Map([["r1", "エリア"]]));
  const back = parseCsv(csv);
  assert.equal(back[0].name, "店, \"本館\"");
  assert.equal(back[0].region, "エリア");
  assert.equal(back[0].missing, "hours fee dwell url verified");
  const multi = parseCsv("id,description\r\na,\"一行目\n二行目\"\r\n");
  assert.equal(multi[0].description, "一行目\n二行目");
});

test("埋めた行は確かめた出典と日付が無いと当てない", () => {
  const base = { id: "a", description: "", open: "", close: "", fee: "", dwell: "", url: "", source_url: "", checked_at: "" };
  assert.equal(rowToPatch(base), null, "何も埋めていない行は飛ばす");
  const noSource = rowToPatch({ ...base, fee: "500" });
  assert.equal(noSource.errors.length, 2);
  const ok = rowToPatch({ ...base, open: "9", close: "17", fee: "500", dwell: "60", url: "https://example.jp/",
    source_url: "https://example.jp/info", checked_at: "2026-12-11", checked_by: "owner" });
  assert.deepEqual(ok.patch, {
    open: 9, close: 17, fee: 500, dwell: 60, url: "https://example.jp/",
    manualCheck: { at: "2026-12-11", source: "https://example.jp/info", by: "owner", fields: ["open", "close", "fee", "dwell", "url"] },
  });
  const bad = rowToPatch({ ...base, open: "17", close: "9", fee: "-1", dwell: "2", source_url: "https://e.jp", checked_at: "2026-12-11" });
  assert.equal(bad.errors.length, 3);
});

test("書き出した優先度リストは A 500 件・B 5,000 件", { skip: !existsSync(new URL("../data/spot-priority.json", import.meta.url)) }, () => {
  const j = JSON.parse(readFileSync(new URL("../data/spot-priority.json", import.meta.url), "utf8"));
  assert.equal(j.A.length, 500);
  assert.equal(j.B.length, 5000);
  assert.ok(j.A[0].score >= j.A[499].score);
  assert.ok(j.A.every((r) => Array.isArray(r.missing)));
});
