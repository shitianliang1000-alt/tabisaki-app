#!/usr/bin/env node
// 旅さき — スポットの説明文・写真・座標・記事へのリンクを、日本語版ウィキペディアから
// まとめて取ります（Issue #422、統合ドキュメント §3.2・§3.3 Phase 1）。
//
//     node tools/enrich_wikipedia.mjs                 # 全件（途中で止めても続きから）
//     node tools/enrich_wikipedia.mjs --pref=jp20     # 長野県だけ
//     node tools/enrich_wikipedia.mjs --limit=200     # 試しに200記事だけ
//     node tools/enrich_wikipedia.mjs --report        # 通信せず、手元の結果から集計だけ
//     node tools/enrich_wikipedia.mjs --geo --geo-delay=300   # 記事の無いスポットを座標のまわりから探す
//
// **この道具は通信します。** 取るのは ja.wikipedia.org と commons.wikimedia.org だけで、
// 要求は1本ずつ、間に既定1秒（--delay=ミリ秒）を空け、maxlag=5 を付けます。
// 429・5xx・maxlag のときは待ってやり直します。
//
// どの記事を引くか
//   1. スポットの `wikipedia` 欄（記事名）
//   2. それが無ければ、実在確認（kb/verification-*.json）で記事と確かに結び付いたもの
//      （verified・verified_manual・name_match_high）の wikiTitle
//   3. 名前が似ているだけ（name_match_medium・low）の記事は「候補」として取り、記事の座標が
//      スポットから近く（medium 500m・low 200m 以内）、名前も合うときだけ使います
//   4. スポットに Wikidata の項目（wd-Q… の id・実在確認の wikidata）があれば、その項目の
//      日本語版の記事（sitelink）。同じものを指すので、名前は見ません
//   5. まだ無ければ（--geo）、スポットの座標から300m以内の記事を探し（list=geosearch）、
//      名前が同じもの（括弧の注記は除いて比べる）だけを使います
//   別物の説明を付けないため、3〜5 で確かめられなかったものは使いません（理由 candidate_rejected）。
//   4・5 の結果は data/wikipedia/link-progress.jsonl に残し、次の実行では聞き直しません。
//
// 何を取るか（1記事につき）
//   ・冒頭の説明文（プレーンテキスト、最大600字）
//   ・座標（記事の主座標）
//   ・代表写真（Commons の自由なライセンスのものだけ。NC・ND・読めないものは捨てます）
//   ・記事の URL、版番号（revid）、Wikidata の項目番号
//
// 記事が「広すぎる」とき
//   旧軽井沢銀座 → 軽井沢町 のように、スポットより広い記事（市町村など）に結び付いて
//   いることがあります。記事の座標がスポットから2km以上離れているか、記事名が市区町村名
//   （…市・…町・…村・…区）でスポット名と違うときは、`scope: "area"` にして、
//   説明文・写真・座標をスポット自身のものとしては使わない印を付けます（リンクは残します）。
//
// 作るもの（収録 kb/ とは分けて置きます。文は CC BY-SA 4.0 なので、混ぜないためです）
//   data/wiki-enrich/wiki-jpNN-<県>.json … スポットの id ごとの結果と出典
//   data/wiki-enrich/report.json        … 充実率と、取れなかった理由の内訳
//   data/wikipedia/enrich-progress.jsonl … 途中経過（.gitignore 済み。再開に使います）
//
// 出典の表示: 説明文は「出典: Wikipedia『記事名』（CC BY-SA 4.0）」と記事へのリンク、
// 写真は記録の image.author と image.license をそのまま並べてください。消さずに出します。

import { readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { haversineM, loadAllSpots } from "./verify_spots.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WIKI_API = "https://ja.wikipedia.org/w/api.php";
const COMMONS_API = "https://commons.wikimedia.org/w/api.php";
const WIKIDATA_API = "https://www.wikidata.org/w/api.php";
const UA = "tabisaki-kb-enricher/1.0 (https://github.com/shitianliang1000-alt/tabisaki-app; Issue #422)";

export const TEXT_LICENSE = "CC BY-SA 4.0";
export const FAR_M = 2000;          // 記事の座標がこれより離れていたら「広い記事」とみなす
export const EXTRACT_CHARS = 600;
export const TITLE_BATCH = 20;      // TextExtracts は冒頭だけでも1回20記事まで
export const FILE_BATCH = 50;
export const LINKED_STATUSES = new Set(["verified", "verified_manual", "name_match_high"]);
// 名前が似ているだけの記事を使ってよい、記事の座標とスポットの離れ（m）。
export const CANDIDATE_NEAR_M = { name_match_medium: 500, name_match_low: 200 };
export const GEO_RADIUS_M = 300;
export const WIKIDATA_BATCH = 50;

// 取れなかった理由（report.json の reasons）。
export const REASONS = {
  no_title: "記事が結び付いていない",
  missing: "記事が見つからない（削除・改名）",
  disambiguation: "記事が曖昧さ回避のページ",
  area_article: "記事がスポットより広い（市町村など）",
  no_extract: "説明文が取れない",
  no_coords: "記事に座標が無い",
  no_image: "記事に代表写真が無い",
  image_not_free: "代表写真のライセンスが使えない（NC・ND・不明）",
  not_fetched: "まだ取っていない（通信の失敗も含む。再実行で続きから取ります）",
  candidate_rejected: "候補の記事が遠い・名前が合わない（別物とみて使わない）",
};

const OK_LICENSE = /^(CC0|Public domain|PD|CC BY(-SA)?( [0-9.]+)?)/i;
const BAD_LICENSE = /(-NC|-ND|NonCommercial|NoDerivs)/i;
const MUNICIPALITY = /^[^（(]{1,12}[市町村区]$/;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** タグを除いた字だけ（< から > まで読み飛ばす）。 */
export function stripTags(input) {
  let out = "", inTag = false;
  for (const ch of String(input ?? "")) {
    if (ch === "<") inTag = true;
    else if (ch === ">") inTag = false;
    else if (!inTag) out += ch;
  }
  return out.replace(/\s+/g, " ").trim();
}

/** 説明文を整える: 余分な空白を詰め、長ければ文の切れ目で切る。 */
export function tidyExtract(text, max = EXTRACT_CHARS) {
  const s = String(text ?? "").replace(/\s*\n\s*/g, "").replace(/\s+/g, " ").trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const end = cut.lastIndexOf("。");
  return end >= max / 3 ? cut.slice(0, end + 1) : cut + "…";
}

/** 写真のライセンスが使えるか（自由なライセンスで、NC・ND でない）。 */
export function freeLicense(name) {
  const s = String(name ?? "").trim();
  return !!s && OK_LICENSE.test(s) && !BAD_LICENSE.test(s);
}

/**
 * スポットから引く記事名と、その出どころ。無ければ null。
 * links は 4・5 の結果（{ wd: Map(Q → 記事名|null), geo: Map(id → 記事名|null) }）。
 * 確かめが要るものは confirm（{ maxM, name }）を持ちます。
 */
export function titleFor(spot, verification, links = null) {
  if (spot.wikipedia) return { title: spot.wikipedia, via: "wikipedia" };
  const v = verification?.[spot.id];
  if (v?.wikiTitle && LINKED_STATUSES.has(v.status)) return { title: v.wikiTitle, via: `verification:${v.status}` };
  const q = wikidataOf(spot, v);
  const wdTitle = q ? links?.wd?.get(q) : null;
  if (wdTitle) return { title: wdTitle, via: "wikidata" };
  if (v?.wikiTitle && CANDIDATE_NEAR_M[v.status]) {
    return { title: v.wikiTitle, via: `candidate:${v.status}`, confirm: { maxM: CANDIDATE_NEAR_M[v.status], name: true } };
  }
  const geoTitle = links?.geo?.get(spot.id);
  if (geoTitle) return { title: geoTitle, via: "geosearch", confirm: { maxM: GEO_RADIUS_M, name: true } };
  return null;
}

/** スポットの Wikidata の項目番号（id の wd-Q… か、実在確認の wikidata）。 */
export function wikidataOf(spot, v) {
  const m = /^wd-(Q\d+)$/.exec(String(spot?.id ?? ""));
  if (m) return m[1];
  if (/^Q\d+$/.test(String(spot?.wikidata ?? ""))) return spot.wikidata;
  if (/^Q\d+$/.test(String(v?.wikidata ?? ""))) return v.wikidata;
  return null;
}

/** 比べるための名前（NFKC・空白と記号を落とす・括弧の注記を外す）。 */
export function nameCore(s) {
  return String(s ?? "").normalize("NFKC")
    .replace(/\s*[（(][^）)]*[）)]\s*$/, "")
    .replace(/[\s・･'’"“”「」『』、。,.\-‐―~〜]/g, "")
    .toLowerCase();
}

/** 記事名とスポット名が同じものを指していそうか。同じ字か、片方がもう片方に
 *  「の跡・公園」程度（3字以内）を足しただけのときに真。 */
export function sameName(spotName, title) {
  const a = nameCore(spotName), b = nameCore(title);
  if (!a || !b) return false;
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short.length >= 3 && long.length - short.length <= 3 && long.startsWith(short);
}

/** 候補の記事を使ってよいか（confirm の条件）。使えないなら false。 */
export function confirmLink(spot, link, page) {
  if (!link?.confirm) return true;
  // 記事の Wikidata の項目がスポットのものと同じなら、同じものです（湖・島・山のように
  // 広いものは、記事の座標が中心にあってスポットの座標から遠いことがあります）。
  const q = wikidataOf(spot, null);
  if (q && page.wikidata === q) return true;
  if (page.lat == null || !Number.isFinite(spot.lat)) return false;
  if (haversineM(spot.lat, spot.lng, page.lat, page.lng) > link.confirm.maxM) return false;
  if (link.confirm.name && !sameName(spot.name, page.title)) return false;
  return true;
}

/** geosearch の結果から、名前が同じ記事を選ぶ（近い順）。無ければ null。 */
export function pickGeoTitle(spot, results) {
  const hits = (results ?? []).filter((r) => sameName(spot.name, r.title))
    .sort((x, y) => (x.dist ?? 0) - (y.dist ?? 0));
  return hits[0]?.title ?? null;
}

/** 記事がスポットより広いか（市町村の記事・座標が遠い）。 */
export function isAreaArticle(spot, page) {
  if (page.title && page.title !== spot.name && MUNICIPALITY.test(page.title) && !MUNICIPALITY.test(spot.name ?? "")) return true;
  if (page.lat != null && Number.isFinite(spot.lat) &&
      haversineM(spot.lat, spot.lng, page.lat, page.lng) > FAR_M) return true;
  return false;
}

async function getJson(fetchImpl, base, params, { tries = 4, delayMs = 0, maxlag = "5" } = {}) {
  const url = `${base}?${new URLSearchParams({ format: "json", formatversion: "2", ...(maxlag ? { maxlag } : {}), ...params })}`;
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetchImpl(url, { headers: { "User-Agent": UA, Accept: "application/json" } });
      if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data.error?.code === "maxlag") throw new Error("maxlag");
      if (data.error) throw new Error(`${data.error.code}: ${data.error.info ?? ""}`);
      return data;
    } catch (e) {
      lastErr = e;
      if (i < tries - 1) await sleep(delayMs ? delayMs * (i + 1) ** 2 : 0);
    }
  }
  throw lastErr;
}

