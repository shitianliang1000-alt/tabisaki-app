// tabisaki light — 順光ルーティング（Helios Optical Routing。docs/helios.md）
//
//     ./tabisaki light "鎌倉でお寺と海を歩いて回りたい" --date=2026-12-12     # 旅程を光で並べ替える
//     ./tabisaki light --spot=松本城 --date=2026-12-12 --from=松本駅            # その日の順光の時間・日の入り

export const LIGHT_HELP = `使いかた: tabisaki light "<希望の文>" [tabisaki plan と同じオプション]
        tabisaki light --spot=<スポット名> [--date=YYYY-MM-DD] [--from=<近づく場所>] [--bearing=<度>]

  旅程: 立ち寄りの順番を、営業時間と帰りの時刻を守ったまま、写りのよい光（順光・夕景）で
        着く順に並べ替えます。並べ替える前と後の、太陽の方位・高さと光の種類を出します。
  スポット: その日の日の出・日の入り・順光の時間帯・夕景の時間（ゴールデンアワー）・
        シルエットの撮りどきを出します。撮る向きは --from（その場所から被写体を見る）か
        --bearing（北から時計回りの度）で決めます。

  --output=<形式>  text / json（既定: text）

太陽の位置は手元で計算します（外への通信なし）。標高データが無いので、地平線は平らとみなします。
`;

const OPTIONS = new Set(["spot", "bearing", "from", "days", "date", "start", "back", "transport", "output"]);

export async function runLight(argv, { stdout, stderr, core: makeCore }) {
  const opts = {}; const words = [];
  for (const a of argv) {
    const m = /^--([a-z-]+)(?:=(.*))?$/.exec(a);
    if (!m) { words.push(a); continue; }
    if (m[1] === "help") { stdout.write(LIGHT_HELP); return 0; }
    if (!OPTIONS.has(m[1]) || m[2] === undefined || m[2] === "") { stderr.write(`--${m[1]}=<値> の形で、知っているオプションを書いてください（tabisaki light --help）\n`); return 2; }
    opts[m[1]] = m[2];
  }
  const output = opts.output ?? "text";
  if (!["text", "json"].includes(output)) { stderr.write("--output は text / json のどちらかです\n"); return 2; }
  const helios = await import("../../core/src/helios.js");
  const day = opts.date ?? helios.jstDay(Date.now() + 86400000);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) { stderr.write("--date は YYYY-MM-DD で書いてください\n"); return 2; }

  if (opts.spot) {
    const { loadGapData, resolvePlace } = await import("../../core/gap.mjs");
    const data = await loadGapData();
    const name = opts.spot.normalize("NFKC");
    const spot = data.spots.find((s) => s.name === name) ?? data.spots.find((s) => s.name.includes(name));
    if (!spot) { stderr.write(`収録にないスポットです: ${opts.spot}\n`); return 1; }
    let cameraBearing = null;
    if (opts.bearing !== undefined) {
      cameraBearing = Number(opts.bearing);
      if (!(cameraBearing >= 0 && cameraBearing < 360)) { stderr.write("--bearing は 0〜359 の度です\n"); return 2; }
    } else if (opts.from) {
      const from = resolvePlace(opts.from, data);
      if (!from) { stderr.write(`場所が見つかりません: ${opts.from}\n`); return 1; }
      cameraBearing = helios.bearing(from, spot);
    } else if (Number.isFinite(spot.viewBearing)) cameraBearing = spot.viewBearing;
    const w = helios.lightWindows(spot, day, { cameraBearing });
    const r = { spot: { id: spot.id, name: spot.name, category: spot.category, lat: spot.lat, lng: spot.lng },
      cameraBearing: cameraBearing === null ? null : Math.round(cameraBearing), landscape: helios.isLandscape(spot), ...w };
    if (output === "json") { stdout.write(JSON.stringify(r, null, 2) + "\n"); return 0; }
    const lines = [`${spot.name}（${spot.category}）${day} の光`];
    lines.push(`  日の出 ${w.sunrise ?? "—"}・日の入り ${w.sunset ?? "—"}`);
    if (r.landscape) lines.push(`  景色の撮りどき（夕景・朝景）: ${w.golden.map((g) => `${g.from}〜${g.to}`).join("・") || "—"}`);
    else if (cameraBearing === null) lines.push("  撮る向きが分からないので、順光の時間は出せません（--from か --bearing で指定できます）");
    else lines.push(`  順光（撮る向き ${r.cameraBearing}°）: ${w.frontLit.map((g) => `${g.from}〜${g.to}`).join("・") || "この日はありません"}`);
    lines.push(`  シルエットの撮りどき: ${w.silhouette ?? "—"} ごろ`);
    lines.push("  標高データが無いので、地平線は平らとみなしています（山の陰で早く日が隠れることがあります）。");
    stdout.write(lines.join("\n") + "\n");
    return 0;
  }

  const wish = words.join(" ").trim();
  if (!wish) { stderr.write(`希望の文か --spot を書いてください\n${LIGHT_HELP}`); return 2; }
  const core = await makeCore();
  let planned;
  try {
    planned = await core.plan({ wish, from: opts.from, days: opts.days === undefined ? undefined : Number(opts.days),
      date: day, start: opts.start, back: opts.back, transport: opts.transport });
  } catch (e) { stderr.write(`${e.message}\n`); return e.code === "invalid_input" || e.code === "unknown_place" ? 2 : 1; }
  const r = helios.optimizeLight(planned.itinerary, planned.request);
  if (output === "json") stdout.write(JSON.stringify({ wish, title: planned.itinerary.title ?? null, light: r }, null, 2) + "\n");
  else stdout.write(`「${wish}」を光で並べ替え（${planned.itinerary.title ?? ""}）\n\n${helios.formatLight(r)}`);
  return 0;
}
