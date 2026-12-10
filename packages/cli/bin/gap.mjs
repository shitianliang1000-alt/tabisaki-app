// tabisaki gap — 空き時間で歩いて往復できる立ち寄り先（隙間時間レーダー。docs/gap-radar.md）
//
//     ./tabisaki gap --at=松本駅 --min=43
//     ./tabisaki gap --at=松本駅 --min=43 --time=14:10 --visited=寺社,城 --output=json

import { formatGap } from "../../core/src/gap.js";

export const GAP_HELP = `使いかた: tabisaki gap --at=<駅・スポット・緯度,経度> --min=<分> [オプション]

  --at=<場所>        いる場所（例: 松本駅・松本城・36.2306,137.9645）
  --min=<分>         次に乗るまでの残り時間（5〜600）
  --margin=<分>      駅に戻ってから乗るまでの余裕（既定: 7）
  --time=<HH:MM>     いまの時刻。書くと営業時間・最終入場も確かめ、戻る時刻を出します
  --date=<YYYY-MM-DD> その日（既定: 今日。--time といっしょに使います）
  --visited=<種類,…> この旅でもう続いた種類（寺社・城・歴史・ミュージアムなど）。違う種類を先に出します
  --walk=<km/h>      歩く速さ（既定: 4.2）
  --hidden           穴場を先に出す
  --limit=<件>       出す件数（既定: 10）
  --output=<形式>    text / json（既定: text）

徒歩は直線距離×1.3の目安で、歩道の経路はまだ計算しません。外へは通信しません。
`;

const OPTIONS = new Set(["at", "min", "margin", "time", "date", "visited", "walk", "limit", "output"]);
const FLAGS = new Set(["hidden", "help"]);

export async function runGap(argv, { stdout, stderr }) {
  const opts = {};
  for (const a of argv) {
    const m = /^--([a-z-]+)(?:=(.*))?$/.exec(a);
    if (!m) { stderr.write(`知らない引数です: ${a}\n${GAP_HELP}`); return 2; }
    const [, key, value] = m;
    if (FLAGS.has(key)) { opts[key] = true; continue; }
    if (!OPTIONS.has(key) || value === undefined || value === "") {
      stderr.write(`--${key}=<値> の形で、知っているオプションを書いてください\n${GAP_HELP}`);
      return 2;
    }
    opts[key] = value;
  }
  if (opts.help) { stdout.write(GAP_HELP); return 0; }
  if (!opts.at || !opts.min) { stderr.write(`--at と --min が要ります\n${GAP_HELP}`); return 2; }
  const output = opts.output ?? "text";
  if (!["text", "json"].includes(output)) { stderr.write("--output は text / json のどちらかです\n"); return 2; }
  const { gapFrom } = await import("../../core/gap.mjs");
  try {
    const r = await gapFrom(opts.at, {
      minutes: Number(opts.min),
      margin: opts.margin === undefined ? undefined : Number(opts.margin),
      walkKmh: opts.walk === undefined ? undefined : Number(opts.walk),
      limit: opts.limit === undefined ? undefined : Number(opts.limit),
      time: opts.time, date: opts.date,
      visited: opts.visited ? opts.visited.split(/[,、]/) : [],
      hidden: Boolean(opts.hidden),
    });
    if (output === "json") stdout.write(JSON.stringify(r, null, 2) + "\n");
    else stdout.write(formatGap(r) + (r.note ? `${r.note}\n` : ""));
    return r.candidates.length ? 0 : 1;
  } catch (e) {
    stderr.write(`${e.message}\n`);
    return e.code === "bad_request" ? 2 : 1;
  }
}
