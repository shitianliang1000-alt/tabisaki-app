// 秘境「生還」保証つき・最長片道 ＆ 東海道タイムスリップ縦断
// （packages/core/src/csa.js・src/tokaido.js・survival.mjs・tabisaki route）の試験。

import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  connectionsFromTrips, earliestArrival, journeyTo, survive, maxStay, gtfsTime, parseCsv, servicesOn, connectionsFromGtfs,
} from "../packages/core/src/csa.js";
import { TOKAIDO, compressJourney, highlightScore } from "../packages/core/src/tokaido.js";
import { resolveTokaido, tokaidoCompressed, surviveStopover, nominalConnections, loadGtfsConnections, locateRoute } from "../packages/core/survival.mjs";
import { haversineKm } from "../packages/core/src/feasibility.js";

const hm = (s) => { const [h, m] = s.split(":").map(Number); return h * 60 + m; };

// 1日3本のローカル線（A→B→C→D）と、B から E への支線（1日1本）。宿は D と E にだけある。
const trips = [
  { id: "local1", stops: [{ stop: "A", dep: hm("06:00") }, { stop: "B", arr: hm("06:40"), dep: hm("06:41") }, { stop: "C", arr: hm("07:30"), dep: hm("07:31") }, { stop: "D", arr: hm("08:20") }] },
  { id: "local2", stops: [{ stop: "A", dep: hm("12:00") }, { stop: "B", arr: hm("12:40"), dep: hm("12:41") }, { stop: "C", arr: hm("13:30"), dep: hm("13:31") }, { stop: "D", arr: hm("14:20") }] },
  { id: "local3", stops: [{ stop: "A", dep: hm("17:00") }, { stop: "B", arr: hm("17:40"), dep: hm("17:41") }, { stop: "C", arr: hm("18:30"), dep: hm("18:31") }, { stop: "D", arr: hm("19:20") }] },
  { id: "branch", stops: [{ stop: "B", dep: hm("12:50") }, { stop: "E", arr: hm("13:40") }] },
];
const conns = connectionsFromTrips(trips);

test("CSA: 同じ便は乗り換えなしで続き、別の便へは乗り換えの時間を空ける", () => {
  const { arrival, via } = earliestArrival(conns, "A", hm("11:00"));
  assert.equal(arrival.get("D"), hm("14:20"));
  // 12:40 に B に着いて、12:50 の支線へ（乗り換え3分は足りる）
  assert.equal(arrival.get("E"), hm("13:40"));
  const legs = journeyTo(via, "A", "D");
  assert.equal(legs.length, 1, "同じ便は1区間にまとめる");
  assert.equal(legs[0].trip, "local2");
  // 乗り換えに15分要るなら、支線には乗れない
  const slow = earliestArrival(conns, "A", hm("11:00"), { transferMin: 15 });
  assert.equal(slow.arrival.get("E"), undefined);
});

test("生還判定: 1日3本なら、途中下車の長さで生還できるかが変わる", () => {
  const base = { connections: conns, stop: "C", arriveMin: hm("07:30"), lodging: ["D", "E"], deadlineMin: hm("23:59") };
  const ok = survive({ ...base, stayMin: 120 });     // 9:30 から → 13:31 の便で 14:20 に D
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.reach, { stop: "D", arr: hm("14:20") });
  const late = survive({ ...base, stayMin: 11 * 60 + 2 }); // 18:32 から → もう便が無い
  assert.equal(late.ok, false);
  // いちばん長く居られるのは、最終 18:31 発に乗れる 11時間1分
  assert.equal(maxStay(base), 11 * 60 + 1);
  // 宿のある駅で降りたなら、それだけで生還
  assert.equal(survive({ ...base, stop: "D", arriveMin: hm("20:00"), stayMin: 30 }).ok, true);
});