/** 記事名（最大20件）→ { title → page } 。転送・正規化をたどります。 */
export async function fetchPages(titles, { fetchImpl = fetch, delayMs = 0 } = {}) {
  const data = await getJson(fetchImpl, WIKI_API, {
    action: "query", titles: titles.join("|"), redirects: "1",
    prop: "extracts|coordinates|pageimages|info|pageprops",
    exintro: "1", explaintext: "1", exlimit: "max", exchars: String(EXTRACT_CHARS + 200),
    colimit: "max", piprop: "name", pilimit: "max", pilicense: "any",
    inprop: "url", ppprop: "disambiguation|wikibase_item",
  }, { delayMs });
  const q = data.query ?? {};
  const alias = new Map();
  for (const n of q.normalized ?? []) alias.set(n.from, n.to);
  for (const r of q.redirects ?? []) alias.set(r.from, r.to);
  const byTitle = new Map((q.pages ?? []).map((p) => [p.title, p]));
  const out = new Map();
  for (const t of titles) {
    let cur = t, guard = 0;
    while (alias.has(cur) && guard++ < 5) cur = alias.get(cur);
    const p = byTitle.get(cur);
    if (!p || p.missing || p.invalid) { out.set(t, { title: cur, missing: true }); continue; }
    const c = p.coordinates?.[0];
    out.set(t, {
      title: p.title,
      pageid: p.pageid,
      revid: p.lastrevid ?? null,
      url: p.fullurl ?? `https://ja.wikipedia.org/wiki/${encodeURIComponent(p.title)}`,
      wikidata: p.pageprops?.wikibase_item ?? null,
      disambiguation: p.pageprops ? "disambiguation" in p.pageprops : false,
      extract: tidyExtract(p.extract),
      lat: c ? c.lat : null,
      lng: c ? c.lon : null,
      imageFile: p.pageimage ?? null,
    });
  }
  return out;
}

