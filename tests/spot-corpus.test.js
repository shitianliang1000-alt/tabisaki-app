// 観光地ごとの説明文の束（tools/spot_corpus.mjs）を学習の行に直す処理。
// 本物の束（Wikipedia・国土数値情報を含むのでリポジトリに無い）は読まず、手で作った数行で確かめます。

import assert from "node:assert/strict";
import test from "node:test";

import { cleanText, corpusPath, corpusRows, decodeEntities, isListArticle, rowLicense } from "../tools/spot_corpus.mjs";
import { buildDataset, licenseOf, unit, verifyLevel, VERIFY_ACCEPT } from "../tools/export_training_data.mjs";

const text = (name, ...lines) => [name, `カテゴリ: 寺院 / 地域: 東山（京都府） / 座標: 35.0, 135.7`, ...lines].join("\n");
const row = (id, extra = {}) => ({
  id, name: id, category: "寺院", region: "東山", prefecture: "京都府", fame_tier: "known", source: "public", has_wikipedia: false,
  intro: `${id}は京都府京都市東山区にあります。最寄り停留所「五条坂」まで約300mです。`,
  nearest_stop: { name: "五条坂", distance_m: 300 },
  text: text(id, `${id}は京都府京都市東山区にあります。最寄り停留所「五条坂」まで約300mです。`,
    "所在地: 京都府京都市東山区", "最寄り停留所: 「五条坂」まで約300m", "出典: 国土地理院（住所）"),
  ...extra,
});

test("文字の参照を戻す", () => {
  assert.equal(decodeEntities("16.5&#8451;・入江山 (291&nbsp;m)"), "16.5℃・入江山 (291 m)");
});

test("別の記事（〇〇一覧）の本文を見分ける", () => {
  assert.ok(isListArticle("北海道の灯台一覧（ほっかいどうのとうだいいちらん）は、北海道にある灯台", "薫別灯台"));
  assert.ok(!isListArticle("北海道の灯台一覧（ほっかいどうのとうだいいちらん）は、", "北海道の灯台一覧"));
});

test("行の区分: kb/ にあれば kb/ の出どころ、無い mlit は国土数値情報", () => {
  const kb = new Map([["a", { id: "a", src: "tourlist-geocoded" }]]);
  assert.equal(rowLicense({ id: "a", source: "public" }, kb, licenseOf).group, "yahoo-unclear");
  assert.equal(rowLicense({ id: "n0001-1", source: "mlit" }, kb, licenseOf).group, "kokudo-noncommercial");
  assert.equal(rowLicense({ id: "p27-1", source: "mlit" }, kb, licenseOf).source, "kokudo-p27");
  assert.equal(rowLicense({ id: "zz", source: "public" }, kb, licenseOf).group, "unknown");
});

test("本文の掃除: Wikipedia の本文とバス停は、許されないときだけ消す", () => {
  const r = row("清水寺", { has_wikipedia: true });
  r.text = text("清水寺", r.intro, "清水寺（きよみずでら）は、京都府京都市東山区清水にある寺院。", "清水寺（きよみずでら）は、京都府京都市東山区清水にある寺院。",
    "所在地: 京都府京都市東山区", "最寄り停留所: 「五条坂」まで約300m", "出典: Wikipedia「清水寺」(CC BY-SA 4.0)");
  const strict = cleanText(r, { allowText: false, allowBusStop: false });
  assert.ok(!strict.answer.includes("きよみずでら"));
  assert.ok(!strict.answer.includes("五条坂"));
  assert.ok(strict.answer.includes("所在地: 京都府京都市東山区"));
  assert.ok(!strict.answer.startsWith("清水寺\n"), "見出しの名前は外す");
  assert.deepEqual(strict.dropped.sort(), ["bus_stop", "dup_line", "free_text"]);
  const open = cleanText(r, { allowText: true, allowBusStop: true });
  assert.equal(open.answer.match(/きよみずでら/g).length, 1, "重なった行は1つに");
  assert.ok(open.answer.includes("最寄り停留所"));
  // 駅（kb/stops-rail.json にある名前）なら、バス停を入れないときでも残す
  const rail = cleanText(row("駅寺"), { allowText: false, allowBusStop: false, railNames: new Set(["五条坂"]) });
  assert.ok(rail.answer.includes("最寄り停留所"));
});

