// tabisaki tag / rate / memo / visited / wishlist / mine — 自分用のスポットの記録（#356）。
// 中身の形と決まりは packages/core/personal.mjs、使いかたは docs/personal.md。

export const COMMANDS = ["tag", "rate", "memo", "visited", "wishlist", "mine"];

const HELP = `自分用のスポットの記録（~/.tabisaki/personal.json。公式の収録には混ぜません）

  tabisaki tag add <スポット> <タグ>…        タグを付ける（例: tag add 清水寺 紅葉 また行く）
  tabisaki tag rm <スポット> <タグ>…
  tabisaki tag ls [<タグ>]                   タグの一覧と数／そのタグのスポット
  tabisaki rate <スポット> <1-5>             評価（--clear で消す）
  tabisaki memo <スポット> "<文>"            メモ（--clear で消す）
  tabisaki visited <スポット> [--date=YYYY-MM-DD] [--note=…]   行った記録（日付は日本時間、既定は今日）
  tabisaki visited rm <スポット> [--date=…]  記録を消す（--date が無ければその場所の全部）
  tabisaki visited ls [--year=2026]          行った場所
  tabisaki wishlist add <スポット> [--note=…]
  tabisaki wishlist rm <スポット>
  tabisaki wishlist ls
  tabisaki mine [<スポット>] [--tag=…] [--q=…] [--min-rating=4]   記録を見る・探す
  tabisaki mine export [--format=json|csv] [--out=<file>]
  tabisaki mine import <file.json>           ほかの端末の書き出しを足し合わせる

  --output=json で機械向けの形。スポットは名前か id（同じ名前がいくつもあれば id で）。
`;

function parse(argv) {
  const opts = {};
  const words = [];
  for (const a of argv) {
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq < 0) opts[a.slice(2)] = true; else opts[a.slice(2, eq)] = a.slice(eq + 1);
    } else words.push(a);
  }
  return { opts, words };
}

class Usage extends Error {}

