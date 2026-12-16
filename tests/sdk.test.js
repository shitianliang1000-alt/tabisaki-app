// 旅さき SDK（packages/sdk、#377）。偽物の fetch と、本物の API サーバーの両方で確かめます。
import assert from "node:assert/strict";
import test from "node:test";
import { createClient, TabisakiError } from "../packages/sdk/index.mjs";

// 旅程の本体は、組むあいだ外への通信を止めます（fetch を差し替える）。本物の fetch を先に控えます。
const realFetch = globalThis.fetch;

function fake(replies) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init });
    const r = replies[Math.min(calls.length - 1, replies.length - 1)];
    if (r instanceof Error) throw r;
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: r.headers ?? {} });
  };
  return { calls, fetchImpl };
}

test("鍵を Bearer で送り、問い合わせの項目を付ける", async () => {
  const f = fake([{ body: { ok: true, plan: {} } }]);
  const t = createClient({ baseUrl: "http://127.0.0.1:8787/", token: "k".repeat(32), fetch: f.fetchImpl });
  await t.plan({ wish: "温泉", from: "東京駅" }, { chaosTest: true, opt: "light" });
  assert.equal(f.calls[0].url, "http://127.0.0.1:8787/v1/plan?chaos_test=1&opt=light");
  assert.equal(f.calls[0].init.headers.Authorization, `Bearer ${"k".repeat(32)}`);
  assert.deepEqual(JSON.parse(f.calls[0].init.body), { wish: "温泉", from: "東京駅" });
});

test("429・503 はやり直し、Retry-After を守る。400 はやり直さない", async () => {
  const f = fake([{ status: 429, body: { ok: false, error: { code: "rate_limited", message: "多すぎ" } }, headers: { "Retry-After": "0" } },
                  { status: 503, body: { ok: false, error: { code: "busy" } } },
                  { body: { ok: true, api: 1 } }]);
  const t = createClient({ baseUrl: "http://x.test", fetch: f.fetchImpl, backoffMs: 1 });
  assert.equal((await t.health()).api, 1);
  assert.equal(f.calls.length, 3);

  const g = fake([{ status: 400, body: { ok: false, error: { code: "unknown_place", message: "無い駅", request_id: "r1" } } }]);
  const u = createClient({ baseUrl: "http://x.test", fetch: g.fetchImpl, backoffMs: 1 });
  await assert.rejects(u.gap({ at: "どこか", min: 30 }), (e) => e instanceof TabisakiError
    && e.status === 400 && e.code === "unknown_place" && e.requestId === "r1" && !e.retryable);
  assert.equal(g.calls.length, 1);
});

test("通信の失敗は network として、回数を使い切ったら投げる", async () => {
  const f = fake([new TypeError("fetch failed")]);
  const t = createClient({ baseUrl: "http://x.test", fetch: f.fetchImpl, retries: 1, backoffMs: 1 });
  await assert.rejects(t.health(), (e) => e.code === "network" && e.retryable);
  assert.equal(f.calls.length, 2);
  assert.throws(() => createClient({ baseUrl: "x.test" }), /http/);
});

test("本物の API サーバーで旅程が組める", async () => {
  const { createServer } = await import("../packages/server/server.mjs");
  const server = await createServer({ log: () => {} });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const c = createClient({ baseUrl: `http://127.0.0.1:${server.address().port}`, fetch: realFetch });
    assert.equal((await c.health()).ok, true);
    const r = await c.plan({ wish: "京都で歴史を感じたい", from: "新大阪駅", date: "2026-11-03" });
    assert.equal(r.ok, true);
    assert.ok(r.plan);
    await assert.rejects(c.plan({ wish: "温泉", from: "存在しない駅" }), (e) => e.status === 400);
  } finally { server.close(); }
});
