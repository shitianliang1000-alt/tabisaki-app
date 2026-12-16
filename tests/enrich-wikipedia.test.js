// ウィキペディアからの一括充実（tools/enrich_wikipedia.mjs、Issue #422）のテスト。
// 通信はせず、ja.wikipedia.org と commons.wikimedia.org の応答を偽物の fetch で返します。

import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  confirmLink, crawl, fetchPages, freeLicense, isAreaArticle, nameCore, pickGeoTitle, readLinks, readProgress,
  recordFor, resolveLinks, sameName, summarize, tidyExtract, titleFor, wikidataOf, writeOutputs,
} from "../tools/enrich_wikipedia.mjs";

const PAGES = {
  雲場池: {
    pageid: 1, title: "雲場池", lastrevid: 101, fullurl: "https://ja.wikipedia.org/wiki/%E9%9B%B2%E5%A0%B4%E6%B1%A0",
    extract: "雲場池（くもばいけ）は、長野県北佐久郡軽井沢町にある池。\n別名「スワンレイク」。",
    coordinates: [{ lat: 36.3480, lon: 138.6240 }], pageimage: "Kumoba_pond.jpg",
    pageprops: { wikibase_item: "Q11581580" },
  },
  軽井沢町: {
    pageid: 2, title: "軽井沢町", lastrevid: 102, fullurl: "https://ja.wikipedia.org/wiki/x",
    extract: "軽井沢町は、長野県の東部にある町。", coordinates: [{ lat: 36.3484, lon: 138.5969 }],
    pageimage: "Karuizawa_nc.jpg", pageprops: {},
  },
  石の教会: {
    pageid: 3, title: "石の教会 内村鑑三記念堂", lastrevid: 103, fullurl: "https://ja.wikipedia.org/wiki/y",
    extract: "", pageprops: {},
  },
  浅間: { pageid: 4, title: "浅間", pageprops: { disambiguation: "" } },
};
const IMAGES = {
  "File:Kumoba_pond.jpg": { license: "CC BY-SA 4.0", artist: "<a href=\"//x\">Taro</a>" },
  "File:Karuizawa_nc.jpg": { license: "CC BY-NC-SA 2.0", artist: "Hanako" },
};

function fakeFetch(calls = []) {
  return async (url) => {
    const u = new URL(url);
    calls.push(u);
    const titles = u.searchParams.get("titles").split("|");
    if (u.host === "ja.wikipedia.org") {
      const redirects = [];
      const pages = [];
      for (const t of titles) {
        if (t === "石の教会") redirects.push({ from: t, to: "石の教会 内村鑑三記念堂" });
        const p = PAGES[t];
        pages.push(p ?? { title: t, missing: true });
      }
      return { ok: true, status: 200, json: async () => ({ query: { redirects, pages } }) };
    }
    const pages = titles.map((t) => IMAGES[t]
      ? { title: t, imageinfo: [{ url: `https://upload.example/${t}`, thumburl: `https://upload.example/thumb/${t}`,
          descriptionurl: `https://commons.example/${t}`,
          extmetadata: { LicenseShortName: { value: IMAGES[t].license }, Artist: { value: IMAGES[t].artist } } }] }
      : { title: t, missing: true });
    return { ok: true, status: 200, json: async () => ({ query: { pages } }) };
  };
}

const SPOTS = [
  { id: "k2", name: "雲場池", lat: 36.3478, lng: 138.6236, wikipedia: "雲場池", fame_score: 69, _shard: "spots-jp20-nagano.json" },
  { id: "k1", name: "旧軽井沢銀座", lat: 36.3547, lng: 138.6367, wikipedia: "軽井沢町", fame_score: 82, _shard: "spots-jp20-nagano.json" },
  { id: "k4", name: "石の教会", lat: 36.3330, lng: 138.5800, fame_score: 40, _shard: "spots-jp20-nagano.json" },
  { id: "k5", name: "浅間", lat: 36.4, lng: 138.5, wikipedia: "浅間", _shard: "spots-jp20-nagano.json" },
  { id: "k6", name: "名もない店", lat: 36.3, lng: 138.6, _shard: "spots-jp20-nagano.json" },
  { id: "k7", name: "消えた記事", lat: 36.3, lng: 138.6, wikipedia: "存在しない記事", _shard: "spots-jp20-nagano.json" },
];
const VERIFICATION = {
  k4: { status: "name_match_high", wikiTitle: "石の教会" },
  k6: { status: "not_found_web" },
};

