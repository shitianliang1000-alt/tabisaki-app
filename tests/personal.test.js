// #356 自分用の記録（タグ・評価・メモ・行った・行きたい）。
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as P from "../packages/core/personal.mjs";
import { main } from "../packages/cli/bin/personal.mjs";

const NOW = new Date("2026-12-14T03:00:00Z"); // 日本時間 12:00
const spot = { id: "kyoto-higashiyama-1", name: "清水寺" };

test("タグは形をそろえ、重ねず、空になれば消える", () => {
  const d = P.emptyPersonal();
  P.addTags(d, spot, ["#紅葉", "紅葉", "　また行く "]);
  assert.deepEqual(d.spots[spot.id].tags, ["また行く", "紅葉"]);
  P.removeTags(d, spot, ["紅葉", "また行く"]);
  assert.equal(d.spots[spot.id], undefined);
  assert.throws(() => P.normalizeTag("a,b"), /使えません/);
});

test("評価は 1〜5、メモは消せる", () => {
  const d = P.emptyPersonal();
  P.setRating(d, spot, 5, { now: NOW });
  assert.equal(d.spots[spot.id].rating.value, 5);
  assert.throws(() => P.setRating(d, spot, 0, { now: NOW }), /1〜5/);
  P.setMemo(d, spot, "舞台から", { now: NOW });
  P.setRating(d, spot, null);
  P.setMemo(d, spot, null);
  assert.equal(d.spots[spot.id], undefined);
});

test("行った記録: 日本時間の今日が既定、先の日は断る、同じ日はまとめ、行きたいから外す", () => {
  const d = P.emptyPersonal();
  P.setWish(d, spot, true, { now: NOW });
  P.addVisit(d, spot, { now: new Date("2026-12-13T16:00:00Z") }); // 日本時間では 12/14 1時
  assert.deepEqual(d.spots[spot.id].visits.map((v) => v.date), ["2026-12-14"]);
  assert.equal(d.spots[spot.id].wishlist, undefined);
  P.addVisit(d, spot, { date: "2026-12-14", note: "2回目", now: NOW });
  assert.equal(d.spots[spot.id].visits.length, 1);
  assert.throws(() => P.addVisit(d, spot, { date: "2026-12-15", now: NOW }), /まだ来ていない/);
  assert.equal(P.search(d, { visited: true, year: 2026 }).length, 1);
  assert.equal(P.search(d, { visited: true, year: 2025 }).length, 0);
});

test("保存は 0600 で、前のファイルを5つまで控える。取り込みは足し合わせる", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "tabisaki-personal-"));
  const file = path.join(dir, "personal.json");
  const backups = path.join(dir, "backups");
  const d = P.emptyPersonal();
  for (let i = 0; i < 8; i++) {
    P.addTags(d, spot, [`t${i}`]);
    await P.savePersonal(d, file, { backups, now: new Date(NOW.getTime() + i * 1000) });
  }
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(readdirSync(backups).length, 5);
  const back = await P.loadPersonal(file);
  assert.equal(back.spots[spot.id].tags.length, 8);
  const other = P.emptyPersonal();
  P.addTags(other, spot, ["別端末"]);
  P.addVisit(other, { id: "x-1", name: "どこか" }, { date: "2026-01-02", now: NOW });
  P.mergePersonal(back, other);
  assert.ok(back.spots[spot.id].tags.includes("別端末"));
  assert.equal(back.spots["x-1"].visits[0].date, "2026-01-02");
  assert.deepEqual(await P.loadPersonal(path.join(dir, "none.json")), P.emptyPersonal());
});

test("リンクや __proto__ 入りのファイルは読まない・使わない", async () => {
  const { symlinkSync, writeFileSync } = await import("node:fs");
  const dir = mkdtempSync(path.join(tmpdir(), "tabisaki-personal-bad-"));
  writeFileSync(path.join(dir, "real.json"), JSON.stringify(P.emptyPersonal()));
  symlinkSync(path.join(dir, "real.json"), path.join(dir, "link.json"));
  await assert.rejects(P.loadPersonal(path.join(dir, "link.json")), /リンク/);
  writeFileSync(path.join(dir, "proto.json"), '{"schema":"tabisaki.personal/1","spots":{"__proto__":{"tags":["x"]},"a":{"tags":["y"]}}}');
  const d = await P.loadPersonal(path.join(dir, "proto.json"));
  assert.deepEqual(Object.keys(d.spots), ["a"]);
  assert.equal({}.tags, undefined);
});

test("CSV は式の頭を無害にする", () => {
  const d = P.emptyPersonal();
  P.setMemo(d, spot, "=HYPERLINK(\"x\")", { now: NOW });
  const csv = P.exportPersonal(d, "csv");
  assert.match(csv, /'=HYPERLINK/);
  assert.ok(csv.startsWith("﻿"));
});

function io() {
  let out = ""; let err = "";
  return { stdout: { write: (s) => { out += s; } }, stderr: { write: (s) => { err += s; } }, get out() { return out; }, get err() { return err; } };
}

test("CLI: 自分の記録は TABISAKI_HOME にだけ書き、収録（kb/）には混ぜない", async () => {
  const home = mkdtempSync(path.join(tmpdir(), "tabisaki-personal-cli-"));
  const env = { TABISAKI_HOME: home, TABISAKI_TODAY: "2026-12-14" };
  const kbBefore = readFileSync("kb/index.json", "utf8");
  let s = io();
  assert.equal(await main(["tag", "add", "kyoto-higashiyama-1", "紅葉"], { ...s, env }), 0);
  assert.match(s.out, /#紅葉/);
  s = io();
  assert.equal(await main(["visited", "kyoto-higashiyama-1"], { ...s, env }), 0);
  assert.match(s.out, /2026-12-14/);
  s = io();
  assert.equal(await main(["rate", "kyoto-higashiyama-1", "9"], { ...s, env }), 2);
  assert.match(s.err, /1〜5/);
  s = io();
  assert.equal(await main(["mine", "--output=json"], { ...s, env }), 0);
  const rows = JSON.parse(s.out);
  assert.equal(rows[0].id, "kyoto-higashiyama-1");
  assert.deepEqual(rows[0].visits.map((v) => v.date), ["2026-12-14"]);
  assert.equal(readFileSync("kb/index.json", "utf8"), kbBefore);
  assert.deepEqual(readdirSync(home).sort(), ["personal-backups", "personal.json"]);
});