/** Commons のファイル名（最大50件）→ { file → { url, author, license, licenseUrl, descriptionUrl, free } }。 */
export async function fetchImageInfo(files, { fetchImpl = fetch, delayMs = 0 } = {}) {
  const data = await getJson(fetchImpl, COMMONS_API, {
    action: "query", titles: files.map((f) => `File:${f}`).join("|"),
    prop: "imageinfo", iiprop: "url|extmetadata", iiurlwidth: "1280",
    iiextmetadatafilter: "LicenseShortName|LicenseUrl|Artist|Credit",
  }, { delayMs });
  const q = data.query ?? {};
  const alias = new Map((q.normalized ?? []).map((n) => [n.from, n.to]));
  const byTitle = new Map((q.pages ?? []).map((p) => [p.title, p]));
  const out = new Map();
  for (const f of files) {
    const key = `File:${f}`;
    const p = byTitle.get(alias.get(key) ?? key);
    const ii = p?.imageinfo?.[0];
    if (!ii) { out.set(f, null); continue; }
    const m = ii.extmetadata ?? {};
    const license = stripTags(m.LicenseShortName?.value);
    out.set(f, {
      file: f,
      url: ii.thumburl ?? ii.url,
      original: ii.url,
      descriptionUrl: ii.descriptionurl ?? null,
      author: stripTags(m.Artist?.value) || stripTags(m.Credit?.value) || null,
      license: license || null,
      licenseUrl: m.LicenseUrl?.value ?? null,
      free: freeLicense(license),
    });
  }
  return out;
}

/** 1つのスポットの記録（純関数）。page は fetchPages の値、image は fetchImageInfo の値。 */
export function recordFor(spot, link, page, image, retrievedAt) {
  if (!link) return { status: "skipped", reasons: ["no_title"] };
  if (!page) return { status: "pending", title: link.title, via: link.via, reasons: ["not_fetched"] };
  if (page.missing) return { status: "skipped", title: link.title, via: link.via, reasons: ["missing"] };
  const source = {
    title: page.title, url: page.url, revid: page.revid, wikidata: page.wikidata,
    license: TEXT_LICENSE, retrievedAt,
  };
  if (page.disambiguation) return { status: "skipped", title: page.title, via: link.via, source, reasons: ["disambiguation"] };
  if (!confirmLink(spot, link, page)) return { status: "skipped", reasons: ["candidate_rejected"], candidate: page.title, via: link.via };
  const reasons = [];
  const area = isAreaArticle(spot, page);
  const rec = { status: "ok", title: page.title, via: link.via, scope: area ? "area" : "spot", source };
  if (area) reasons.push("area_article");
  if (page.extract) rec.description = page.extract; else reasons.push("no_extract");
  if (page.lat != null) {
    rec.coords = { lat: page.lat, lng: page.lng };
    if (Number.isFinite(spot.lat)) rec.coords.distanceM = haversineM(spot.lat, spot.lng, page.lat, page.lng);
  } else reasons.push("no_coords");
  if (!page.imageFile) reasons.push("no_image");
  else if (!image || !image.free) reasons.push("image_not_free");
  else {
    rec.image = {
      file: image.file, url: image.url, original: image.original, descriptionUrl: image.descriptionUrl,
      author: image.author, license: image.license, licenseUrl: image.licenseUrl,
    };
  }
  if (reasons.length) rec.reasons = reasons;
  return rec;
}