test("記事名は wikipedia 欄を先に、無ければ確かに結び付いた実在確認の記事を使う", () => {
  assert.deepEqual(titleFor(SPOTS[0], VERIFICATION), { title: "雲場池", via: "wikipedia" });
  assert.deepEqual(titleFor(SPOTS[2], VERIFICATION), { title: "石の教会", via: "verification:name_match_high" });
  assert.equal(titleFor(SPOTS[4], VERIFICATION), null);
  // 名前が似ているだけ（medium・low）は「候補」。座標と名前で確かめてから使う
  assert.deepEqual(titleFor({ id: "m" }, { m: { status: "name_match_medium", wikiTitle: "何かの店" } }),
    { title: "何かの店", via: "candidate:name_match_medium", confirm: { maxM: 500, name: true } });
  assert.equal(titleFor({ id: "m" }, { m: { status: "name_match_low", wikiTitle: "x" } }).confirm.maxM, 200);
});

test("Wikidata の項目と geosearch の結果も記事名に使う（#422）", () => {
  const links = { wd: new Map([["Q1", "白糸の滝 (静岡県)"]]), geo: new Map([["g1", "小さな滝"], ["g2", null]]) };
  assert.equal(wikidataOf({ id: "wd-Q1" }), "Q1");
  assert.equal(wikidataOf({ id: "x" }, { wikidata: "Q9" }), "Q9");
  assert.equal(wikidataOf({ id: "x" }), null);
  assert.deepEqual(titleFor({ id: "wd-Q1" }, {}, links), { title: "白糸の滝 (静岡県)", via: "wikidata" });
  assert.deepEqual(titleFor({ id: "g1" }, {}, links), { title: "小さな滝", via: "geosearch", confirm: { maxM: 300, name: true } });
  assert.equal(titleFor({ id: "g2" }, {}, links), null);
});

test("名前の比べかた：括弧の注記・空白・記号・全角半角はならす", () => {
  assert.equal(nameCore("白糸の滝 (静岡県)"), "白糸の滝");
  assert.equal(nameCore("ＡＢＣ　タワー"), "abcタワー");
  assert.equal(sameName("清水寺", "清水寺 (京都市)"), true);
  assert.equal(sameName("宗谷岬", "宗谷岬公園"), true, "3字以内の足し算は同じとみる");
  assert.equal(sameName("宗谷岬", "宗谷岬灯台記念館"), false);
  assert.equal(sameName("滝", "白糸の滝"), false);
  assert.equal(sameName("橋本家", "りんご"), false);
});

test("候補の記事は、近くて名前が合うときだけ使う", () => {
  const spot = { name: "雲場池", lat: 36.3478, lng: 138.6236 };
  const link = { title: "雲場池", via: "candidate:name_match_medium", confirm: { maxM: 500, name: true } };
  assert.equal(confirmLink(spot, link, { title: "雲場池", lat: 36.348, lng: 138.624 }), true);
  assert.equal(confirmLink(spot, link, { title: "雲場池", lat: 36.36, lng: 138.624 }), false, "1km 以上離れている");
  assert.equal(confirmLink(spot, link, { title: "軽井沢町", lat: 36.348, lng: 138.624 }), false, "名前が違う");
  assert.equal(confirmLink(spot, link, { title: "雲場池", lat: null }), false, "座標が無ければ確かめられない");
  assert.equal(confirmLink(spot, { title: "雲場池" }, { title: "x", lat: null }), true, "確かめの要らない結び付き");
  // 湖や島のように広いものは、記事の Wikidata の項目が同じなら遠くても使う
  const lake = { id: "wd-Q1140672", name: "猪苗代湖", lat: 37.47472, lng: 140.09361 };
  assert.equal(confirmLink(lake, { ...link, title: "猪苗代湖" }, { title: "猪苗代湖", lat: 37.48, lng: 140.08, wikidata: "Q1140672" }), true);
  assert.equal(confirmLink(lake, { ...link, title: "猪苗代湖" }, { title: "猪苗代湖", lat: 37.48, lng: 140.08, wikidata: "Q9" }), false);
  const rec = recordFor(spot, link, { title: "雲場池", lat: 37, lng: 139, url: "u" }, null, "2026-12-13");
  assert.deepEqual(rec.reasons, ["candidate_rejected"]);
  assert.equal(pickGeoTitle(spot, [{ title: "軽井沢町", dist: 10 }, { title: "雲場池 (軽井沢町)", dist: 80 },
    { title: "雲場池", dist: 20 }]), "雲場池");
  assert.equal(pickGeoTitle(spot, [{ title: "矢ケ崎公園", dist: 5 }]), null);
});

