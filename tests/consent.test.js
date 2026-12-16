// #446 位置情報の同意と、履歴を3か月で消すこと。
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { askLocationConsent, CONSENT_KEY, CONSENT_TEXT, CONSENT_VERSION, hasLocationConsent,
  saveLocationConsent, withdrawLocationConsent } from "../js/consent.js";
import { addHistory, isExpired, loadHistory, RETAIN_DAYS } from "../js/history.js";

function mem() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
}

function fakeDialog(answer) {
  const listeners = {};
  const btn = (id) => ({ addEventListener: (_, f) => { listeners[id] = f; }, removeEventListener: () => {} });
  const d = {
    open: false, text: { textContent: "" },
    querySelector: (sel) => (sel === "#location-consent-text" ? d.text : btn(sel)),
    addEventListener: () => {}, removeEventListener: () => {},
    showModal() { d.open = true; d.shown = (d.shown ?? 0) + 1; queueMicrotask(() => listeners[answer]?.()); },
    close() { d.open = false; },
  };
  return d;
}

test("同意は版と日時だけを覚え、版が上がれば聞き直す。取り消せる", () => {
  const s = mem();
  assert.equal(hasLocationConsent(s), false);
  saveLocationConsent(s, new Date("2026-12-14T00:00:00Z"));
  assert.equal(hasLocationConsent(s), true);
  assert.deepEqual(JSON.parse(s.getItem(CONSENT_KEY)), { v: CONSENT_VERSION, at: "2026-12-14T00:00:00.000Z" });
  s.setItem(CONSENT_KEY, JSON.stringify({ v: CONSENT_VERSION - 1, at: "x" }));
  assert.equal(hasLocationConsent(s), false);
  saveLocationConsent(s);
  withdrawLocationConsent(s);
  assert.equal(hasLocationConsent(s), false);
  s.setItem(CONSENT_KEY, "{壊れた");
  assert.equal(hasLocationConsent(s), false);
});

test("まだなら文を見せて聞く。「使わない」なら覚えない。同意済みなら聞かない", async () => {
  const s = mem();
  const no = fakeDialog("#location-consent-no");
  assert.equal(await askLocationConsent({ storage: s, dialog: no }), false);
  assert.equal(no.text.textContent, CONSENT_TEXT);
  assert.equal(hasLocationConsent(s), false);
  const yes = fakeDialog("#location-consent-yes");
  assert.equal(await askLocationConsent({ storage: s, dialog: yes }), true);
  assert.equal(hasLocationConsent(s), true);
  const again = fakeDialog("#location-consent-no");
  assert.equal(await askLocationConsent({ storage: s, dialog: again }), true);
  assert.equal(again.shown, undefined);
  assert.equal(await askLocationConsent({ storage: mem(), dialog: null }), false);
  assert.match(CONSENT_TEXT, /どこにも送らず、保存もしません/);
});

test(`作ってから ${RETAIN_DAYS} 日を過ぎた旅程は、読むときに端末からも消える`, () => {
  const s = mem();
  const now = new Date("2026-12-14T00:00:00Z");
  const old = new Date(now.getTime() - (RETAIN_DAYS + 1) * 86400000);
  addHistory({ title: "古い旅", when: "a", state: { note: "古い" } }, s, old);
  const [first] = JSON.parse(s.getItem("tabisaki.history"));
  s.setItem("tabisaki.history", JSON.stringify([{ ...first, id: "new", title: "新しい旅", savedAt: now.getTime() }, first]));
  const got = loadHistory(s, now);
  assert.deepEqual(got.map((x) => x.title), ["新しい旅"]);
  assert.equal(JSON.parse(s.getItem("tabisaki.history")).length, 1);
  assert.equal(isExpired({ title: "x" }, now), false);
});

test("位置は、同意を確かめてから取りにいく", () => {
  const app = readFileSync("js/app.js", "utf8");
  const ask = app.indexOf("askLocationConsent({ dialog");
  assert.ok(ask > 0 && ask < app.indexOf("navigator.geolocation.getCurrentPosition"));
  const watch = app.indexOf("state.today.watch = watchArrival(");
  assert.ok(app.lastIndexOf("askLocationConsent", watch) > app.indexOf("onWatchArrival"));
  assert.match(readFileSync("index.html", "utf8"), /id="location-consent"/);
});
