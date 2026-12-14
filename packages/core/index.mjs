// 旅さきの「旅程を組む部分」を、Node.js から使うための入口（packages/core）。
//
// 旅程を組む本体は packages/core/src/ にあります。画面（js/）からは切り離して
// あり、ブラウザでも Node.js でもそのまま動きます（Web 版の js/app.js も、
// ここを直に読みます）。この index.mjs は、Node.js から呼ぶための薄い層で、
// 次のことだけを受け持ちます。
//
//   ・知識ベース（kb/）をファイルから読む（ブラウザでは fetch で取るところ）
//   ・外への通信を切る（AI・経路・天気は使わず、距離からの目安で組みます）
//   ・入力を確かめ、決まった形のエラー（CoreError）で返す
//
// 中の部品を1つだけ使いたいときは、"tabisaki-core/src/feasibility.js" の
// ように直に読めます（package.json の exports）。何が中にあるかは README.md に。
//
//     import { createCore } from "./packages/core/index.mjs";
//     const core = await createCore();
//     const result = await core.plan({ wish: "温泉と海をゆっくり", from: "東京駅", days: 2 });

import { readFile } from "node:fs/promises";
import { applyConstraints, applyTemplate, findTemplate } from "./plugins.mjs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// 本体（src/）は「端末の時計＝日本時間」の前提で、getHours() で時刻を割り付けます。
// サーバーや CI（多くは UTC）で走らせても同じ旅程になるよう、日本時間にそろえます。
process.env.TZ = "Asia/Tokyo";

// 差し替える前の fetch（手元の LLM へ話すときに使います）。
const nativeFetch = globalThis.fetch;
/** 差し替える前の fetch。スクレイピング（自己責任の設定のときだけ）は、これで端末から直接読みます。 */
export const realFetch = nativeFetch;

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const js = (f) => import(pathToFileURL(path.join(ROOT, "packages", "core", "src", f)).href);

/** 決まった形のエラー。code で見分けます。 */
export class CoreError extends Error {
  /**
   * @param {"invalid_input"|"unknown_place"|"plan_failed"} code
   * @param {string} message 利用者に見せる日本語
   */
  constructor(code, message) {
    super(message);
    this.name = "CoreError";
    this.code = code;
  }
}

/**
 * 外へは出ず、リポジトリの中のファイルだけを返す fetch。
 * kb/・data/ のような相対の場所は、リポジトリの根から引きます。
 */
