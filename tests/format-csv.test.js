// 旅程の CSV 書き出し（packages/core/format.mjs の toCsv、#378）。
import assert from "node:assert/strict";
import test from "node:test";
import { createCore, toCsv } from "../packages/core/index.mjs";
import { csvCell } from "../packages/core/format.mjs";

test("欄の引用と、式として読まれる頭の字を止める", () => {
  assert.equal(csvCell("清水寺"), "清水寺");
  assert.equal(csvCell('a,"b"'), '"a,""b"""');
  assert.equal(csvCell("1行目\n2行目"), '"1行目\n2行目"');
  assert.equal(csvCell("=HYPERLINK(\"x\")"), "\"'=HYPERLINK(\"\"x\"\")\"");
  assert.equal(csvCell("-1"), "'-1");
  assert.equal(csvCell(null), "");
  assert.equal(csvCell(3.5), "3.5");
});

test("組んだ旅程を、BOM 付き・CRLF の CSV にする（日本時間）", async () => {
  const core = await createCore();
  const r = await core.plan({ wish: "京都で歴史を感じたい", from: "新大阪駅", date: "2026-11-03" });
  const csv = toCsv(r);
  assert.ok(csv.startsWith("﻿日目,日付,開始,終了,種類,名前"));
  const lines = csv.slice(1).trimEnd().split("\r\n");
  const items = r.itinerary.days.flatMap((d) => d.items);
  assert.equal(lines.length, items.length + 1);
  assert.match(lines[1], /^1,2026-11-03,\d{1,2}:\d{2},/);
  const spot = items.find((i) => i.kind === "spot");
  assert.ok(lines.some((l) => l.includes(spot.title)), spot.title);
});
