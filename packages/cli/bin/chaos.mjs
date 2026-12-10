// tabisaki chaos — 旅程カオス・テスト ＆ 圏外サバイバル・カプセル（docs/chaos-test.md）
//
//     ./tabisaki chaos "鎌倉でお寺と海を歩いて回りたい"
//     ./tabisaki chaos --plan="京都で歴史を感じたい" --from=新大阪駅 --delay=20m --capsule=kyoto.html

import { writeFile } from "node:fs/promises";

export const CHAOS_HELP = `使いかた: tabisaki chaos "<希望の文>" [オプション]
        tabisaki chaos --plan="<希望の文>" [オプション]

  旅程（ゆったり・王道・探索の3案）に、電車の遅れ・滞在の延長・急な雨をわざと入れて
  何度もたどり、最後まで回りきれる確率と、崩れの元になる立ち寄り（単一障害点）を出します。
  --capsule を付けると、「+15分」「+30分」「急な雨」の組み直しを出発前に全部計算して、
  圏外でも開ける1枚の HTML に書き出します。

  --from / --days / --date / --start / --back / --transport   tabisaki plan と同じ
  --variant=<案>      relaxed / classic / explore / all（既定: all）
  --runs=<回>         たどる回数（既定: 1000）
  --seed=<数>         乱数の種（同じ種なら同じ結果。既定: 1）
  --delay=<分>        電車の遅れの最大（例: 20m。既定: 30m）
  --grace=<分>        帰りがこの分数までの遅れなら成立とみなす（既定: 30）
  --capsule=<file.html>  組み直しの分岐ツリーを、通信なしで開ける HTML に書く
  --capsule-json=<file.json>  同じものを JSON で書く
  --output=<形式>     text / json（既定: text）

外へは通信しません。移動の時間は旅程を組んだときの目安です。
`;

const OPTIONS = new Set(["plan", "from", "days", "date", "start", "back", "transport", "variant", "runs", "seed",
  "delay", "grace", "capsule", "capsule-json", "output"]);
const VARIANT_LABEL = { relaxed: "ゆったり", classic: "王道", explore: "探索" };

/** "20m"・"20分"・"20" → 20 */
export function parseMinutes(text, name) {
  const m = /^(\d+(?:\.\d+)?)\s*(m|min|分)?$/.exec(String(text).trim());
  if (!m) throw Object.assign(new Error(`--${name} は 20m のように分で書いてください`), { exitCode: 2 });
  return Number(m[1]);
}

export async function runChaos(argv, { stdout, stderr, core: makeCore }) {
  const opts = {};
  const words = [];
  for (const a of argv) {
    const m = /^--([a-z-]+)(?:=(.*))?$/.exec(a);
    if (!m) { words.push(a); continue; }
    if (m[1] === "help") { stdout.write(CHAOS_HELP); return 0; }
    if (!OPTIONS.has(m[1]) || m[2] === undefined || m[2] === "") {
      stderr.write(`--${m[1]}=<値> の形で、知っているオプションを書いてください（tabisaki chaos --help）\n`);
      return 2;
    }
    opts[m[1]] = m[2];
  }
  const wish = (opts.plan ?? words.join(" ")).trim();
  if (!wish) { stderr.write(`希望の文を書いてください\n${CHAOS_HELP}`); return 2; }
  const output = opts.output ?? "text";
  if (!["text", "json"].includes(output)) { stderr.write("--output は text / json のどちらかです\n"); return 2; }
  const variant = opts.variant ?? "all";
  const variants = variant === "all" ? Object.keys(VARIANT_LABEL) : [variant];
  if (!variants.every((v) => VARIANT_LABEL[v])) { stderr.write("--variant は relaxed / classic / explore / all のどれかです\n"); return 2; }

  const chaos = await import("../../journey/chaos.mjs");
  let o;
  try {
    o = {
      runs: opts.runs === undefined ? undefined : Number(opts.runs),
      seed: opts.seed === undefined ? undefined : Number(opts.seed),
      delayMax: opts.delay === undefined ? undefined : parseMinutes(opts.delay, "delay"),
      graceMin: opts.grace === undefined ? undefined : parseMinutes(opts.grace, "grace"),
    };
  } catch (e) { stderr.write(`${e.message}\n`); return 2; }

  const core = await makeCore();
  const request = {
    wish, from: opts.from, days: opts.days === undefined ? undefined : Number(opts.days),
    date: opts.date, start: opts.start, back: opts.back, transport: opts.transport,
  };
  const results = [];
  try {
    for (const v of variants) {
      const planned = await core.plan({ ...request, variant: v });
      const test = chaos.chaosTest(planned.itinerary, planned.request, o);
      results.push({ variant: v, label: VARIANT_LABEL[v], planned, test });
    }
  } catch (e) {
    stderr.write(`${e.message}\n`);
    return e.exitCode ?? (e.code === "invalid_input" || e.code === "unknown_place" ? 2 : 1);
  }
  // カプセルは、いちばん崩れにくい案で作ります（案を1つ選んだときはその案）。
  const best = results.slice().sort((a, b) => b.test.completion - a.test.completion)[0];
  let capsule = null;
  if (opts.capsule || opts["capsule-json"]) {
    capsule = chaos.compileFallback(best.planned.itinerary, best.planned.request,
      { candidates: core.kb?.spots ?? [], title: `${best.planned.itinerary.title ?? wish}（${best.label}）` });
    if (opts.capsule) await writeFile(opts.capsule, chaos.capsuleHtml(capsule));
    if (opts["capsule-json"]) await writeFile(opts["capsule-json"], JSON.stringify(capsule));
  }
  if (output === "json") {
    stdout.write(JSON.stringify({
      version: 1, wish,
      variants: results.map((r) => ({ variant: r.variant, label: r.label, title: r.planned.itinerary.title ?? null, chaos: r.test })),
      recommended: best.variant,
      capsule: capsule ? { variant: best.variant, nodes: capsule.nodes.length, bytes: Buffer.byteLength(JSON.stringify(capsule)),
        html: opts.capsule ?? null, json: opts["capsule-json"] ?? null } : null,
    }, null, 2) + "\n");
  } else {
    stdout.write(`「${wish}」のカオス・テスト（遅延・滞在の延長・急な雨を入れて ${results[0].test.runs} 回）\n\n`);
    for (const r of results) stdout.write(chaos.chaosText(`${r.label}（${r.planned.itinerary.title ?? ""}）`, r.test) + "\n");
    if (results.length > 1) stdout.write(`いちばん崩れにくいのは「${best.label}」です。\n`);
    if (capsule) {
      const bytes = Buffer.byteLength(JSON.stringify(capsule));
      stdout.write(`圏外カプセル（${best.label}・分岐 ${capsule.nodes.length} か所・${Math.round(bytes / 1024)}KB）: ${[opts.capsule, opts["capsule-json"]].filter(Boolean).join("・")}\n`);
    }
  }
  return results.every((r) => r.test.baseOk) ? 0 : 1;
}