export async function main(argv, { stdout = process.stdout, stderr = process.stderr, env = process.env,
  now = () => (env.TABISAKI_TODAY ? new Date(`${env.TABISAKI_TODAY}T12:00:00+09:00`) : new Date()) } = {}) {
  const P = await import("../../core/personal.mjs");
  const { opts, words } = parse(argv);
  const [cmd, ...rest] = words;
  if (!COMMANDS.includes(cmd) || opts.help || rest[0] === "help") { stdout.write(HELP); return opts.help || rest[0] === "help" ? 0 : 2; }
  const out = (s) => stdout.write(s.endsWith("\n") ? s : `${s}\n`);
  const json = opts.output === "json";
  const file = P.personalPath(env);
  try {
    const doc = await P.loadPersonal(file);
    let kb = null;
    const loadKb = async () => {
      if (kb) return kb;
      const core = await import("../../core/index.mjs");
      const log = console.log; const warn = console.warn; const info = console.info;
      console.log = console.warn = console.info = () => {};
      try { kb = (await core.createCore({ userData: false })).kb; } finally { console.log = log; console.warn = warn; console.info = info; }
      return kb;
    };
    const pick = async (q) => {
      if (!q) throw new Usage("スポットの名前か id を書いてください");
      if (doc.spots[q]) return { id: q, name: doc.spots[q].name };
      const { findSpots } = await import("../../core/spotinfo.mjs");
      const hits = findSpots(await loadKb(), q);
      if (!hits.length) {
        const mine = Object.entries(doc.spots).filter(([, e]) => e.name === q);
        if (mine.length === 1) return { id: mine[0][0], name: q };
        throw new Usage(`「${q}」は収録にありません（名前・別名・id で探します）`);
      }
      if (hits.length > 1) throw new Usage(`「${q}」はいくつもあります。id で選んでください:\n${hits.slice(0, 12).map((s) => `  ${s.id}  ${s.name}（${s.region ?? s.regionId}・${s.category}）`).join("\n")}`);
      return { id: hits[0].id, name: hits[0].name };
    };
    const save = () => P.savePersonal(doc, file, { backups: P.backupDir(env), now: now() });
    const line = (e) => {
      const bits = [];
      if (e.rating) bits.push("★".repeat(e.rating.value) + "☆".repeat(5 - e.rating.value));
      if (e.tags?.length) bits.push(e.tags.map((t) => `#${t}`).join(" "));
      if (e.visits?.length) bits.push(`行った ${e.visits.map((v) => v.date).join("・")}`);
      if (e.wishlist) bits.push("行きたい");
      return `${e.name ?? e.id}（${e.id}）  ${bits.join("  ")}${e.memo ? `\n    ${e.memo.text}` : ""}`;
    };
    const list = (rows, empty) => {
      if (json) { out(JSON.stringify(rows, null, 2)); return 0; }
      if (!rows.length) { out(empty); return 0; }
      out(rows.map(line).join("\n"));
      return 0;
    };

    if (cmd === "tag") {
      const [verb, spot, ...tags] = rest;
      if (verb === "ls") {
        if (spot) return list(P.search(doc, { tag: spot }), `タグ「${spot}」のスポットはありません`);
        const counts = new Map();
        for (const e of Object.values(doc.spots)) for (const t of e.tags ?? []) counts.set(t, (counts.get(t) ?? 0) + 1);
        const rows = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ja"));
        if (json) { out(JSON.stringify(Object.fromEntries(rows), null, 2)); return 0; }
        out(rows.length ? rows.map(([t, n]) => `#${t}  ${n}`).join("\n") : "タグはまだありません");
        return 0;
      }
      if (verb !== "add" && verb !== "rm") throw new Usage("tag add / tag rm / tag ls のどれかです");
      if (!tags.length) throw new Usage("タグを1つ以上書いてください");
      const s = await pick(spot);
      if (verb === "add") P.addTags(doc, s, tags); else P.removeTags(doc, s, tags);
      await save();
      out(`${s.name ?? s.id}: ${(doc.spots[s.id]?.tags ?? []).map((t) => `#${t}`).join(" ") || "タグなし"}`);
      return 0;
    }
    if (cmd === "rate") {
      const s = await pick(rest[0]);
      if (!opts.clear && rest[1] === undefined) throw new Usage("評価（1〜5）を書いてください（消すときは --clear）");
      P.setRating(doc, s, opts.clear ? null : rest[1], { now: now() });
      await save();
      out(opts.clear ? `${s.name}: 評価を消しました` : `${s.name}: ${"★".repeat(Number(rest[1]))}`);
      return 0;
    }
    if (cmd === "memo") {
      const s = await pick(rest[0]);
      P.setMemo(doc, s, opts.clear ? null : rest.slice(1).join(" "), { now: now() });
      await save();
      out(opts.clear ? `${s.name}: メモを消しました` : `${s.name}: メモを書きました`);
      return 0;
    }
    if (cmd === "visited") {
      if (rest[0] === "ls") return list(P.search(doc, { visited: true, year: opts.year }), "行った記録はまだありません");
      if (rest[0] === "rm") {
        const s = await pick(rest[1]);
        P.removeVisit(doc, s, typeof opts.date === "string" ? opts.date : undefined);
        await save();
        out(`${s.name}: 行った記録を消しました`);
        return 0;
      }
      const s = await pick(rest[0]);
      P.addVisit(doc, s, { date: typeof opts.date === "string" ? opts.date : undefined,
        note: typeof opts.note === "string" ? opts.note : undefined, now: now() });
      await save();
      out(`${s.name}: ${doc.spots[s.id].visits.map((v) => v.date).join("・")} に行った`);
      return 0;
    }
    if (cmd === "wishlist") {
      const [verb, spot] = rest;
      if (verb === "ls") return list(P.search(doc, { wish: true }), "行きたい場所はまだありません");
      if (verb !== "add" && verb !== "rm") throw new Usage("wishlist add / rm / ls のどれかです");
      const s = await pick(spot);
      P.setWish(doc, s, verb === "add", { note: typeof opts.note === "string" ? opts.note : undefined, now: now() });
      await save();
      out(verb === "add" ? `${s.name}: 行きたい場所に入れました` : `${s.name}: 行きたい場所から外しました`);
      return 0;
    }
    // mine
    if (rest[0] === "export") {
      const text = P.exportPersonal(doc, typeof opts.format === "string" ? opts.format : "json");
      if (typeof opts.out === "string") {
        const { writeFile } = await import("node:fs/promises");
        await writeFile(opts.out, text, { mode: 0o600 });
        stderr.write(`${opts.out} に書き出しました（${Object.keys(doc.spots).length} か所）\n`);
      } else stdout.write(text);
      return 0;
    }
    if (rest[0] === "import") {
      if (!rest[1]) throw new Usage("取り込むファイルを書いてください");
      const from = await P.loadPersonal(rest[1]);
      P.mergePersonal(doc, from);
      await save();
      out(`${Object.keys(from.spots).length} か所の記録を足し合わせました`);
      return 0;
    }
    if (rest[0]) {
      const s = await pick(rest[0]);
      const e = doc.spots[s.id];
      if (json) { out(JSON.stringify(e ? { id: s.id, ...e } : null, null, 2)); return 0; }
      out(e ? line({ id: s.id, ...e }) : `${s.name}: 記録はまだありません`);
      return 0;
    }
    return list(P.search(doc, { tag: typeof opts.tag === "string" ? opts.tag : undefined,
      q: typeof opts.q === "string" ? opts.q : undefined,
      minRating: opts["min-rating"] ? Number(opts["min-rating"]) : undefined }), "記録はまだありません（tabisaki tag help）");
  } catch (e) {
    if (e instanceof Usage || e?.name === "PersonalError") { stderr.write(`tabisaki ${cmd}: ${e.message}\n`); return 2; }
    throw e;
  }
}