test("GTFS: 時刻・CSV・運行日・接続", () => {
  assert.equal(gtfsTime("25:10:00"), 25 * 60 + 10);
  assert.equal(gtfsTime("x"), null);
  assert.deepEqual(parseCsv('﻿a,b\n1,"x,""y"""\n'), [{ a: "1", b: 'x,"y"' }]);
  const cal = [{ service_id: "wd", monday: "1", tuesday: "1", wednesday: "1", thursday: "1", friday: "1", saturday: "0", sunday: "0", start_date: "20260101", end_date: "20261231" }];
  assert.ok(servicesOn(cal, [], "20261210").has("wd"));             // 木曜
  assert.ok(!servicesOn(cal, [], "20261212").has("wd"));            // 土曜
  assert.ok(servicesOn(cal, [{ service_id: "wd", date: "20261212", exception_type: "1" }], "20261212").has("wd"));
  const dir = mkdtempSync(path.join(tmpdir(), "tabisaki-gtfs-"));
  writeFileSync(path.join(dir, "stops.txt"), "stop_id,stop_name\ns1,山の駅\ns2,谷の駅\ns2b,谷の駅\n");
  writeFileSync(path.join(dir, "trips.txt"), "route_id,service_id,trip_id\nr,wd,t1\nr,we,t2\n");
  writeFileSync(path.join(dir, "stop_times.txt"), "trip_id,arrival_time,departure_time,stop_id,stop_sequence\nt1,10:00:00,10:00:00,s1,1\nt1,10:30:00,10:30:00,s2b,2\nt2,11:00:00,11:00:00,s1,1\nt2,11:30:00,11:30:00,s2,2\n");
  writeFileSync(path.join(dir, "calendar.txt"), "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nwd,1,1,1,1,1,0,0,20260101,20261231\nwe,0,0,0,0,0,1,1,20260101,20261231\n");
  return loadGtfsConnections(dir, "2026-12-10").then((c) => {
    assert.equal(c.length, 1, "木曜は平日の便だけ");
    assert.deepEqual([c[0].from, c[0].to], ["山の駅", "谷の駅"], "のりばは駅の名前でまとめる");
  });
});

test("目安ダイヤ: 間隔どおりの便が経路の駅をたどる", () => {
  const route = [{ name: "甲", km: 0 }, { name: "乙", km: 20 }, { name: "丙", km: 20 }];
  const c = nominalConnections(route, { headwayMin: 120, speedKmh: 40, firstMin: 360, lastMin: 600 });
  assert.equal(c.filter((x) => x.from === "甲").length, 3); // 6:00・8:00・10:00
  const r = earliestArrival(c, "甲", hm("06:10"));
  assert.equal(r.arrival.get("丙"), hm("08:00") + 60);
});

test("東海道: 55の節がすべて引け、隣どうしは無理のない距離で並ぶ", async () => {
  const nodes = await resolveTokaido();
  assert.equal(nodes.length, 55);
  assert.equal(TOKAIDO.length, 55);
  assert.ok(haversineKm(nodes[0], { lat: 35.684, lng: 139.774 }) < 1, "日本橋は東京の日本橋");
  assert.ok(haversineKm(nodes[54], { lat: 35.009, lng: 135.772 }) < 1, "三条大橋は京都");
  for (let i = 1; i < nodes.length; i++) {
    const d = haversineKm(nodes[i - 1], nodes[i]);
    assert.ok(d < 32, `${nodes[i - 1].name}→${nodes[i].name} ${d.toFixed(1)}km`);
  }
  assert.ok(nodes.filter((n) => n.highlights.length).length >= 40, "ほとんどの宿場に見どころがある");
});

test("東海道の圧縮: 日ごとの時間に収まり、宿場の順番を守り、泊まる宿場を書く", async () => {
  for (const days of [2, 3, 5]) {
    const r = await tokaidoCompressed({ days });
    assert.equal(r.days.length, days);
    const all = r.days.flatMap((d) => d.stops);
    assert.equal(all[0].name, "日本橋");
    assert.equal(all.at(-1).name, "三条大橋");
    for (let i = 1; i < all.length; i++) assert.ok(all[i].n > all[i - 1].n, "順番どおり");
    for (const d of r.days) for (const s of d.stops) assert.ok(s.arrive >= 540 && s.leave <= 1110, `${days}日 ${s.name}`);
    for (const d of r.days.slice(0, -1)) assert.ok(d.lodging, `${days}日の ${d.day}日目に泊まる宿場`);
  }
  const short = await tokaidoCompressed({ days: 3 });
  const long = await tokaidoCompressed({ days: 5 });
  assert.ok(long.visited > short.visited, "日数が多いほど多くの宿場に寄る");
});