/** 記録の束から充実率と理由の内訳（純関数）。 */
export function summarize(records) {
  const total = records.length;
  const n = { linked: 0, ok: 0, spotScope: 0, description: 0, image: 0, coords: 0 };
  const reasons = {};
  for (const r of records) {
    if (r.title) n.linked++;
    if (r.status === "ok") n.ok++;
    if (r.status === "ok" && r.scope === "spot") {
      n.spotScope++;
      if (r.description) n.description++;
      if (r.image) n.image++;
      if (r.coords) n.coords++;
    }
    for (const k of r.reasons ?? []) reasons[k] = (reasons[k] ?? 0) + 1;
  }
  const pct = (x) => (total ? Math.round((x / total) * 1000) / 10 : 0);
  return {
    total,
    counts: n,
    rates: {
      linked: pct(n.linked), ok: pct(n.ok), spotScope: pct(n.spotScope),
      description: pct(n.description), image: pct(n.image), coords: pct(n.coords),
    },
    reasons: Object.fromEntries(Object.entries(reasons).sort((a, b) => b[1] - a[1])
      .map(([k, v]) => [k, { count: v, label: REASONS[k] ?? k }])),
  };
}

/** Wikidata の項目（最大50件）→ { Q → 日本語版の記事名|null }。 */
export async function fetchSitelinks(ids, { fetchImpl = fetch, delayMs = 0 } = {}) {
  const data = await getJson(fetchImpl, WIKIDATA_API, {
    action: "wbgetentities", ids: ids.join("|"), props: "sitelinks", sitefilter: "jawiki",
  // Wikidata は複製の遅れ（maxlag）がいつも 5 秒を超えていて、付けると毎回断られます。
  // 読むだけなので付けません（1本ずつ・間を空ける決まりは守ります）。
  }, { delayMs, maxlag: "" });
  const out = new Map();
  for (const q of ids) out.set(q, data.entities?.[q]?.sitelinks?.jawiki?.title ?? null);
  return out;
}

/** 座標のまわりの記事（list=geosearch）。[{ title, dist }]。 */
export async function fetchNearby(lat, lng, { fetchImpl = fetch, delayMs = 0, radiusM = GEO_RADIUS_M } = {}) {
  const data = await getJson(fetchImpl, WIKI_API, {
    action: "query", list: "geosearch", gscoord: `${lat}|${lng}`, gsradius: String(radiusM),
    gslimit: "20", gsnamespace: "0",
  }, { delayMs });
  return (data.query?.geosearch ?? []).map((g) => ({ title: g.title, dist: g.dist }));
}

/** 4・5 の途中経過（JSONL）を読む。{ wd: Map, geo: Map }。 */
export function readLinks(file) {
  const links = { wd: new Map(), geo: new Map() };
  if (!file || !existsSync(file)) return links;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      const o = JSON.parse(line);
      if (o.kind === "wd" && o.q) links.wd.set(o.q, o.title ?? null);
      if (o.kind === "geo" && o.id) links.geo.set(o.id, o.title ?? null);
    } catch { /* 壊れた行は無視 */ }
  }
  return links;
}

/**
 * 記事がまだ無いスポットの記事名を探します（4: Wikidata、5: geosearch）。
 * 1件ごとに linkFile へ書くので、止めても続きから。
 */
