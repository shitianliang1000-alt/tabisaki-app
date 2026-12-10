// 旅程カオス・テスト ＆ 圏外サバイバル・カプセル（packages/journey/chaos.mjs・tabisaki chaos・
// POST /v1/plan?chaos_test=1&compile_fallback=true）の試験。通信はしません。

process.env.TZ = "Asia/Tokyo";

import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { simulateOnce } from "../packages/journey/simulate.mjs";
import {
  BRANCHES, CHAOS_DEFAULTS, capsuleHtml, chaosTest, chaosText, compileFallback, isComplete,
  recoverBranch, wilson,
} from "../packages/journey/chaos.mjs";
import { parseMinutes } from "../packages/cli/bin/chaos.mjs";

const t = (h, m = 0) => new Date(`2026-11-07T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00+09:00`);
const museum = { id: "m1", name: "試験の美術館", category: "美術館", lat: 35.24, lng: 139.02, hours: { open: 10, close: 17 } };
const park = { id: "p1", name: "試験の公園", category: "公園", lat: 35.25, lng: 139.03, hours: { open: 0, close: 24 } };
const coast = { id: "c1", name: "試験の海岸", category: "海岸", lat: 35.26, lng: 139.04, hours: { open: 0, close: 24 } };
const indoorNear = { id: "i1", name: "雨でも行ける資料館", category: "博物館", lat: 35.261, lng: 139.041, fame_tier: "known" };

/** 余裕 slackMin 分で帰ってくる旅程。 */
const trip = (slackMin = 30) => ({
  title: "試験の旅",
  days: [{
    date: t(0),
    items: [
      { kind: "transit", title: "駅 → 美術館", start: t(9), end: t(10) },
      { kind: "spot", title: museum.name, spotId: "m1", place: museum, start: t(10), end: t(11, 30) },
      { kind: "transit", title: "公園へ移動", start: t(11, 30), end: t(12) },
      { kind: "spot", title: park.name, spotId: "p1", place: park, start: t(12), end: t(13) },
      { kind: "transit", title: "海岸へ移動", start: t(13), end: t(13, 30) },
      { kind: "spot", title: coast.name, spotId: "c1", place: coast, start: t(13, 30), end: t(14, 30) },
      { kind: "transit", title: "海岸 → 駅", start: t(14, 30), end: t(15, 30) },
    ],
  }],
});
const request = (slackMin = 30) => ({ arriveBy: new Date(t(15, 30).getTime() + slackMin * 60000) });

test("障害なしでは成り立ち、perturb で移動を遅らせると帰りがずれる", () => {
  const base = simulateOnce(trip(), request());
  assert.equal(base.ok, true);
  const late = simulateOnce(trip(), request(), { perturb: ({ item }) => (item.title === "海岸 → 駅" ? { extraMin: 45 } : null) });
  assert.equal(late.ok, false);
  assert.equal(late.overMin, 15);
  // 30分の猶予の内側なので、「回りきれた」とは数える
  assert.equal(isComplete(late, 30), true);
  assert.equal(isComplete(late, 10), false);
});

test("perturb の outage は見送り、skip は時間0で飛ばす", () => {
  const r = simulateOnce(trip(), request(), { perturb: ({ item }) => (item.title === coast.name ? { outage: "急な雨" } : null) });
  assert.equal(r.problems[0].kind, "outage");
  const s = simulateOnce(trip(), request(), { perturb: ({ item }) => (item.title === park.name ? { skip: true } : null) });
  assert.equal(s.ok, true);
  assert.equal(s.days[0].rows.find((x) => x.title === park.name).status, "skipped");
});

test("同じ種なら同じ結果。余裕のある旅程ほど完遂確率が高い", () => {
  const a = chaosTest(trip(60), request(60), { runs: 400, seed: 7 });
  const b = chaosTest(trip(60), request(60), { runs: 400, seed: 7 });
  assert.deepEqual(a, b);
  const tight = chaosTest(trip(), request(-5), { runs: 400, seed: 7, graceMin: 0 });
  assert.ok(a.completion > tight.completion, `${a.completion} > ${tight.completion}`);
  assert.equal(tight.baseOk, false);
  assert.ok(a.ci95[0] <= a.completion && a.completion <= a.ci95[1]);
});

