// ウィキペディアからの一括充実（tools/enrich_wikipedia.mjs、Issue #422）のテスト。
// 通信はせず、ja.wikipedia.org と commons.wikimedia.org の応答を偽物の fetch で返します。

import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  crawl, fetchPages, freeLicense, isAreaArticle, readProgress, recordFor, summarize,
  tidyExtract, titleFor, writeOutputs,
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
  k6: { status: "name_match_medium", wikiTitle: "何かの店" },
};

test("記事名は wikipedia 欄を先に、無ければ確かに結び付いた実在確認の記事を使う", () => {
  assert.deepEqual(titleFor(SPOTS[0], VERIFICATION), { title: "雲場池", via: "wikipedia" });
  assert.deepEqual(titleFor(SPOTS[2], VERIFICATION), { title: "石の教会", via: "verification:name_match_high" });
  assert.equal(titleFor(SPOTS[4], VERIFICATION), null, "名前が似ているだけ（medium）は使わない");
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