export async function resolveLinks(spots, verification, { links = { wd: new Map(), geo: new Map() }, linkFile,
  fetchImpl = fetch, delayMs = 1000, geo = false, geoDelayMs = delayMs, log = () => {} } = {}) {
  const write = (o) => { if (linkFile) appendFileSync(linkFile, JSON.stringify(o) + "\n"); };
  // 候補（確かめが要るもの）しか無いスポットも、Wikidata で確かに結び付くなら、そちらを使います。
  const qs = [...new Set(spots.filter((s) => { const l = titleFor(s, verification, links); return !l || l.confirm; })
    .map((s) => wikidataOf(s, verification?.[s.id])).filter((q) => q && !links.wd.has(q)))];
  for (let i = 0; i < qs.length; i += WIKIDATA_BATCH) {
    const batch = qs.slice(i, i + WIKIDATA_BATCH);
    try {
      for (const [q, title] of await fetchSitelinks(batch, { fetchImpl, delayMs })) {
        links.wd.set(q, title); write({ kind: "wd", q, title });
      }
    } catch (e) { log(`  Wikidata の取得に失敗（${e.message}）。次回に回します`); }
    if (delayMs) await sleep(delayMs);
  }
  if (qs.length) log(`  Wikidata: ${qs.length} 項目を引きました`);
  if (!geo) return links;
  const rest = spots.filter((s) => !titleFor(s, verification, links) && !links.geo.has(s.id)
    && Number.isFinite(s.lat) && Number.isFinite(s.lng))
    .sort((a, b) => (b.fame_score ?? 0) - (a.fame_score ?? 0));
  let found = 0;
  for (let i = 0; i < rest.length; i++) {
    const s = rest[i];
    try {
      const title = pickGeoTitle(s, await fetchNearby(s.lat, s.lng, { fetchImpl, delayMs: geoDelayMs }));
      if (title) found++;
      links.geo.set(s.id, title); write({ kind: "geo", id: s.id, title });
    } catch (e) { log(`  近くの記事の取得に失敗（${s.id}: ${e.message}）`); }
    if (geoDelayMs) await sleep(geoDelayMs);
    if ((i + 1) % 500 === 0 || i + 1 === rest.length) log(`  近くの記事: ${i + 1}/${rest.length}（見つかった ${found}）`);
  }
  return links;
}

/** 途中経過（JSONL）を読む。title → { page, image, retrievedAt }。 */
export function readProgress(file) {
  const done = new Map();
  if (!existsSync(file)) return done;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      const o = JSON.parse(line);
      if (o.title && o.page) done.set(o.title, o);
    } catch { /* 壊れた行（途中で止めたとき）は無視 */ }
  }
  return done;
}

function loadVerification(kbDir) {
  const out = {};
  const index = JSON.parse(readFileSync(path.join(kbDir, "index.json"), "utf8"));
  for (const shard of index.shards) {
    const f = path.join(kbDir, shard.file.replace(/^spots-/, "verification-"));
    if (!existsSync(f)) continue;
    Object.assign(out, JSON.parse(readFileSync(f, "utf8")).records ?? {});
  }
  return out;
}

/**
 * 記事を取って途中経過に足していく。取ったぶんは1件ごとに progress へ書くので、
 * どこで止めても次はその続きから始まります。
 */
export async function crawl(titles, { progressFile, done = new Map(), fetchImpl = fetch, delayMs = 1000, log = () => {},
  retrievedAt = new Date().toISOString().slice(0, 10) } = {}) {
  const todo = titles.filter((t) => !done.has(t));
  for (let i = 0; i < todo.length; i += TITLE_BATCH) {
    const batch = todo.slice(i, i + TITLE_BATCH);
    let pages;
    try {
      pages = await fetchPages(batch, { fetchImpl, delayMs });
    } catch (e) {
      log(`  記事の取得に失敗（${e.message}）。この束は次回に回します`);
      continue;
    }
    if (delayMs) await sleep(delayMs);
    const files = [...new Set([...pages.values()].map((p) => p.imageFile).filter(Boolean))];
    const images = new Map();
    for (let j = 0; j < files.length; j += FILE_BATCH) {
      try {
        for (const [f, info] of await fetchImageInfo(files.slice(j, j + FILE_BATCH), { fetchImpl, delayMs })) images.set(f, info);
      } catch (e) {
        log(`  写真の情報の取得に失敗（${e.message}）`);
      }
      if (delayMs) await sleep(delayMs);
    }
    for (const t of batch) {
      const page = pages.get(t);
      // 写真の情報だけ取れなかった記事は、次回に取り直すため書きません
      if (page?.imageFile && !images.has(page.imageFile)) continue;
      const row = { title: t, page, image: page?.imageFile ? images.get(page.imageFile) : null, retrievedAt };
      done.set(t, row);
      if (progressFile) appendFileSync(progressFile, JSON.stringify(row) + "\n");
    }
    log(`  ${Math.min(i + TITLE_BATCH, todo.length)}/${todo.length} 記事`);
  }
  return done;
}