test("障害を0にすると完遂確率は100%、雨だけにすると屋外が単一障害点に出る", () => {
  const none = chaosTest(trip(), request(), { runs: 200, pDelay: 0, pOverstay: 0, pRain: 0 });
  assert.equal(none.completion, 1);
  const rain = chaosTest(trip(), request(), { runs: 400, pDelay: 0, pOverstay: 0, pRain: 1 });
  assert.ok(rain.completion < 1);
  assert.ok(rain.causes.rain > 0);
  assert.equal(rain.causes.delay, 0);
  assert.ok(rain.spof.length >= 1);
  assert.ok([park.name, coast.name].includes(rain.spof[0].title), JSON.stringify(rain.spof));
  assert.ok(!rain.trouble.some((x) => x.title === museum.name), "屋内の美術館は雨で見送らない");
});

test("回数・遅れの上限の外はまちがい", () => {
  assert.throws(() => chaosTest(trip(), request(), { runs: 1 }), { code: "invalid_input" });
  assert.throws(() => chaosTest(trip(), request(), { delayMax: 999 }), { code: "invalid_input" });
  assert.equal(CHAOS_DEFAULTS.runs, 1000);
});

test("Wilson の区間", () => {
  const [lo, hi] = wilson(81, 100);
  assert.ok(lo > 0.71 && lo < 0.74 && hi > 0.87 && hi < 0.89, `${lo} ${hi}`);
  assert.deepEqual(wilson(0, 0), [0, 0]);
});

test("組み直し: 余裕で吸える遅れはそのまま、吸えない遅れは後ろの立ち寄りを飛ばす", () => {
  const ok = recoverBranch(trip(), request(), { day: 0, index: 1 }, BRANCHES[0]);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.dropped, []);
  assert.match(ok.action, /予定どおり/);
  const big = recoverBranch(trip(), request(5), { day: 0, index: 1 }, { key: "x", extraMin: 30 });
  assert.equal(big.ok, true);
  assert.ok(big.dropped.length >= 1);
  assert.match(big.action, /飛ばします/);
  // 組み直した時刻表は、本当に帰りに間に合う
  const last = big.timeline[0].items.at(-1);
  assert.ok(new Date(last.end) <= request(5).arriveBy);
});

test("組み直し: 雨なら以後の屋外を近くの屋内に入れ替え、無ければ飛ばす", () => {
  const r = recoverBranch(trip(), request(), { day: 0, index: 3 }, BRANCHES[2], { candidates: [indoorNear] });
  assert.equal(r.swaps[coast.name], indoorNear.name);
  assert.match(r.action, /代わりに「雨でも行ける資料館」/);
  const none = recoverBranch(trip(), request(), { day: 0, index: 3 }, BRANCHES[2], { candidates: [] });
  assert.ok(none.dropped.includes(coast.name));
  // 美術館のあとの雨では、公園と海岸の両方が対象
  const early = recoverBranch(trip(), request(), { day: 0, index: 1 }, BRANCHES[2], { candidates: [] });
  assert.deepEqual(early.dropped.sort(), [coast.name, park.name].sort());
});

test("カプセル: 立ち寄りごとの節に 15分・30分・雨の枝があり、小さい", () => {
  const cap = compileFallback(trip(), request(), { candidates: [indoorNear] });
  assert.equal(cap.kind, "tabisaki-fallback-capsule");
  assert.equal(cap.nodes.length, 4); // 最初の出発前 + 立ち寄り3つ
  for (const n of cap.nodes) assert.deepEqual(Object.keys(n.events).sort(), ["delay15", "delay30", "rain"]);
  // 最後の立ち寄りのあとの雨は、もう屋外の予定が無いので予定どおり
  assert.match(cap.nodes[3].events.rain.action, /予定どおり/);
  assert.ok(JSON.stringify(cap).length < 60 * 1024);
});