test("圧縮の計算: 間に合わないなら null、宿場を大きく飛ばすと点を引く", () => {
  const mk = (n, km, score) => ({ n, name: `宿${n}`, km, station: { name: `駅${n}` }, accessMin: 0, highlights: score ? [{ name: "x", score }] : [] });
  const nodes = [mk(0, 0, 0.5), mk(1, 100, 0.9), mk(2, 200, 0.1), mk(3, 300, 0.5)];
  const travel = (a, b) => (b.km - a.km) * 1.2;
  assert.equal(compressJourney(nodes, { days: 1, travel: () => 10000 }), null);
  const r = compressJourney(nodes, { days: 2, travel, stayMin: 60 });
  assert.ok(r);
  const names = r.days.flatMap((d) => d.stops.map((s) => s.name));
  assert.ok(names.includes("宿2"), "点の低い宿2でも、飛ばすと 200km の空白になるので寄る");
  assert.throws(() => compressJourney(nodes, { days: 0, travel }), { code: "invalid_input" });
});

test("見どころの点: 宿場らしさの語に点を足す", () => {
  assert.ok(highlightScore({ name: "平塚宿本陣旧跡", category: "史跡", fame_tier: "hidden" }) > highlightScore({ name: "お菊塚", category: "史跡", fame_tier: "hidden" }));
  assert.equal(highlightScore({ name: "温泉", category: "温泉" }), 0);
});

test("経路の駅は、ひとつ前の駅に近い同名の駅として座標にする", () => {
  const stations = [{ name: "松原", lat: 30, lng: 130 }, { name: "松原", lat: 35, lng: 135 }, { name: "隣", lat: 35.01, lng: 135.01 }];
  const pts = locateRoute(["隣", "松原"], stations);
  assert.equal(pts[1].lat, 35);
  const first = locateRoute(["松原", "隣"], stations);
  assert.equal(first[0].lat, 35, "最初の駅は次の駅に近いほう");
});

test("最長片道の途中下車: 時刻表を渡すと厳密に、渡さなければ目安ダイヤで判定する", async () => {
  const ticket = { stations: ["A", "B", "C", "D"], legs: [{ line: "線", from: "A", to: "D", km: 60 }] };
  const exact = await surviveStopover({ ticket, stop: "C", arrive: "07:30", stayMin: 120, connections: conns, lodging: new Set(["D"]) });
  assert.equal(exact.mode, "timetable");
  assert.equal(exact.ok, true);
  assert.deepEqual(exact.reach, { station: "D", at: "14:20" });
  assert.equal(exact.maxStayMin, 11 * 60 + 1);
  const nominal = await surviveStopover({ ticket, stop: "C", arrive: "22:30", stayMin: 60, lodging: new Set(["D"]) });
  assert.equal(nominal.mode, "nominal");
  assert.equal(nominal.ok, false);
  assert.match(nominal.note, /目安ダイヤ/);
  await assert.rejects(surviveStopover({ ticket, stop: "Z", arrive: "10:00", stayMin: 10, lodging: new Set() }), { code: "invalid_input" });
});

test("tabisaki route tokaido（ページも書く）と route survive（本物の最長片道）", async () => {
  const { runRoute, tokaidoHtml } = await import("../packages/cli/bin/route.mjs");
  const dir = mkdtempSync(path.join(tmpdir(), "tabisaki-route-"));
  const out = []; const err = [];
  const io = { stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) } };
  assert.equal(await runRoute(["tokaido", "--days=3", `--html=${path.join(dir, "t.html")}`], io), 0, err.join(""));
  assert.match(out.join(""), /東海道五十三次を3日で/);
  const html = readFileSync(path.join(dir, "t.html"), "utf8");
  assert.match(html, /default-src 'none'/);
  assert.ok(!/<script/.test(html));
  assert.equal(tokaidoHtml({ title: "<x>", days: [], historicalDays: 14, totalKm: 495, visited: 0, approximations: [] }).includes("<x>"), false);
  out.length = 0;
  const code = await runRoute(["survive", "--from=稚内", "--stop=名寄", "--arrive=10:00", "--stay=120", "--output=json"], io);
  const j = JSON.parse(out.join(""));
  assert.equal(j.ticket.from, "稚内");
  assert.equal(j.mode, "nominal");
  assert.equal(code, j.ok ? 0 : 1);
  assert.equal(await runRoute(["survive", "--stop=名寄"], io), 2);
});