/** 途中経過から県ごとのファイルと report.json を作ります。 */
export function writeOutputs(spots, verification, done, outDir, retrievedAt, links = null) {
  mkdirSync(outDir, { recursive: true });
  const byShard = new Map();
  const all = [];
  for (const s of spots) {
    const link = titleFor(s, verification, links);
    const row = link ? done.get(link.title) : null;
    const rec = recordFor(s, link, row?.page, row?.image, row?.retrievedAt ?? retrievedAt);
    all.push(rec);
    const shard = s._shard.replace(/^spots-/, "wiki-");
    if (!byShard.has(shard)) byShard.set(shard, {});
    byShard.get(shard)[s.id] = rec;
  }
  for (const [file, records] of byShard) {
    writeFileSync(path.join(outDir, file), JSON.stringify({
      version: 1,
      generatedBy: "tools/enrich_wikipedia.mjs",
      license: { text: `${TEXT_LICENSE}（出典: ウィキペディア日本語版の各記事。source.url を表示）`,
        images: "写真ごとに image.license・image.author を表示（Wikimedia Commons）" },
      records,
    }) + "\n");
  }
  const report = { generatedBy: "tools/enrich_wikipedia.mjs", ...summarize(all) };
  const byPref = {};
  for (const [file, records] of byShard) byPref[file] = summarize(Object.values(records)).rates;
  report.byShard = byPref;
  writeFileSync(path.join(outDir, "report.json"), JSON.stringify(report, null, 1) + "\n");
  return report;
}

async function main(argv) {
  const opt = Object.fromEntries(argv.filter((a) => a.startsWith("--")).map((a) => {
    const [k, v] = a.slice(2).split("=");
    return [k, v ?? true];
  }));
  const kbDir = path.join(ROOT, "kb");
  const outDir = path.resolve(opt.out ?? path.join(ROOT, "data", "wiki-enrich"));
  const progressFile = path.resolve(opt.progress ?? path.join(ROOT, "data", "wikipedia", "enrich-progress.jsonl"));
  const linkFile = path.resolve(opt.links ?? path.join(ROOT, "data", "wikipedia", "link-progress.jsonl"));
  mkdirSync(path.dirname(progressFile), { recursive: true });

  let spots = loadAllSpots(kbDir);
  if (opt.pref) spots = spots.filter((s) => s._shard.startsWith(`spots-${opt.pref}`));
  const verification = loadVerification(kbDir);
  const links = readLinks(linkFile);
  const delayMs = opt.delay != null ? Number(opt.delay) : 1000;
  if (!opt.report) {
    await resolveLinks(spots, verification, { links, linkFile, delayMs, geo: Boolean(opt.geo),
      geoDelayMs: opt["geo-delay"] != null ? Number(opt["geo-delay"]) : delayMs, log: console.log });
  }
  // 有名なスポットの記事から先に取ります（途中で止めても、効き目の大きいところが先に埋まる）
  const fame = new Map();
  for (const s of spots) {
    const l = titleFor(s, verification, links);
    if (l) fame.set(l.title, Math.max(fame.get(l.title) ?? 0, s.fame_score ?? 0));
  }
  let titles = [...fame.keys()].sort((a, b) => fame.get(b) - fame.get(a));
  const done = readProgress(progressFile);
  console.log(`スポット ${spots.length} 件 / 引く記事 ${titles.length} 件 / 取得済み ${titles.filter((t) => done.has(t)).length} 件`);

  if (!opt.report) {
    if (opt.limit) titles = titles.filter((t) => !done.has(t)).slice(0, Number(opt.limit));
    await crawl(titles, { progressFile, done, delayMs, log: console.log });
  }
  const report = writeOutputs(spots, verification, done, outDir, new Date().toISOString().slice(0, 10), links);
  console.log(`充実率: 記事あり ${report.rates.linked}% / スポット自身の説明 ${report.rates.description}% / 写真 ${report.rates.image}% / 座標 ${report.rates.coords}%`);
  console.log("取れなかった理由:", Object.entries(report.reasons).map(([k, v]) => `${v.label} ${v.count}`).join("、"));
  console.log(`書き出し: ${path.relative(ROOT, outDir)}/`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2)).catch((e) => { console.error(e); process.exit(1); });
}