test("Wikidata と近くの記事を引き、途中経過を残して続きから（#422）", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "wiki-links-"));
  const linkFile = path.join(dir, "links.jsonl");
  const calls = [];
  const fetchImpl = async (url) => {
    const u = new URL(url);
    calls.push(u);
    if (u.host === "www.wikidata.org") {
      const entities = {};
      for (const q of u.searchParams.get("ids").split("|")) {
        entities[q] = q === "Q10" ? { sitelinks: { jawiki: { title: "タウシュベツ川橋梁" } } } : { sitelinks: {} };
      }
      return { ok: true, status: 200, json: async () => ({ entities }) };
    }
    const geosearch = u.searchParams.get("gscoord").startsWith("35|")
      ? [{ title: "東大寺", dist: 40 }, { title: "名もない寺", dist: 12 }] : [];
    return { ok: true, status: 200, json: async () => ({ query: { geosearch } }) };
  };
  const spots = [
    { id: "wd-Q10", name: "タウシュベツ橋", lat: 43.4, lng: 143.2 },
    { id: "wd-Q11", name: "どこか", lat: 43.5, lng: 143.2 },
    { id: "s1", name: "名もない寺", lat: 35.0, lng: 135.8 },
    { id: "s2", name: "ひとけのない丘", lat: 36.0, lng: 136.0 },
  ];
  const links = await resolveLinks(spots, {}, { linkFile, fetchImpl, delayMs: 0, geo: true });
  assert.equal(links.wd.get("Q10"), "タウシュベツ川橋梁");
  assert.equal(links.wd.get("Q11"), null);
  assert.equal(links.geo.get("s1"), "名もない寺");
  assert.equal(links.geo.get("s2"), null);
  assert.equal(links.geo.has("wd-Q10"), false, "Wikidata で見つかったものは近くを探さない");
  assert.equal(calls.filter((u) => u.host === "www.wikidata.org").length, 1, "50件までは1回で");
  assert.equal(calls.find((u) => u.host === "www.wikidata.org").searchParams.has("maxlag"), false,
    "Wikidata は複製の遅れでいつも断られるので maxlag を付けない");
  const again = readLinks(linkFile);
  assert.equal(again.geo.get("s1"), "名もない寺");
  calls.length = 0;
  await resolveLinks(spots, {}, { links: again, linkFile, fetchImpl, delayMs: 0, geo: true });
  assert.equal(calls.length, 0, "引いたものは聞き直さない");
});

test("説明文は改行を詰め、長ければ文の切れ目で切る", () => {
  assert.equal(tidyExtract("池。\n別名。"), "池。別名。");
  const long = "あ".repeat(300) + "。" + "い".repeat(400) + "。";
  assert.equal(tidyExtract(long, 600), "あ".repeat(300) + "。");
});

test("写真は自由なライセンスだけ（NC・ND・不明は使わない）", () => {
  assert.equal(freeLicense("CC BY-SA 4.0"), true);
  assert.equal(freeLicense("CC0"), true);
  assert.equal(freeLicense("Public domain"), true);
  assert.equal(freeLicense("CC BY-NC-SA 2.0"), false);
  assert.equal(freeLicense("CC BY-ND 4.0"), false);
  assert.equal(freeLicense(""), false);
});

test("市町村の記事・遠い記事は「広い記事」として扱う", () => {
  assert.equal(isAreaArticle(SPOTS[1], { title: "軽井沢町", lat: 36.3484, lng: 138.5969 }), true);
  assert.equal(isAreaArticle(SPOTS[0], { title: "雲場池", lat: 36.348, lng: 138.624 }), false);
  assert.equal(isAreaArticle(SPOTS[0], { title: "雲場池", lat: 36.5, lng: 138.624 }), true, "2km より遠い");
  assert.equal(isAreaArticle({ name: "軽井沢町", lat: 36.35, lng: 138.6 }, { title: "軽井沢町", lat: 36.3484, lng: 138.5969 }), false);
});

