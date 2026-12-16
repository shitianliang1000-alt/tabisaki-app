// 旅さき SDK（#377）。API サーバー（packages/server、docs/api.md）とデータ配信 API
// （Worker の /v1/data/…、docs/data-api.md）を、fetch だけで呼びます。
// Node.js 20 以上・ブラウザ・Cloudflare Workers・Deno で同じに動きます（依存なし）。
//
//   import { createClient } from "tabisaki-sdk";
//   const t = createClient({ baseUrl: "http://127.0.0.1:8787", token: process.env.TABISAKI_API_TOKEN });
//   const { plan } = await t.plan({ wish: "京都で歴史を感じたい", from: "新大阪駅", date: "2026-12-20" });
//
// 鍵（token）はサーバーの中か、手元の道具からだけ使ってください。ブラウザに置くと誰でも読めます。

export const SDK_VERSION = "0.1.0";
export const API_VERSION = 1;

/** API が返した失敗。code は docs/api.md の「エラーの形」の言葉（通信の失敗は network・timeout）。 */
export class TabisakiError extends Error {
  constructor(message, { status = 0, code = "unknown", requestId = null, retryAfter = null } = {}) {
    super(message);
    this.name = "TabisakiError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.retryAfter = retryAfter;
  }
  /** 時間をおけば通る見込みがあるか（429・503・504・通信の失敗）。 */
  get retryable() {
    return this.status === 429 || this.status === 503 || this.status === 504 || this.code === "network" || this.code === "timeout";
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @param {object} o
 * @param {string} o.baseUrl     例: http://127.0.0.1:8787（API サーバー）や https://<中継>（データ配信）
 * @param {string} [o.token]     TABISAKI_API_TOKEN（127.0.0.1 で鍵なしなら要らない）
 * @param {number} [o.timeoutMs] 1回の待ち時間（既定 30 秒。旅程を組むのに数秒かかります）
 * @param {number} [o.retries]   やり直す回数（既定 2。やり直すのは retryable な失敗だけ）
 * @param {typeof fetch} [o.fetch]
 */
export function createClient({ baseUrl, token, timeoutMs = 30000, retries = 2, fetch: fetchImpl = globalThis.fetch,
  backoffMs = 500 } = {}) {
  if (!/^https?:\/\//.test(String(baseUrl ?? ""))) throw new TypeError("baseUrl は http(s):// で始まる URL です");
  if (typeof fetchImpl !== "function") throw new TypeError("fetch がありません（Node.js 20 以上を使うか、fetch を渡してください）");
  let base = String(baseUrl);
  while (base.endsWith("/")) base = base.slice(0, -1);

  async function call(method, path, { query, body } = {}) {
    const url = new URL(base + path);
    for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== null && v !== false) url.searchParams.set(k, String(v));
    const headers = { Accept: "application/json", "X-Tabisaki-SDK": SDK_VERSION };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    let last;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const res = await fetchImpl(url, {
          method, headers, body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });
        const text = await res.text();
        let data = null;
        try { data = text ? JSON.parse(text) : null; } catch { /* JSON でない返事 */ }
        if (res.ok && data?.ok !== false) return data;
        const retryAfter = Number(res.headers.get("Retry-After")) || null;
        last = new TabisakiError(data?.error?.message ?? `HTTP ${res.status}`, {
          status: res.status, code: data?.error?.code ?? `http_${res.status}`,
          requestId: data?.error?.request_id ?? res.headers.get("X-Request-Id"), retryAfter,
        });
      } catch (e) {
        if (e instanceof TabisakiError) throw e;
        const timeout = e?.name === "TimeoutError" || e?.name === "AbortError";
        last = new TabisakiError(timeout ? `${timeoutMs} ms で返事がありませんでした` : `通信できませんでした: ${e?.message ?? e}`,
          { code: timeout ? "timeout" : "network" });
      }
      if (!last.retryable || attempt === retries) break;
      await sleep(last.retryAfter ? last.retryAfter * 1000 : backoffMs * 2 ** attempt);
    }
    throw last;
  }

  return {
    /** 旅程を組む（POST /v1/plan）。chaosTest・compileFallback・opt は docs/api.md の道と版。 */
    plan(request, { chaosTest = false, compileFallback = false, opt } = {}) {
      return call("POST", "/v1/plan", { body: request,
        query: { chaos_test: chaosTest ? 1 : undefined, compile_fallback: compileFallback ? "true" : undefined, opt } });
    },
    /** 同行者のこだわりを合流させる（GET /v1/merge）。 */
    merge({ merge, with: other, area }) { return call("GET", "/v1/merge", { query: { merge, with: other, area } }); },
    /** 空き時間で寄れる場所（GET /v1/gap）。 */
    gap({ at, min, time }) { return call("GET", "/v1/gap", { query: { at, min, time } }); },
    /** 動いているか（GET /v1/health）。 */
    health() { return call("GET", "/v1/health"); },
    /** データ配信 API（GET /v1/data/<path>）。例: data("stations/東京駅") */
    data(path, query) { return call("GET", `/v1/data/${String(path).replace(/^\/+/, "")}`, { query }); },
  };
}
