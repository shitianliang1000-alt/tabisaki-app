// tabisaki merge — 同行者のこだわりを合流させる（Git-Merge Travel。docs/git-merge-travel.md）
//
//     ./tabisaki merge --branch="A:歴史巡りしたい" --branch="B:食べ歩き" --branch="C:疲れたから休みたい" --area=鎌倉
//     ./tabisaki merge fork "B:食べ歩きしたい"           # 自分のブランチ（URL に入る文字列）を作る
//     ./tabisaki merge --url='?merge=<A>&with=<B>' --area=鎌倉

export const MERGE_HELP = `使いかた: tabisaki merge --branch="<名前>:<こだわり>" --branch=… [--area=<地域>] [オプション]
        tabisaki merge fork "<名前>:<こだわり>"      ブランチ（URL に入る文字列）を作る
        tabisaki merge --url="…?merge=<A>&with=<B>"  受け取った URL のブランチを合流させる

  同行者ひとりずつの1文（こだわり）をブランチにして、徒歩圏に全員の望みが同居する場所を
  探します。時間帯を割り振るのではなく、場所で合流させます（満足度の積＝ナッシュ交渉解）。

  --branch=<名前:文>  同行者1人ぶん（2〜6回書けます）
  --merge=<ブランチ> / --with=<ブランチ>  fork で作ったブランチ（--with は何回でも）
  --url=<URL>         merge= と with= を含む URL（または ?以降だけ）
  --area=<地域>       旅の地域（鎌倉・京都など。書かなければ、だれかの文の地名）
  --walk=<分>         徒歩圏の片道（既定: 10）
  --plan              合流した場所をめぐる旅程も組む（--from・--date も使えます）
  --from=<駅> --date=<YYYY-MM-DD>   --plan のとき（tabisaki plan と同じ）
  --output=<形式>     text / json（既定: text）

アカウントもサーバーの保存も要りません。ブランチは URL の中の文字列だけです。
`;

const OPTIONS = new Set(["branch", "merge", "with", "url", "area", "walk", "from", "date", "output"]);
const FLAGS = new Set(["plan", "help"]);

export async function runMerge(argv, { stdout, stderr, core: makeCore }) {
  const mt = await import("../../core/src/merge-travel.js");
  if (argv[0] === "fork") {
    const text = argv.slice(1).join(" ").trim();
    if (!text) { stderr.write(`こだわりの1文を書いてください。例: tabisaki merge fork "B:食べ歩きしたい"\n`); return 2; }
    try {
      const token = mt.forkBranch(mt.parseBranchArg(text));
      stdout.write(`${token}\n\n合流させる人に渡す URL の形: ?merge=<自分のブランチ>&with=${token}\n`);
      return 0;
    } catch (e) { stderr.write(`${e.message}\n`); return 2; }
  }
  const branches = [];
  const tokens = [];
  const opts = {};
  for (const a of argv) {
    const m = /^--([a-z-]+)(?:=(.*))?$/.exec(a);
    if (!m) { stderr.write(`知らない引数です: ${a}（tabisaki merge --help）\n`); return 2; }
    const [, key, value] = m;
    if (FLAGS.has(key)) { opts[key] = true; continue; }
    if (!OPTIONS.has(key) || value === undefined || value === "") {
      stderr.write(`--${key}=<値> の形で、知っているオプションを書いてください（tabisaki merge --help）\n`);
      return 2;
    }
    if (key === "branch") branches.push(mt.parseBranchArg(value));
    else if (key === "merge" || key === "with") tokens.push(value);
    else if (key === "url") {
      const q = new URLSearchParams(value.includes("?") ? value.slice(value.indexOf("?") + 1) : value);
      tokens.push(...q.getAll("merge"), ...q.getAll("with"));
      if (!opts.area && q.get("area")) opts.area = q.get("area");
    } else opts[key] = value;
  }
  if (opts.help) { stdout.write(MERGE_HELP); return 0; }
  const output = opts.output ?? "text";
  if (!["text", "json"].includes(output)) { stderr.write("--output は text / json のどちらかです\n"); return 2; }
  const { mergeFrom } = await import("../../core/merge-travel.mjs");
  let r;
  try {
    r = await mergeFrom({ branches, tokens, area: opts.area, walkMin: opts.walk === undefined ? undefined : Number(opts.walk) });
  } catch (e) {
    stderr.write(`${e.message}\n`);
    return e.code === "invalid_input" || e.code === "unknown_place" ? 2 : 1;
  }
  let plan = null;
  if (opts.plan && r.merged.length) {
    const top = r.merged[0];
    const ids = [...new Set(top.members.map((m) => m.spot.id))];
    const core = await makeCore();
    try {
      const planned = await core.plan({
        wish: `${r.area.name ?? ""}で${[...new Set(top.members.map((m) => m.spot.name))].join("・")}をめぐる`,
        from: opts.from, date: opts.date, must: { spotIds: ids },
      });
      plan = planned;
    } catch (e) { stderr.write(`旅程は組めませんでした: ${e.message}\n`); }
  }
  if (output === "json") {
    const out = { ...r };
    if (plan) {
      const { toJson } = await import("../../core/index.mjs");
      out.plan = JSON.parse(toJson(plan));
    }
    stdout.write(JSON.stringify(out, null, 2) + "\n");
  } else {
    stdout.write(mt.formatMerge(r));
    if (plan) {
      const { toPlainText } = await import("../../core/index.mjs");
      stdout.write(`\n合流した場所をめぐる旅程:\n${toPlainText(plan)}`);
    }
  }
  return r.merged.length ? 0 : 1;
}
