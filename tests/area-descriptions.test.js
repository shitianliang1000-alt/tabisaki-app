// #428 エリアページで、収録の説明が読めないスポットに記事の書き出しを添える。
import { test } from "node:test";
import assert from "node:assert/strict";
import { pickDescriptions } from "../tools/area_descriptions.mjs";
import { attachWikiDescriptions, renderPrefPage, wikiUrl } from "../tools/build_area_pages.mjs";
import { analyzeAreaQuality } from "../tools/area_quality.mjs";

const ok = (title, description) => ({ status: "ok", scope: "spot", description, source: { title } });

test("収録の説明が読めて、記事と確かに結び付いたものだけを拾う", () => {
  const spots = [
    { id: "a", name: "湖A", description: "" },
    { id: "b", name: "寺B", description: "寺Bは、800年に建てられた寺で、春の桜と秋の紅葉で知られる。" },
    { id: "c", name: "山C", description: "" },
    { id: "d", name: "島D", description: "" },
  ];
  const wiki = new Map([
    ["a", ok("湖A", "湖Aは、火山の噴火でできた湖で、冬は全面が凍り、氷上の釣りでにぎわう。")],
    ["b", ok("寺B", "寺Bは寺である。ほかの説明。")],
    ["c", { ...ok("山C", "山Cは、高い山。"), scope: "area" }],
    ["d", { status: "candidate_rejected" }],
  ]);
  const got = pickDescriptions(spots, wiki);
  assert.deepEqual(Object.keys(got), ["a"]);
  assert.equal(got.a.w, "湖A");
  assert.match(got.a.t, /氷上の釣り/);
});

test("ページには記事へのリンクと CC BY-SA 4.0 を添え、文は書き換えない（エスケープだけ）", () => {
  const spots = [{ id: "x", name: "湖<A>", category: "湖", fame_tier: "major", description: "", regionId: "r1" }];
  assert.equal(attachWikiDescriptions(spots, { records: { x: { t: "湖<A>は凍る湖。", w: "湖 A (北海道)" } } }), 1);
  const { html } = renderPrefPage({ prefName: "北海道", prefSlug: "hokkaido", spots, regions: [], base: "https://example.test/" });
  assert.match(html, /湖&lt;A&gt;は凍る湖。（<a href="https:\/\/ja\.wikipedia\.org\/wiki\/%E6%B9%96_A_\(%E5%8C%97%E6%B5%B7%E9%81%93\)" rel="noopener">ウィキペディア<\/a>・CC BY-SA 4.0）/);
  assert.equal(wikiUrl("a b"), "https://ja.wikipedia.org/wiki/a_b");
  // __proto__ などの鍵では付けない
  const z = [{ id: "__proto__", name: "z" }];
  assert.equal(attachWikiDescriptions(z, JSON.parse('{"records":{"__proto__":{"t":"x","w":"y"}}}')), 0);
});

test("品質の集計は、添える書き出しがあれば説明ありと数える", () => {
  const regions = [{ id: "r1", name: "R", prefecture: "P" }];
  const spots = [{ id: "x", name: "湖", regionId: "r1", description: "" }];
  assert.equal(analyzeAreaQuality(regions, spots)[0].descMissing, 1);
  assert.equal(analyzeAreaQuality(regions, spots, { x: { t: "湖は、とても大きな湖で、冬は凍ってしまう。", w: "湖" } })[0].descMissing, 0);
});