test("転送をたどり、記事が無い・曖昧さ回避も見分ける", async () => {
  const pages = await fetchPages(["雲場池", "石の教会", "浅間", "存在しない記事"], { fetchImpl: fakeFetch() });
  assert.equal(pages.get("雲場池").lat, 36.348);
  assert.equal(pages.get("雲場池").wikidata, "Q11581580");
  assert.equal(pages.get("石の教会").title, "石の教会 内村鑑三記念堂");
  assert.equal(pages.get("浅間").disambiguation, true);
  assert.equal(pages.get("存在しない記事").missing, true);
});

test("一括取得から記録・出典・充実率と理由の内訳まで", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "wiki-enrich-"));
  const progressFile = path.join(dir, "progress.jsonl");
  const calls = [];
  const titles = ["雲場池", "軽井沢町", "石の教会", "浅間", "存在しない記事"];
  const done = await crawl(titles, { progressFile, fetchImpl: fakeFetch(calls), delayMs: 0, retrievedAt: "2026-12-11" });
  assert.equal(done.size, 5);
  assert.equal(calls.filter((u) => u.host === "ja.wikipedia.org").length, 1, "20件までは1回でまとめて取る");
  for (const u of calls) assert.equal(u.searchParams.get("maxlag"), "5");

  const report = writeOutputs(SPOTS, VERIFICATION, done, dir, "2026-12-11");
  const out = JSON.parse(readFileSync(path.join(dir, "wiki-jp20-nagano.json"), "utf8"));
  const kumo = out.records.k2;
  assert.equal(kumo.status, "ok");
  assert.equal(kumo.scope, "spot");
  assert.equal(kumo.description, "雲場池（くもばいけ）は、長野県北佐久郡軽井沢町にある池。別名「スワンレイク」。");
  assert.equal(kumo.source.license, "CC BY-SA 4.0");
  assert.equal(kumo.source.revid, 101);
  assert.equal(kumo.source.retrievedAt, "2026-12-11");
  assert.equal(kumo.image.author, "Taro", "作者名からタグを除く");
  assert.equal(kumo.image.license, "CC BY-SA 4.0");
  assert.ok(kumo.coords.distanceM < 100);

  const ginza = out.records.k1;
  assert.equal(ginza.scope, "area");
  assert.ok(ginza.reasons.includes("area_article"));
  assert.ok(ginza.reasons.includes("image_not_free"));
  assert.equal(ginza.image, undefined, "NC の写真は付けない");

  assert.deepEqual(out.records.k4.reasons, ["no_extract", "no_coords", "no_image"]);
  assert.deepEqual(out.records.k5.reasons, ["disambiguation"]);
  assert.deepEqual(out.records.k6.reasons, ["no_title"]);
  assert.deepEqual(out.records.k7.reasons, ["missing"]);

  assert.equal(report.total, 6);
  assert.equal(report.counts.description, 1, "広い記事の説明はスポット自身のものとして数えない");
  assert.equal(report.reasons.no_title.count, 1);
  assert.match(report.reasons.area_article.label, /広い/);
  assert.ok(report.byShard["wiki-jp20-nagano.json"]);
});

test("途中で止めても続きから（取得済みの記事は取り直さない）", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "wiki-enrich-"));
  const progressFile = path.join(dir, "progress.jsonl");
  await crawl(["雲場池"], { progressFile, fetchImpl: fakeFetch(), delayMs: 0 });
  // 途中で切れた行が残っていても読める
  writeFileSync(progressFile, readFileSync(progressFile, "utf8") + "{\"title\":\"軽井");
  const done = readProgress(progressFile);
  assert.deepEqual([...done.keys()], ["雲場池"]);
  const calls = [];
  await crawl(["雲場池", "軽井沢町"], { progressFile, done, fetchImpl: fakeFetch(calls), delayMs: 0 });
  const asked = calls.filter((u) => u.host === "ja.wikipedia.org").map((u) => u.searchParams.get("titles"));
  assert.deepEqual(asked, ["軽井沢町"]);
});

test("通信が失敗した束は書かず、次回に回す", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "wiki-enrich-"));
  const progressFile = path.join(dir, "progress.jsonl");
  const failing = async () => ({ ok: false, status: 503, json: async () => ({}) });
  const done = await crawl(["雲場池"], { progressFile, fetchImpl: failing, delayMs: 0 });
  assert.equal(done.size, 0);
  const rec = recordFor(SPOTS[0], { title: "雲場池", via: "wikipedia" }, undefined, null, "2026-12-11");
  assert.equal(rec.status, "pending");
  assert.deepEqual(rec.reasons, ["not_fetched"]);
  assert.equal(summarize([rec]).reasons.not_fetched.count, 1);
});
