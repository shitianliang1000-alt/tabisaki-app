// 2026-11-24: ブラウザで使う Web 版をやめ、公開サイトは旅さき（端末版・アプリ版）の紹介ページになりました。
// 前にホーム画面へ置いた人が開いたときに、迷わず紹介ページへ着くかを PHP 版で確かめます。
//
//   1. /landing（前のトップ）を開くと、トップ（紹介ページ）に着き、「入れかた」（#get）がある
//   1b. 共有のリンク（/app#t=…・/#t=…・/app?p=…）は /trip で読める（#514）
//   2. 前の Web 版の Service Worker が残っている人の代わりに /sw.js を入れてみる
//      → 自分で外れ、保存（Cache Storage）も消える
//
// 使いかた:
//   sh tools/build_php.sh .php-site
//   php -S 127.0.0.1:8090 -t .php-site tools/php_router.php &
//   BASE_URL=http://127.0.0.1:8090 node tests/e2e/retired-webapp.mjs

import { chromium } from "playwright-core";
import { packTrip } from "../../js/snapshot.js";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:8090";
const EXE = process.env.CHROME
  ?? process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
  ?? undefined;

const browser = await chromium.launch({ executablePath: EXE, args: ["--no-sandbox"] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
await ctx.route((u) => u.origin !== new URL(BASE).origin, (r) => r.abort("connectionrefused"));

let failed = 0;
const fail = (msg) => { failed++; console.log(`  ✗ ${msg}`); };
const ok = (msg) => console.log(`  ✓ ${msg}`);
const within = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r("timeout"), ms))]);

console.log(`旅さき — やめた Web 版の入口（${BASE}）\n`);

try {
  const page = await ctx.newPage();
  const errs = [];
  page.on("pageerror", (e) => errs.push(e.message));

  // 1. 前のトップ（/landing）→ トップ
  const res = await page.goto(`${BASE}/landing`, { waitUntil: "load" });
  const path = new URL(page.url()).pathname;
  if (!res || !res.ok()) fail(`/landing を開くと ${res?.status() ?? "応答なし"}`);
  else if (path !== "/") fail(`/landing がトップへ移りません（${page.url()}）`);
  else ok("/landing はトップ（紹介ページ）へ移る");
  if (await page.$("#get")) ok("「入れかた」（#get）がある");
  else fail("紹介ページに #get がありません");
  if (await page.$('a[href*="/app"], a[href="app"], a[href^="app?"]')) fail("紹介ページに Web 版へのリンクが残っています");

  // 1b. 共有のリンクは、アプリが無くても読める /trip へ（#514）
  const code = await packTrip({ title: "鎌倉で寺と海", itin: { title: "鎌倉で寺と海", days: [{ date: "2026-12-19T00:00:00+09:00",
    items: [{ kind: "spot", title: "鶴岡八幡宮", start: "2026-12-19T10:10:00+09:00", end: "2026-12-19T11:00:00+09:00" }] }] } });
  for (const start of [`/app#t=${code}`, `/#t=${code}`]) {
    await page.goto(`${BASE}${start}`, { waitUntil: "load" });
    await page.waitForFunction(() => document.querySelector(".trip-what"), null, { timeout: 10_000 }).catch(() => {});
    const u = new URL(page.url());
    const what = await page.$eval(".trip-what", (e) => e.textContent).catch(() => "");
    if (u.pathname.replace(/\.html$/, "") === "/trip" && what === "鶴岡八幡宮") ok(`${start.slice(0, 8)}… の旅程は /trip で読める`);
    else fail(`${start.slice(0, 8)}… が読めません（${page.url().slice(0, 80)}・${what}）`);
  }
  const p = Buffer.from(JSON.stringify({ note: "温泉と海", from: "東京駅" })).toString("base64url");
  await page.goto(`${BASE}/app?p=${p}`, { waitUntil: "load" });
  await page.waitForFunction(() => document.querySelector(".trip-cond"), null, { timeout: 10_000 }).catch(() => {});
  if ((await page.$eval(".trip-cond", (e) => e.textContent).catch(() => "")).includes("温泉と海")) ok("/app?p=… の条件は /trip で読める");
  else fail(`/app?p=… の条件が読めません（${page.url()}）`);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  if (wide > 1) fail(`/trip が横にはみ出します（${wide}px）`); else ok("/trip は 390px の幅に収まる");
  await page.goto(`${BASE}/`, { waitUntil: "load" });

  // 2. 前の Service Worker の代わりに /sw.js を入れる → 自分で外れて、保存も消える
  await page.evaluate(async () => {
    const c = await caches.open("tabisaki-old-shell");
    await c.put(new Request("/old"), new Response("old"));
  });
  const result = await within(page.evaluate(async () => {
    await navigator.serviceWorker.register("/sw.js");
    for (let i = 0; i < 100; i++) {
      const regs = await navigator.serviceWorker.getRegistrations();
      const keys = await caches.keys();
      if (regs.length === 0 && keys.length === 0) return "gone";
      await new Promise((r) => setTimeout(r, 100));
    }
    const regs = await navigator.serviceWorker.getRegistrations();
    return `regs=${regs.length} caches=${(await caches.keys()).join(",")}`;
  }).catch((e) => `error: ${e.message}`), 20_000);
  if (result === "gone") ok("前の Service Worker は自分で外れ、保存も消える");
  else fail(`Service Worker が外れません（${result}）`);

  // 読み直しのあとも紹介ページ
  await page.waitForLoadState("load");
  if (errs.length) fail(`例外: ${errs.join(" / ")}`);
} finally {
  await browser.close();
}

console.log(failed ? `\n${failed} 件 失敗` : "\nすべて通りました");
process.exit(failed ? 1 : 0);