const deps = (kb, groups, verify = "high", evalIds = []) => ({
  kbById: new Map(kb.map((s) => [s.id, s])), groups, acceptVerify: VERIFY_ACCEPT[verify],
  verify: new Map(kb.map((s) => [s.id, { status: s._status ?? "verified" }])),
  licenseOf, verifyLevel, isEval: (k) => evalIds.includes(k), unit,
});

test("束から行を作る: 区分・裏取り・評価用の場所で外し、数を残す", () => {
  const kb = [{ id: "清水寺", src: "wikidata" }, { id: "ヤフー寺", src: "tourlist-geocoded" }, { id: "低い寺", src: "wikidata", _status: "not_found_web" }, { id: "評価寺", src: "wikidata" }];
  const rows = [row("清水寺"), row("ヤフー寺"), row("低い寺"), row("評価寺"), row("n0001-1", { source: "mlit" }), { id: "壊れ" }];
  const strict = corpusRows(rows, deps(kb, ["cc0", "project", "permissive"], "verified", ["評価寺"]));
  assert.deepEqual(strict.train.map((r) => r.meta.spotIds[0]), ["清水寺"]);
  assert.equal(strict.counts.excluded["license:yahoo-unclear"], 1);
  assert.equal(strict.counts.excluded["license:kokudo-noncommercial"], 1);
  assert.equal(strict.counts.excluded["verify:low"], 1);
  assert.equal(strict.counts.excluded.eval_spot, 1);
  assert.equal(strict.counts.excluded.bad_row, 1);
  assert.equal(strict.train[0].meta.task, "spot_corpus");
  assert.ok(!strict.train[0].messages[1].content.includes("五条坂"), "非商用を入れないときはバス停を消す");
  const nc = corpusRows(rows, deps(kb, ["cc0", "project", "permissive", "cc-by-sa", "odbl", "kokudo-noncommercial", "yahoo-unclear"], "high", ["評価寺"]));
  assert.deepEqual(nc.train.map((r) => r.meta.spotIds[0]).sort(), ["n0001-1", "ヤフー寺", "清水寺"].sort());
  assert.deepEqual(nc.train.find((r) => r.meta.spotIds[0] === "n0001-1").meta.verified, ["high"]);
});

test("書き出し（buildDataset）に束が入り、manifest に数が出る", async () => {
  const kb = {
    kbHash: "x", regions: new Map([["r1", { id: "r1", name: "東山", prefecture: "京都府" }]]),
    spots: [{ id: "清水寺", name: "清水寺", regionId: "r1", category: "寺院", prefecture: "京都府", src: "wikidata" }],
    verify: new Map([["清水寺", { status: "verified" }]]),
  };
  const ds = await buildDataset({ kb, plans: false, evalRate: 0, corpus: [row("清水寺")], railNames: new Set() });
  assert.equal(ds.manifest.counts.corpus.used, 1);
  assert.equal(ds.train.filter((r) => r.meta.task === "spot_corpus").length, 1);
  assert.equal(ds.manifest.options.corpus, true);
});

test("束の場所: 値があればそれ、無ければ SPOTS_CORPUS、それも無ければ .tabisaki/", () => {
  assert.match(corpusPath("x/y.jsonl"), /x\/y\.jsonl$/);
  assert.equal(corpusPath(undefined, { SPOTS_CORPUS: "/data/c.jsonl" }), "/data/c.jsonl");
  assert.match(corpusPath(undefined, {}), /\.tabisaki\/spots-finetune\.jsonl$/);
});