test("カプセルの HTML は外へ出ず、埋め込みの </script> で壊れず、開くと時刻表を描く", () => {
  const cap = compileFallback(trip(), request(), { candidates: [indoorNear] });
  cap.title = "</script><b>x";
  const html = capsuleHtml(cap);
  assert.match(html, /default-src 'none'/);
  assert.ok(!/https?:\/\//.test(html), "外部への URL を含まない");
  assert.equal(html.match(/<\/script>/g).length, 1);
  assert.ok(!html.includes("<b>x"));
  // 小さなにせの DOM で、埋め込みの script を実際に動かします。
  const els = {};
  const el = (id) => {
    const e = { id, children: [], attrs: {}, textContent: "", value: "0", className: "", style: {},
      append(...c) { this.children.push(...c); }, setAttribute(k, v) { this.attrs[k] = String(v); },
      set innerHTML(v) { this.children = []; }, onchange: null, onclick: null };
    return e;
  };
  const document = { getElementById: (id) => (els[id] ??= el(id)), createElement: (tag) => el(tag), createTextNode: (s) => ({ textContent: s }) };
  const script = html.split("<script>")[1].split("</script>")[0];
  vm.runInNewContext(script, { document, Date, JSON });
  assert.equal(els.node.children.length, cap.nodes.length);
  const texts = (e) => [e.textContent ?? "", ...(e.children ?? []).flatMap(texts)].join(" ");
  assert.match(texts(els.out), /試験の美術館/);
  // 「急な雨」を押すと、組み直しの文が出る
  const rainBtn = els.ev.children.find((b) => b.textContent === "急に雨が降ってきた");
  rainBtn.onclick();
  assert.match(texts(els.out), /代わりに|飛ばします|大丈夫/);
});

test("文の形", () => {
  const r = chaosTest(trip(), request(), { runs: 100 });
  assert.match(chaosText("王道", r), /^王道: 完遂確率 \d+%（100回/);
});

test("--delay の書きかた", () => {
  assert.equal(parseMinutes("20m", "delay"), 20);
  assert.equal(parseMinutes("15分", "delay"), 15);
  assert.throws(() => parseMinutes("x", "delay"));
});

test("本物の収録: 鎌倉の3案で動き、tabisaki chaos がカプセルを書く", async () => {
  const { runChaos } = await import("../packages/cli/bin/chaos.mjs");
  const { mkdtempSync, readFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const path = await import("node:path");
  const dir = mkdtempSync(path.join(tmpdir(), "tabisaki-chaos-"));
  const out = []; const err = [];
  const realFetch = globalThis.fetch;
  const code = await runChaos(["鎌倉でお寺と海を歩いて回りたい", "--date=2026-12-12", "--runs=200", "--output=json",
    `--capsule=${path.join(dir, "c.html")}`, `--capsule-json=${path.join(dir, "c.json")}`], {
    stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) },
    core: async () => (await import("../packages/core/index.mjs")).createCore({ plugins: [], userData: false }),
  });
  globalThis.fetch = realFetch;
  assert.ok(code === 0 || code === 1, err.join(""));
  const j = JSON.parse(out.join(""));
  assert.deepEqual(j.variants.map((v) => v.variant), ["relaxed", "classic", "explore"]);
  for (const v of j.variants) assert.ok(v.chaos.completion >= 0 && v.chaos.completion <= 1);
  const cap = JSON.parse(readFileSync(path.join(dir, "c.json"), "utf8"));
  assert.ok(cap.nodes.length >= 2);
  assert.match(readFileSync(path.join(dir, "c.html"), "utf8"), /圏外カプセル/);
});

test("POST /v1/plan?chaos_test=1&compile_fallback=true", async () => {
  const realFetch = globalThis.fetch;
  const { createServer } = await import("../packages/server/server.mjs");
  const server = await createServer({ log: () => {} });
  globalThis.fetch = realFetch;
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const res = await fetch(`${base}/v1/plan?chaos_test=1&compile_fallback=true`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ wish: "鎌倉でお寺と海", date: "2026-12-12" }),
    });
    assert.equal(res.status, 200);
    const j = await res.json();
    assert.equal(j.chaos.runs, 1000);
    assert.equal(j.capsule.kind, "tabisaki-fallback-capsule");
    const plain = await (await fetch(`${base}/v1/plan`, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ wish: "鎌倉でお寺と海", date: "2026-12-12" }) })).json();
    assert.equal(plain.chaos, undefined);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
