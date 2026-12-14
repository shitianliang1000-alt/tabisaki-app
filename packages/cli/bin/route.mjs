// tabisaki route — 東海道タイムスリップ縦断と、最長片道切符の「生還」判定（docs/survival-journeys.md）
//
//     ./tabisaki route tokaido --days=3 [--html=tokaido.html]
//     ./tabisaki route historical --name=東海道五十三次 [--geojson=tokaido.geojson]
//     ./tabisaki route survive --from=稚内 --stop=名寄 --arrive=10:00 --stay=120 [--timetable=<GTFSのフォルダ> --date=2026-12-12]

import { writeFile } from "node:fs/promises";

export const ROUTE_HELP = `使いかた:
  tabisaki route tokaido [--days=3] [--stay=60] [--start=09:00] [--end=18:30] [--html=<file>] [--output=text|json]
      東海道五十三次の宿場を錨にして、現代の鉄道と徒歩で N 日に圧縮した一筆書きの旅程を組みます。
      宿場ごとに、まわりの収録スポット（本陣跡・関所・一里塚・寺社・城）から見どころを選びます。

  tabisaki route historical --name=<街道> [--geojson=<file>] [--output=text|json]
      歴史的旅程DB（東海道五十三次。中山道は準備中）の宿場（位置・道のり・最寄り駅・見どころ）と、
      現代の交通でたどるときの区間・日数の目安を出します。--geojson で宿場の GeoJSON を書きます。

  tabisaki route survive --stop=<駅> --arrive=<HH:MM> --stay=<分> [--from=<最長片道の出発駅>]
                         [--timetable=<GTFSのフォルダ> --date=<YYYY-MM-DD>] [--headway=90] [--output=text|json]
      最長片道切符の経路の上で、その駅に途中下車して滞在したあと、その日のうちに宿のある町まで
      生還できるかを判定し、いちばん長く居られる時間も出します。時刻表（GTFS-JP）を渡すと
      接続スキャンで厳密に、渡さなければ目安ダイヤで判定します。

外へは通信しません。
`;