export function offlineFetch(root = ROOT, { allow = null, realFetch = nativeFetch } = {}) {
  return async (url, init) => {
    const u = String(url?.url ?? url);
    // 手元の LLM（--local）と、使い分け（--hybrid）のクラウドの入口だけは、利用者が指した行き先へ通します。
    const allowed = (Array.isArray(allow) ? allow : [allow]).filter(Boolean);
    if (allowed.some((a) => u === a || u.startsWith(`${a}/`))) return realFetch(url, init);
    let file;
    if (u.startsWith("file:")) file = fileURLToPath(u);
    else if (/^https?:\/\//.test(u)) {
      // 公開サイトの kb/ を指していても、手元の kb/ を読みます。
      const m = /\/(kb\/.+)$/.exec(new URL(u).pathname);
      if (!m) throw new Error(`通信を切っています: ${u}`);
      file = path.join(root, m[1]);
    } else {
      // ? と # から後ろを落とします（正規表現の .*$ は、長い入力で遅くなるので使いません）。
      const cut = u.search(/[?#]/);
      file = path.join(root, (cut < 0 ? u : u.slice(0, cut)).replace(/^\.?\//, ""));
    }
    const rel = path.relative(root, file);
    if (rel.startsWith("..") || path.isAbsolute(rel)) throw new Error(`リポジトリの外は読みません: ${u}`);
    let body;
    try {
      body = await readFile(file, "utf8");
    } catch {
      return { ok: false, status: 404, json: async () => null, text: async () => "" };
    }
    return { ok: true, status: 200, json: async () => JSON.parse(body), text: async () => body };
  };
}

/** 末尾の / を落とします（正規表現の /\/+$/ は、/ が長く続く入力で遅くなるので使いません）。 */
function trimSlashes(s) {
  let end = s.length;
  while (end > 0 && s[end - 1] === "/") end--;
  return s.slice(0, end);
}

/** 使い分けのとき、外へ通してよい行き先（手元の LLM とクラウドの入口）。 */
function cloudAllow(hybrid) {
  const list = [hybrid.local?.baseUrl ?? "http://localhost:11434"];
  if (hybrid.cloud?.proxyUrl) list.push(trimSlashes(String(hybrid.cloud.proxyUrl)));
  if (hybrid.cloud?.geminiKey) list.push("https://generativelanguage.googleapis.com");
  return list;
}

/** "2026-11-01" と "08:00" から、日本時間の Date を作ります。 */
export function jstDate(day, hm = "09:00") {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day))) throw new CoreError("invalid_input", `日付は YYYY-MM-DD で書いてください: ${day}`);
  if (!/^\d{1,2}:\d{2}$/.test(String(hm))) throw new CoreError("invalid_input", `時刻は HH:MM で書いてください: ${hm}`);
  const [h, m] = hm.split(":").map(Number);
  if (h > 23 || m > 59) throw new CoreError("invalid_input", `時刻がおかしいです: ${hm}`);
  const d = new Date(`${day}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00+09:00`);
  if (Number.isNaN(d.getTime())) throw new CoreError("invalid_input", `日付がおかしいです: ${day}`);
  return d;
}

/** 日本時間の今日の次の日（"YYYY-MM-DD"）。 */
export function tomorrowJst(now = new Date()) {
  const t = new Date(now.getTime() + 9 * 3600000 + 86400000);
  return t.toISOString().slice(0, 10);
}

const TRANSPORTS = ["any", "transit", "car", "walk", "local"];

/**
 * 入力を確かめて、旅程を組むときの条件にします。
 * @typedef {object} PlanRequest
 * @property {string} wish  希望の文（「温泉と海をゆっくり」）
 * @property {string} [from="東京駅"] 出発地（収録の駅・空港の名前）
 * @property {number} [days=1] 日数（1〜14）
 * @property {string} [date] 出発日 YYYY-MM-DD（無ければ明日）
 * @property {string} [start="08:00"] 出発時刻
 * @property {string} [back="20:00"] 最終日に帰り着く時刻
 * @property {string} [transport="any"] any / transit / car / walk / local
 * @property {{spotIds?: string[], avoidSpotIds?: string[]}} [must] 必ず立ち寄る・使わないスポットID
 */
export async function normalizeRequest(req = {}) {
  const { findPlace } = await js("places.js");
  const wish = String(req.wish ?? "").trim();
  if (!wish) throw new CoreError("invalid_input", "希望の文を書いてください（例: 温泉と海をゆっくり楽しみたい）");
  if (wish.length > 500) throw new CoreError("invalid_input", "希望の文は500字までにしてください");
  const days = req.days === undefined ? 1 : Number(req.days);
  if (!Number.isInteger(days) || days < 1 || days > 14) throw new CoreError("invalid_input", "日数は1〜14の整数にしてください");
  const fromName = String(req.from ?? "東京駅").trim();
  const origin = findPlace(fromName);
  if (!origin) throw new CoreError("unknown_place", `出発地「${fromName}」が収録にありません（駅の名前で書いてください。例: 東京駅・新大阪駅）`);
  const transport = req.transport ?? "any";
  if (!TRANSPORTS.includes(transport)) throw new CoreError("invalid_input", `移動の手段は ${TRANSPORTS.join(" / ")} のどれかにしてください`);
  const date = req.date ?? tomorrowJst();
  const departAt = jstDate(date, req.start ?? "08:00");
  const last = new Date(jstDate(date, "00:00").getTime() + (days - 1) * 86400000);
  const lastDay = new Date(last.getTime() + 9 * 3600000).toISOString().slice(0, 10);
  const arriveBy = jstDate(lastDay, req.back ?? "20:00");
  if (arriveBy - departAt < 150 * 60000) throw new CoreError("invalid_input", "出発から帰りまで、2時間半以上空けてください");
  return { wish, origin, days, departAt, arriveBy, transport };
}

/**
 * 旅程を組む道具を用意します（知識ベースを読み込むので、1回だけ呼んで使い回します）。
 *
 * providers で、外のデータの取り口を選べます（docs/data-providers.md）。
 * 既定は経路・天気とも "off"（通信せず、距離からの目安で組みます）。
 * "mock" を選ぶと、キー無しで決まった答えを返す取り口になります。
 *
 * userKb を渡すと、公式の kb/ にユーザーKBの差分を重ねてから組みます（docs/user-kb.md）。
 * 名前（~/.tabisaki/kbs/<名前>/）か、読み込み済みの overlay を渡します。kb/ は書き換えません。
 *
 * plugins には、控えた（trust した）プラグインだけを渡します（docs/plugins.md）。
 *
 * local を渡すと、手元の LLM（Ollama など。OpenAI 互換の /v1/chat/completions）に
 * 希望文の読み取りと行き先の選定をさせます（Issue #352）。渡さなければ AI は使わず、
 * 収録データと語句から組みます。どちらでも、時刻と移動の判定はプログラムが行います。
 *
 * 利用者がスポットに足した情報（~/.tabisaki/spots.json。docs/spot-data.md）があれば重ねます。
 * 重ねたくないときは userData: false（または環境変数 TABISAKI_NO_USER_DATA=1）。
 *
 * hybrid を渡すと、手元の LLM とクラウドのモデルを頼みごとに使い分けます（Issue #439。
 * docs/model-router.md）。手元で答え、確信度が threshold 未満ならクラウドに聞き直します。
 * クラウドの入口は hybrid.cloud（{geminiKey} か {proxyUrl}）です。使い分けの記録は
 * hybrid.onRecord に1件ずつ渡し、結果の ai.routes にも入れます。
 *
 * @param {{root?: string, providers?: {routing?: string, weather?: string,
 *          geocoding?: string, spots?: string}, userKb?: string|object, home?: string,
 *          plugins?: object[], local?: {model?: string, baseUrl?: string}|null,
 *          hybrid?: {local?: {model?: string, baseUrl?: string}, threshold?: number,
 *                    cloud?: {proxyUrl?: string, geminiKey?: string},
 *                    onRecord?: (entry: object) => void}|null,
 *          userData?: boolean|string}} [opts]
 */
export async function createCore({ root = ROOT, providers = {}, plugins = [], userKb = null, home = null,
  local = null, hybrid = null, userData = !process.env.TABISAKI_NO_USER_DATA } = {}) {
  // 本体（src/）は fetch で kb/ を取りに行きます。この process では外へ出しません
  // （手元の LLM と、使い分けのクラウドの入口だけは通します）。
  globalThis.fetch = offlineFetch(root, { allow: hybrid ? cloudAllow(hybrid) : (local?.baseUrl ?? null) });
  const { useProviders } = await js("providers.js");
  useProviders({ routing: "off", weather: "off", ...providers });
  const { loadKnowledgeBase } = await js("kb.js");
  const { planTrip } = await js("pipeline.js");
  const { makeTrip } = await js("trip.js");
  const ai = await js("ai.js");
  ai.useLocalModel(local ? { model: local.model, baseUrl: local.baseUrl } : null);
  if (hybrid) ai.useHybrid(hybrid);
  // 手元のモデルへ JSON を頼むときの形のしばりかた（docs/guided-decoding.md）。
  // 既定は json_schema。古い vLLM は guided_json、しばりを切って比べるなら off。
  ai.setLocalGuided(local?.guided ?? hybrid?.local?.guided ?? (globalThis.process?.env?.TABISAKI_GUIDED || "json_schema"));
  let kb = await loadKnowledgeBase();
  let overlayReport = null;
  if (userKb) {
    const { openStore, applyOverlay } = await import("./userkb.mjs");
    const { sameThing } = await js("dedupe.js");
    const doc = typeof userKb === "string" ? await openStore(home ? { home } : {}).load(userKb) : userKb;
    ({ kb, report: overlayReport } = applyOverlay(kb, doc, { sameThing }));
  }
  let userSpots = 0;
  if (userData) {
    const { loadStore, storePath } = await import("./userdata.mjs");
    const { applyStoreToKb } = await import("./spotinfo.mjs");
    const store = await loadStore(typeof userData === "string" ? userData : storePath());
    userSpots = applyStoreToKb(kb, store);
  }
  // プラグインの除外は、重ね終わった kb に一度だけ当てます。
  if (plugins.length) kb = applyConstraints(kb, plugins);

  return {
    kb,
    /** ユーザーKBを重ねたときの報告（足した・直した・消した数、見失った差分、公式との食い違い）。 */
    overlayReport,
    /** 足した情報（spots.json）を重ねたスポットの数。 */
    userSpots,
    /**
     * 旅程を組みます。
     * @param {PlanRequest} request
     * @param {{onProgress?: (step: number, note?: string, extra?: object) => void}} [opts]
     *   onProgress は組み立ての段（0〜5。js/ui.js の STEPS）が進むたびに呼ばれます
     *   （開発者向けの見える化。docs/dev-trace.md）。
     * @returns {Promise<{request: object, itinerary: object}>}
     */
    async plan(request, { onProgress } = {}) {
      const found = plugins.length ? findTemplate(request?.wish, plugins) : null;
      const r = await normalizeRequest(applyTemplate(request, found));
      const trip = makeTrip({
        origin: r.origin, departAt: r.departAt, arriveBy: r.arriveBy,
        note: r.wish, interests: [], transport: r.transport,
        must: request.must ? { spotIds: [...(request.must.spotIds ?? [])], avoidSpotIds: [...(request.must.avoidSpotIds ?? [])] } : undefined,
      });
      // 案（ゆったり・王道・探索。js/variants.js）を選んだときは、ペースと穴場の混ぜかただけを変えます。
      if (request.variant !== undefined) {
        const { VARIANTS } = await import(pathToFileURL(path.join(ROOT, "js", "variants.js")).href);
        const v = VARIANTS[request.variant];
        if (!v) throw new CoreError("invalid_input", `案は ${Object.keys(VARIANTS).join(" / ")} のどれかです`);
        Object.assign(trip, { pace: v.pace, paceChosen: true, hiddenBias: v.hiddenBias });
      }
      let itinerary;
      const routesBefore = hybrid ? (ai.lastRoute()?.seq ?? 0) : 0;
      try {
        itinerary = await planTrip({ trip, kb, ...(typeof onProgress === "function" ? { onProgress: safeProgress(onProgress) } : {}) });
      } catch (e) {
        throw new CoreError("plan_failed", e?.message ?? String(e));
      }
      const out = { request: r, itinerary };
      if (found) out.template = { plugin: found.plugin, name: found.template.name };
      if (hybrid) {
        const { error } = ai.aiStatus();
        const routes = ai.routeEntries().filter((e) => e.seq > routesBefore);
        out.ai = { provider: "hybrid", model: ai.resolvedModel() ?? hybrid.local?.model ?? null,
                   used: !error, error: error ?? null, threshold: ai.routerThreshold(), routes };
        return out;
      }
      if (!local) return out;
      // 手元の LLM が実際に使われたか。途中で答えられなかったときは、
      // 本体が収録データだけで組み直しています。そのことを隠しません。
      const { error } = ai.aiStatus();
      out.ai = { provider: "local", model: ai.resolvedModel() ?? local.model, used: !error, error: error ?? null };
      return out;
    },
    /**
     * 道具の登録所（Issue #437。docs/research-agent.md）。
     * search を渡すと web_search が使えるようになります（async (q) → [{title,url,snippet}]）。
     */
    async tools({ search = null } = {}) {
      const { createDefaultTools } = await js("tools.js");
      return createDefaultTools({ kb, search });
    },
    /**
     * 収録に無い要望を調べてから組みます（Research Agent。Issue #436）。
     *
     * 調べて見つけたスポットを「必ず立ち寄る」にして、いつもの流れで旅程にします。
     * 収録で足りるときは調べずに組み、対応できないときは旅程を作らず、
     * 理由と代わりの案（research.alternatives）を返します。
     *
     * @param {PlanRequest} request
     * @param {{search?: Function, llm?: Function, maxSearches?: number, solvers?: object,
     *          onStep?: (step: object) => void, onProgress?: Function}} [opts]
     *   onStep は Agent の記録（考え・道具・結果）が1件増えるたび、onProgress は
     *   旅程の組み立ての段が進むたびに呼ばれます（docs/dev-trace.md）。
     * @returns {Promise<{research: object, request?: object, itinerary?: object, special?: object}>}
     */
    async research(request, { search = null, llm = null, maxSearches, solvers = null, onStep, onProgress } = {}) {
      const r0 = await normalizeRequest(request);
      const { createDefaultTools } = await js("tools.js");
      const { runResearch, modelLlm } = await js("research.js");
      const tools = createDefaultTools({ kb, search });
      // 手元の LLM があれば、調べる語づくりと場所の拾い出しを手伝わせます。
      const helper = llm ?? (local ? modelLlm((p, o) => ai.callModelJson(p, o)) : null);
      const research = await runResearch({ wish: r0.wish, tools, origin: r0.origin, llm: helper, maxSearches,
        days: request.days ?? null, onStep });
      if (research.status === "out_of_scope") return { research };
      if (research.status === "quest") {
        // 一覧を回る旅（#443）は、最初の1回分を旅程にします。道を通しで行く旅は、
        // 日ごとの区切り（research.quest.stages）が答えで、旅程は組みません
        // （自転車で数百km の旅を、1つの旅程の時刻表には落とせないため）。
        const first = research.quest.plan;
        if (!first?.spotIds?.length) return { research };
        const planned = await this.plan({ ...request, days: request.days ?? first.days.length,
          wish: `${first.order.map((s) => s.name).join("・")}をめぐる`,
          must: { spotIds: [...new Set([...(request.must?.spotIds ?? []), ...first.spotIds])], avoidSpotIds: request.must?.avoidSpotIds ?? [] } }, { onProgress });
        // 旅程に入りきらなかった一覧の場所は、隠さずに書きます（次の回に回します）。
        const visited = new Set((planned.itinerary?.days ?? []).flatMap((d) => d.items ?? [])
          .filter((i) => i.kind === "spot").map((i) => i.spotId ?? i.id));
        const titles = new Set((planned.itinerary?.days ?? []).flatMap((d) => d.items ?? []).map((i) => i.title));
        first.dropped = first.order.filter((s) => !visited.has(s.id) && !titles.has(s.name)).map((s) => s.name);
        if (first.dropped.length) research.message += `日程に入りきらなかった${first.dropped.join("・")}は、次の回に回してください。`;
        return { research, ...planned, request: { ...planned.request, wish: r0.wish } };
      }
      // 特殊な旅の形（青春18きっぷ・世界遺産全制覇…）は、その形の処理へ回します（#442）。
      if (research.status === "special") return { research, ...(await this.special(request, { solvers })) };
      if (research.status === "kb") return { research, ...(await this.plan(request, { onProgress })) };
      const ids = research.order.map((s) => s.id);
      // 見つけた場所の名前を希望文にすると、本体が行き先をその土地に絞ります。
      // （県の名前は足しません。県全体に広がり、県庁所在地が選ばれてしまうため）
      const wish = `${research.order.map((s) => s.name).join("・")}をめぐる`;
      const planned = await this.plan({ ...request, wish,
        must: { spotIds: [...new Set([...(request.must?.spotIds ?? []), ...ids])], avoidSpotIds: request.must?.avoidSpotIds ?? [] } },
        { onProgress });
      return { research, ...planned, request: { ...planned.request, wish: r0.wish } };
    },
    /**
     * 特殊な旅の形（Issue #442。docs/special-journeys.md）。
     *
     * 日本一周・青春18きっぷ・寝台列車・船旅・廃線跡・秘境駅・日本の端・
     * 世界遺産全制覇・県庁所在地踏破・最長片道切符を読み取り、形ごとの処理で
     * 条件を整えてから、いつもの流れで旅程にします。形が読み取れなければ
     * special は null で、旅程は組みません（core.plan を使ってください）。
     *
     * 最長片道切符の経路は、専用ソルバー（Issue #431。longest-ticket.mjs）が出します。
     * solvers.longestTicket(kind, {from, origin}) → {route, km} を渡せば、そちらを使います。
     * ソルバーを読み込めないとき・失敗したときは、全国を回る旅として組みます。
     *
     * @param {PlanRequest} request
     * @param {{solvers?: {longestTicket?: Function}}} [opts]
     * @returns {Promise<{special: object|null, request?: object, itinerary?: object}>}
     */
    async special(request, { solvers = null } = {}) {
      const r0 = await normalizeRequest(request);
      const { handleSpecial } = await js("special.js");
      const date = request.date ?? new Date(r0.departAt.getTime() + 9 * 3600000).toISOString().slice(0, 10);
      const special = await handleSpecial({ text: r0.wish, kb, origin: r0.origin, days: r0.days, date,
        solvers: { longestTicket: defaultLongestTicket, ...(solvers ?? {}) } });
      if (!special) return { special: null };
      const want = special.request;
      if (!want) return { special };
      const next = {
        ...request,
        wish: want.wish ?? r0.wish,
        from: want.from ?? request.from,
        days: want.days ?? r0.days,
        date: want.date ?? date,
        start: want.start ?? request.start,
        transport: want.transport ?? request.transport,
      };
      if (want.must?.length) {
        next.must = { spotIds: [...new Set([...(request.must?.spotIds ?? []), ...want.must])],
          avoidSpotIds: request.must?.avoidSpotIds ?? [] };
      }
      try {
        const planned = await this.plan(next);
        return { special, ...planned, request: { ...planned.request, wish: r0.wish } };
      } catch (e) {
        // 形は読めたが組めなかった（日数が足りないなど）。読めたことと理由は返します。
        special.status = "partial";
        special.notes = [...special.notes, `旅程は組めませんでした（${e?.message ?? e}）。`];
        return { special };
      }
    },
  };
}

// 見る側（開発者向けの表示）の失敗で、旅程づくりを止めません。
// 最長片道切符のソルバー（Issue #431）。使うときに、はじめて読み込みます
// （路線網 300KB と WebAssembly 110KB。ふつうの旅程では要りません）。
let ticketSolver = null;
async function defaultLongestTicket(kind, opts) {
  ticketSolver ??= import("./longest-ticket.mjs").then((m) => m.createLongestTicketSolver());
  try {
    return (await ticketSolver)(kind, opts);
  } catch (e) {
    ticketSolver = null; // 次に呼ばれたら、読み込みからやり直します。
    throw e;
  }
}

function safeProgress(fn) {
  return (...a) => {
    try { fn(...a); } catch { /* 表示の失敗は無視します */ }
  };
}

/**
 * 組んだ旅程を .ics（iCalendar）にします。UID は旅の条件から決まるので、同じ旅は同じ予定になります。
 * @param {{request: object, itinerary: object}} result core.plan() の返り値
 * @param {{seed?: string, now?: Date}} [opts]
 */
export async function toIcs(result, opts = {}) {
  // .ics の書き出しは Web 版の画面の部品なので js/ に残っています。
  const { toIcs: ics } = await import(pathToFileURL(path.join(ROOT, "js", "ical.js")).href);
  const { tripSeed } = await import("./caldav.mjs");
  return ics(result.itinerary, { seed: opts.seed ?? tripSeed(result.request), now: opts.now });
}

export { loadPlugins, scanPlugins, pluginDir, validateManifest, PLUGIN_API } from "./plugins.mjs";
export { toMarkdown, toPlainText, toJson, toCsv } from "./format.mjs";
export { LANGS, SOURCE_LANG, pickLang, createI18n, localizeSpot, sourceHash } from "./i18n.mjs";
export { resolveLang } from "./locales.mjs";
export * as userkb from "./userkb.mjs";
export * as kbmerge from "./kbmerge.mjs";
export * as kbhistory from "./kbhistory.mjs";
export * from "./local.mjs";
// 足りない条件だけを聞く（#440）。CLI・API からも同じ判断を使えます。
export {
  SLOTS, extractSlots, missingQuestions, confirmLines, startDialog, answerDialog,
  replyDialog, finishDialog, composeNote,
} from "./src/slots.js";
// 質問の選択肢を AI が文脈から作る（#441）。
export {
  generateChoices, buildChoicePrompt, sanitizeChoices, readChoiceReply, placeChecker, mentionsPlace,
} from "./src/choices.js";
