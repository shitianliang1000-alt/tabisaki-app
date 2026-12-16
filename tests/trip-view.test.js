// #514 アプリが無くても、共有された旅程を読めるページ（trip.html・js/trip-view.js）。
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { packTrip } from "../js/snapshot.js";
import { conditionRows, dayLabel, hm, readConditions, tripRows } from "../js/trip-view.js";
import { unpackTrip } from "../js/snapshot.js";

const itin = {
  title: "鎌倉で寺と海", subtitle: "日帰り",
  days: [{ date: "2026-12-19T00:00:00+09:00", items: [
    { kind: "transit", title: "東京 → 鎌倉", start: "2026-12-19T09:05:00+09:00", end: "2026-12-19T10:00:00+09:00", detail: "JR横須賀線" },
    { kind: "spot", title: "鶴岡八幡宮", start: "2026-12-19T10:10:00+09:00", end: "2026-12-19T11:00:00+09:00", backup: { text: "雨なら鎌倉国宝館" } },
    { kind: "free", title: "空き", start: "2026-12-19T11:00:00+09:00" },
    { kind: "meal", title: "昼ごはん", start: "2026-12-19T12:00:00+09:00", food: { dish: "しらす丼" } },
  ] }],
};

test("旅程を日本時間の行に並べる（空き時間は出さない）", async () => {
  const rows = tripRows(itin);
  assert.equal(rows.length, 1);
  assert.match(rows[0].label, /12月19日/);
  assert.deepEqual(rows[0].items.map((x) => [x.time, x.mark, x.title]),
    [["9:05", "移動", "東京 → 鎌倉"], ["10:10", "立寄", "鶴岡八幡宮"], ["12:00", "食事", "昼ごはん"]]);
  assert.deepEqual(rows[0].items[1].sub, ["代わり: 雨なら鎌倉国宝館"]);
  assert.equal(hm("bad"), "--:--");
  assert.equal(dayLabel(""), "");
});

test("アプリが作るリンク（#t=…）をそのまま読める", async () => {
  const code = await packTrip({ title: itin.title, itin });
  const out = await unpackTrip(code);
  assert.equal(out.ok, true);
  assert.equal(tripRows(out.trip.itin)[0].items[1].title, "鶴岡八幡宮");
});

test("前の Web 版の条件のリンク（?p=…）を読む。壊れていれば null", () => {
  const v = { note: "温泉と海", from: "東京駅", purposes: ["温泉"], dep: "09:00" };
  const code = Buffer.from(JSON.stringify(v), "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const got = readConditions(code);
  assert.deepEqual(conditionRows(got).map(([k]) => k), ["したいこと", "出発", "出発の時刻", "目的"]);
  assert.equal(readConditions("%%%"), null);
  assert.equal(readConditions(Buffer.from("[1]").toString("base64")), null);
});

test("ページは自前の JS だけで、innerHTML を使わない。公開サイトの組み立てに入っている", () => {
  const js = readFileSync("js/trip-view.js", "utf8");
  assert.doesNotMatch(js, /innerHTML|insertAdjacentHTML|fetch\(/);
  const html = readFileSync("trip.html", "utf8");
  assert.match(html, /script-src 'self'/);
  assert.match(html, /<meta name="robots" content="noindex">/);
  const sh = readFileSync("tools/build_site.sh", "utf8");
  assert.match(sh, /trip\.html/);
  assert.match(sh, /cp js\/trip-view\.js js\/snapshot\.js js\/transfer\.js/);
  const ht = readFileSync("php/.htaccess", "utf8");
  assert.match(ht, /RewriteRule \^\(app\/\?\|index\\\.html\|app\\\.php\)\$ \/trip \[R=301,L\]/);
});