const OPTIONS = new Set(["days", "stay", "start", "end", "html", "output", "stop", "arrive", "from", "timetable", "date", "headway", "deadline", "name", "geojson"]);

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** 圧縮した東海道の旅程を、1枚の静的なページにします（外部の読み込みなし）。 */
export function tokaidoHtml(r) {
  const days = r.days.map((d) => `<section><h2>${d.day}日目${d.lodging ? `<small>（${esc(d.lodging)}泊）</small>` : ""}</h2><ol>${
    d.stops.map((s) => `<li><span class="t">${esc(s.arriveAt)}</span><b>${esc(s.name)}</b>${s.station ? `<small>（${esc(s.station)}${s.approx ? "・位置はおおよそ" : ""}）</small>` : ""}${
      s.pass ? `<em>${esc(s.pass)}</em>` : ""}${s.highlights.length ? `<div>${s.highlights.map(esc).join("・")}</div>` : ""}</li>`).join("")}</ol></section>`).join("\n");
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${esc(r.title)}｜旅さき</title>
<style>body{font:16px/1.6 system-ui,"Hiragino Sans",sans-serif;max-width:720px;margin:auto;padding:16px;background:#f6f1e7;color:#2b2118}
h1{font-size:1.3rem}h2{font-size:1.05rem;border-bottom:1px solid #c9b79c}ol{padding-left:1.2em}li{margin:8px 0}.t{font-variant-numeric:tabular-nums;color:#7a6a55;margin-right:8px}
em{display:inline-block;margin-left:6px;font-style:normal;font-size:.85em;background:#e8dcc6;padding:0 6px;border-radius:4px}small{color:#7a6a55}div{font-size:.9em;color:#4a3d30}
@media (prefers-color-scheme:dark){body{background:#1d1914;color:#eee3d0}small,.t{color:#b5a58c}em{background:#3a3126}div{color:#d6c8b0}}</style></head>
<body><h1>${esc(r.title)}</h1><p>江戸の旅人が約${r.historicalDays}日かけて歩いた約${Math.round(r.totalKm)}kmを、宿場を錨にたどります。立ち寄り ${r.visited} か所。</p>
${days}
<p><small>${r.approximations.map(esc).join("。")}。</small></p></body></html>
`;
}

export async function runRoute(argv, { stdout, stderr }) {
  const [sub, ...rest] = argv;
  if (!sub || sub === "help" || sub === "--help") { stdout.write(ROUTE_HELP); return sub ? 0 : 2; }
  const opts = {};
  for (const a of rest) {
    const m = /^--([a-z-]+)(?:=(.*))?$/.exec(a);
    if (!m || !OPTIONS.has(m[1]) || m[2] === undefined || m[2] === "") { stderr.write(`知らない引数です: ${a}（tabisaki route help）\n`); return 2; }
    opts[m[1]] = m[2];
  }
  const output = opts.output ?? "text";
  if (!["text", "json"].includes(output)) { stderr.write("--output は text / json のどちらかです\n"); return 2; }
  const sv = await import("../../core/survival.mjs");

  if (sub === "tokaido") {
    let r;
    try {
      r = await sv.tokaidoCompressed({ days: opts.days === undefined ? 3 : Number(opts.days), stayMin: opts.stay === undefined ? 60 : Number(opts.stay),
        dayStart: opts.start, dayEnd: opts.end });
    } catch (e) { stderr.write(`${e.message}\n`); return e.code === "invalid_input" ? 2 : 1; }
    if (opts.html) await writeFile(opts.html, tokaidoHtml(r));
    if (output === "json") { stdout.write(JSON.stringify(r, null, 2) + "\n"); return 0; }
    const lines = [`${r.title}（立ち寄り ${r.visited} か所。江戸の旅人は約${r.historicalDays}日）`];
    for (const d of r.days) {
      lines.push("", `${d.day}日目${d.lodging ? `（${d.lodging}泊）` : ""}`);
      for (const s of d.stops) {
        lines.push(`  ${s.arriveAt} ${s.name}${s.station ? `（${s.station}${s.approx ? "・位置はおおよそ" : ""}）` : ""}${s.pass ? ` — ${s.pass}` : ""}`);
        if (s.highlights.length) lines.push(`         ${s.highlights.join("・")}`);
      }
    }
    lines.push("", `目安: ${r.approximations.join("。")}。`);
    if (opts.html) lines.push(`ページ: ${opts.html}`);
    stdout.write(lines.join("\n") + "\n");
    return 0;
  }

  if (sub === "historical") {
    const h = await import("../../core/src/historical.js");
    const d = h.describeHistoricalRoute(opts.name ?? "東海道五十三次");
    if (!d) { stderr.write(`知らない街道です: ${opts.name}（いまは ${h.HISTORICAL_ROUTES.map((r) => r.name).join("・")}）\n`); return 2; }
    if (opts.geojson) {
      const { HISTORICAL_GEO } = await import("../../core/src/historical-geo.js");
      if (!HISTORICAL_GEO[d.id]) { stderr.write(`${d.name} の宿場のデータはまだありません\n`); return 1; }
      await writeFile(opts.geojson, JSON.stringify(HISTORICAL_GEO[d.id], null, 1) + "\n");
    }
    if (output === "json") { stdout.write(JSON.stringify(d, null, 2) + "\n"); return 0; }
    if (d.status !== "ready") { stdout.write(`${d.name}: ${d.note}\n`); return 0; }
    const m = d.modern;
    const lines = [`${d.name}（${d.from}〜${d.to}・約${m.totalKm}km・${d.stations.length}の節）`,
      `  江戸の旅人は約${m.edoDays}日。歩き通すなら1日${m.walkKmPerDay}kmで約${m.walkDays}日、鉄道と徒歩で選んでたどるなら${m.railDays.recommended}日ほど（tabisaki route tokaido --days=N）`, "", "宿場"];
    for (const s of d.stations) {
      lines.push(`  ${String(s.km).padStart(5)}km ${s.name}${s.station ? `（${s.station}${s.approx ? "・位置はおおよそ" : s.proxy ? "・近くの駅で代用" : ""}）` : ""}${s.pass ? ` — ${s.pass}` : ""}`);
    }
    lines.push("", "現代の交通（主な鉄道・バスの目安）");
    for (const sec of m.sections) lines.push(`  ${sec.from} → ${sec.to}: ${sec.modern}（${sec.note}）`);
    if (opts.geojson) lines.push("", `GeoJSON: ${opts.geojson}`);
    stdout.write(lines.join("\n") + "\n");
    return 0;
  }

  if (sub === "survive") {
    if (!opts.stop || !opts.arrive || opts.stay === undefined) { stderr.write("--stop・--arrive・--stay が要ります（tabisaki route help）\n"); return 2; }
    if (!/^\d{1,2}:\d{2}$/.test(opts.arrive)) { stderr.write("--arrive は 14:10 のように書いてください\n"); return 2; }
    const { createLongestTicketSolver } = await import("../../core/longest-ticket.mjs");
    const solve = await createLongestTicketSolver({ limitMs: 3000 });
    const ticket = await solve("oneway", { from: opts.from ?? null });
    let connections = null;
    if (opts.timetable) {
      if (!opts.date) { stderr.write("--timetable には --date=YYYY-MM-DD も要ります\n"); return 2; }
      connections = await sv.loadGtfsConnections(opts.timetable, opts.date);
    }
    let r;
    try {
      r = await sv.surviveStopover({ ticket, stop: opts.stop, arrive: opts.arrive, stayMin: Number(opts.stay), connections,
        headwayMin: opts.headway === undefined ? 90 : Number(opts.headway), deadline: opts.deadline ?? "23:59" });
    } catch (e) { stderr.write(`${e.message}\n`); return e.code === "invalid_input" ? 2 : 1; }
    if (output === "json") { stdout.write(JSON.stringify({ ticket: { from: ticket.stations[0], to: ticket.stations.at(-1), km: ticket.km }, ...r }, null, 2) + "\n"); return r.ok ? 0 : 1; }
    const lines = [`最長片道（${ticket.stations[0]} → ${ticket.stations.at(-1)}・${ticket.km}km）の「${r.stop}」で途中下車`];
    lines.push(`  ${r.arrive} 着 → ${r.stayMin}分 滞在 → ${r.departAt} から乗れる`);
    if (r.ok) {
      lines.push(`  生還できます: ${r.reach.station}（宿のある町）に ${r.reach.at} 着`);
      for (const l of r.legs) lines.push(`    ${l.dep} ${l.from} → ${l.arr} ${l.to}`);
    } else lines.push("  生還できません: その日のうちに宿のある町に着く便がありません");
    lines.push(r.maxStayMin === null ? "  この駅で降りると、滞在0分でも生還できません" : `  いちばん長く居られるのは ${r.maxStayMin} 分です`);
    lines.push(`  ${r.note}`);
    stdout.write(lines.join("\n") + "\n");
    return r.ok ? 0 : 1;
  }
  stderr.write(`知らないコマンドです: route ${sub}（tabisaki route help）\n`);
  return 2;
}
