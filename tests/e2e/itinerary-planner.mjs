/**
 * 行程プランナー試作（prototypes/itinerary-planner.html）の画面テスト。
 *
 * iPad の大きさ・タッチで、追加・編集・削除、時刻の計算、並べ替え（指のドラッグも）、
 * 最適化、Googleマップのリンク、localStorage、JSON の書き出し・読み込みを確かめます。
 * ファイルを直接（file://）開くので、サーバーは要りません。外へは出ません。
 *
 *   node tests/e2e/itinerary-planner.mjs [prototypes/itinerary-planner.html] [画面写真の置き場]
 */
import fs from "node:fs";
import path from "node:path";
// CI は playwright-core、手元は playwright のどちらでも動くように
const { chromium, devices } = await import("playwright-core").catch(() => import("playwright"));
const FILE = "file://" + path.resolve(process.argv[2] || "prototypes/itinerary-planner.html");
const OUT = process.argv[3] || "";
if (OUT) fs.mkdirSync(OUT, { recursive: true });
const shot = (p, name) => OUT ? p.screenshot({ path: OUT + "/" + name }) : null;
const EXE = process.env.CHROME ?? process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ?? undefined;
const results = [];
const ok = (name, cond, info) => { results.push({ name, pass: !!cond, info }); console.log((cond ? 'PASS ' : 'FAIL ') + name + (info ? ' :: ' + info : '')); };

function hav(a, b) { const R = 6371, r = Math.PI / 180; const dl = (b.lat - a.lat) * r, dg = (b.lng - a.lng) * r; const s = Math.sin(dl / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dg / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(s)); }
function brute(pts, fixEnd) { const n = pts.length; const mid = []; for (let i = 1; i < n; i++) if (!(fixEnd && i === n - 1)) mid.push(i); let best = Infinity; const perm = (a, k) => { if (k === a.length) { const o = [0, ...a, ...(fixEnd ? [n - 1] : [])]; let s = 0; for (let i = 1; i < o.length; i++) s += hav(pts[o[i - 1]], pts[o[i]]); if (s < best) best = s; return; } for (let i = k; i < a.length; i++) { [a[k], a[i]] = [a[i], a[k]]; perm(a, k + 1); [a[k], a[i]] = [a[i], a[k]]; } }; perm(mid.slice(), 0); return best; }

(async () => {
  const browser = await chromium.launch({ executablePath: EXE });
  const ctx = await browser.newContext({ ...devices['iPad (gen 7)'], acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const requests = [];
  page.on('request', (r) => { if (!r.url().startsWith('file:') && !r.url().startsWith('blob:') && !r.url().startsWith('data:')) requests.push(r.url()); });

  await page.goto(FILE);
  ok('初回表示（空のプラン）', await page.locator('#list .empty').isVisible());

  // --- 追加（Googleマップ URL から座標を読む）
  await page.tap('#btnAdd');
  await page.fill('#sName', 'テスト駅');
  await page.fill('#sCoord', 'https://www.google.com/maps/place/X/@35.681236,139.767125,17z/data=!3m1');
  await page.locator('#sCoord').blur();
  ok('URLから緯度経度を読む', (await page.inputValue('#sCoord')) === '35.681236, 139.767125', await page.inputValue('#sCoord'));
  await page.tap('[data-stay="0"]');
  await page.tap('#btnSheetSave');
  ok('スポット追加', (await page.locator('#list .spot').count()) === 1);
  // 名前なしは弾く
  await page.tap('#btnAdd');
  await page.tap('#btnSheetSave');
  ok('名前なしは保存しない', (await page.textContent('#sheetErr')).includes('名前'));
  await page.fill('#sName', '皇居');
  await page.fill('#sCoord', '91, 10');
  await page.tap('#btnSheetSave');
  ok('範囲外の緯度は弾く', (await page.textContent('#coordErr')).includes('範囲'));
  await page.fill('#sCoord', '35.6852, 139.7528');
  await page.tap('[data-step="15"]');
  ok('＋15ボタン', (await page.inputValue('#sStay')) === '75');
  await page.fill('#sOpen', '09:00'); await page.fill('#sClose', '10:00');
  await page.tap('#btnSheetSave');
  ok('2つ目追加', (await page.locator('#list .spot').count()) === 2);
  let sch = await page.evaluate(() => window.__planner.schedule());
  // 09:00 発、テスト駅→皇居 推定、着後 75 分、10:00 閉 → 注意
  const est = Math.ceil((hav({ lat: 35.681236, lng: 139.767125 }, { lat: 35.6852, lng: 139.7528 }) * 1.3 / 4.5 * 60) / 5) * 5;
  ok('推定移動時間（徒歩・直線×1.3÷4.5km/h、5分切り上げ）', sch.legs[0].min === est && sch.legs[0].source === 'estimate', `est=${est} got=${sch.legs[0].min}`);
  ok('到着時刻 = 出発 + 移動', sch.rows[1].arrive === 540 + est);
  ok('閉まる時刻の注意', sch.rows[1].warns.length === 1, sch.rows[1].warns.join());

  // --- 区間の手入力
  await page.fill('.legMin', '25');
  await page.locator('.legMin').press('Enter');
  await page.locator('#pTitle').tap();
  sch = await page.evaluate(() => window.__planner.schedule());
  ok('区間の手入力が反映', sch.legs[0].min === 25 && sch.legs[0].source === 'manual');
  ok('手入力バッジ', await page.locator('.badge.man').isVisible());
  ok('到着 09:25', (await page.locator('.spot').nth(1).locator('.times').textContent()).includes('09:25'));
  // 出発時刻の変更で全体が動く
  await page.fill('#pStart', '23:30'); await page.locator('#pStart').dispatchEvent('change');
  const t2 = await page.locator('.spot').nth(1).locator('.times').textContent();
  ok('日付をまたぐと +1日（開くまで待ちも）', t2.includes('+1日'), t2);
  await page.fill('#pStart', '09:00'); await page.locator('#pStart').dispatchEvent('change');

  // --- 削除と元に戻す
  await page.locator('.spot').nth(1).locator('[data-act="del"]').tap();
  ok('削除', (await page.locator('#list .spot').count()) === 1);
  await page.tap('#toastUndo');
  ok('削除を元に戻す（区間の手入力も戻る）', (await page.locator('#list .spot').count()) === 2 && (await page.evaluate(() => window.__planner.schedule().legs[0].min)) === 25);

  // --- 見本で並べ替え・最適化
  await page.tap('#btnSample');
  await page.waitForTimeout(300);
  ok('見本プランに切り替え', (await page.locator('#list .spot').count()) === 6);
  const names = async () => page.$$eval('#list .spot .sname', (e) => e.map((x) => x.textContent));
  let before = await names();
  await page.locator('.spot').nth(2).locator('[data-act="up"]').tap();
  let after = await names();
  ok('↑で入れ替え', after[1] === before[2] && after[2] === before[1], after.join('/'));
  await page.locator('.spot').nth(1).locator('[data-act="down"]').tap();
  ok('↓で戻す', (await names()).join() === before.join());

  // タッチのドラッグ（CDP で本物のタッチ操作を送る）
  const cdp = await ctx.newCDPSession(page);
  await page.locator('.spot').nth(4).scrollIntoViewIfNeeded();
  const h = await page.locator('.spot').nth(4).locator('.handle').boundingBox();
  const x = h.x + h.width / 2; let y = h.y + h.height / 2;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await page.waitForTimeout(50);
  const h2 = await page.locator('.spot').nth(4).locator('.handle').boundingBox();
  ok('つかんだカードが指の下に残る', Math.abs((h2.y + h2.height / 2) - y) < 30, `ずれ ${Math.round((h2.y + h2.height / 2) - y)}px`);
  const target = await page.locator('.spot').nth(1).boundingBox();
  const ty = target.y + 5;
  for (let i = 1; i <= 15; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + (ty - y) * i / 15 }] }); await page.waitForTimeout(16); }
  await shot(page, 'drag-in-progress.png');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(200);
  after = await names();
  ok('指のドラッグで5番目を2番目へ', after[1] === before[4], after.join('/'));
  await page.tap('#btnUndo');
  ok('並べ替えを元に戻す', (await names()).join() === before.join());

  // 最適化
  const st = await page.evaluate(() => window.__planner.state());
  const p = st.plans.find((q) => q.id === st.currentId);
  const pts = p.spots.map((s) => ({ lat: s.lat, lng: s.lng }));
  const orig = pts.slice(1).reduce((a, q, i) => a + hav(pts[i], q), 0);
  const best = brute(pts, false);
  await page.tap('#btnOptimize2');
  const res = await page.textContent('#optResult');
  const st2 = await page.evaluate(() => window.__planner.state());
  const p2 = st2.plans.find((q) => q.id === st2.currentId);
  const got = p2.spots.slice(1).reduce((a, q, i) => a + hav(p2.spots[i], q), 0);
  ok('最適化：先頭は固定', p2.spots[0].name === '京都駅');
  ok('最適化：全通りの最短と一致', Math.abs(got - best) < 1e-6, `元 ${orig.toFixed(2)}km → ${got.toFixed(2)}km（最短 ${best.toFixed(2)}km） / ${res}`);
  ok('最適化後の順', true, (await names()).join(' → '));
  // 最後も固定
  await page.tap('#btnUndo');
  await page.locator('#optFixEnd').check();
  await page.tap('#btnOptimize');
  const p3 = (await page.evaluate(() => { const s = window.__planner.state(); return s.plans.find((q) => q.id === s.currentId); }));
  const got3 = p3.spots.slice(1).reduce((a, q, i) => a + hav(p3.spots[i], q), 0);
  ok('最後も固定の最適化', p3.spots[5].name === '八坂神社' && Math.abs(got3 - brute(pts, true)) < 1e-6, (await names()).join(' → '));
  await page.locator('#optFixEnd').uncheck();
  // 2-opt 経路（12地点）が全通りに近いか
  const big = await page.evaluate(() => { const pts = []; let s = 7; const r = () => (s = (s * 16807) % 2147483647) / 2147483647; for (let i = 0; i < 12; i++) pts.push({ lat: 35 + r() * 0.1, lng: 135.7 + r() * 0.1 }); const o = window.__planner.optimizeOrder(pts, false); return { pts, o }; });
  const bigBest = brute(big.pts, false);
  ok('12地点（近い順＋2-opt）は近似', big.o.method.includes('2-opt') && big.o.after <= big.o.before, `近似 ${big.o.after.toFixed(3)}km / 最短 ${bigBest.toFixed(3)}km（+${((big.o.after / bigBest - 1) * 100).toFixed(1)}%）`);

  // 緯度経度なしだと最適化しない
  // --- Google マップのリンク
  const mode = await page.inputValue('#pMode');
  ok('見本は公共交通なので全体リンクなし', mode === 'transit' && (await page.locator('#mapLinks a').count()) === 0);
  await page.selectOption('#pMode', 'driving');
  let links = await page.$$eval('#mapLinks a', (a) => a.map((x) => x.href));
  ok('経由地3か所ごとに分割（6か所→2本）', links.length === 2, links.length + '本');
  const u = new URL(links[0]);
  ok('リンクの形式', u.origin + u.pathname === 'https://www.google.com/maps/dir/' && u.searchParams.get('api') === '1' && u.searchParams.get('travelmode') === 'driving' && u.searchParams.get('waypoints').split('|').length === 3, links[0]);
  const u2 = new URL(links[1]);
  ok('2本目は1本目の終点から始まる', u2.searchParams.get('origin') === u.searchParams.get('destination'));
  await page.selectOption('#wpLimit', '9');
  links = await page.$$eval('#mapLinks a', (a) => a.map((x) => x.href));
  ok('9か所設定なら1本', links.length === 1);
  const legHref = await page.locator('.leg a').first().getAttribute('href');
  ok('区間ごとのリンク', /maps\/dir\/\?api=1&origin=/.test(legHref) && !legHref.includes('waypoints'), legHref);
  // 区間の手段を変えると区間リンクの手段が変わる
  await page.locator('.legMode').first().selectOption('walking');
  ok('区間の手段の上書き', (await page.locator('.leg a').first().getAttribute('href')).includes('travelmode=walking'));

  // --- 保存（再読み込み）
  const beforeReload = await names();
  await page.reload();
  ok('再読み込み後も残る（localStorage）', (await names()).join() === beforeReload.join() && (await page.locator('#planSelect option').count()) === 2);
  ok('区間の手段の上書きも残る', (await page.locator('.leg a').first().getAttribute('href')).includes('travelmode=walking'));

  // --- 書き出し
  const [dl] = await Promise.all([page.waitForEvent('download'), page.tap('#btnExportAll')]);
  const fpath = path.join(fs.mkdtempSync('/tmp/planner-'), 'export.json'); await dl.saveAs(fpath);
  const exported = JSON.parse(fs.readFileSync(fpath, 'utf8'));
  ok('書き出し（ダウンロード）', exported.app === 'tabisaki-itinerary' && exported.plans.length === 2, dl.suggestedFilename());
  ok('書き出した中身が欄にも出る', (await page.inputValue('#jsonBox')).includes('"tabisaki-itinerary"'));

  // --- 読み込み（ファイル）
  await page.setInputFiles('#fileImport', fpath);
  await page.waitForTimeout(200);
  ok('ファイルから読み込み（追加される）', (await page.locator('#planSelect option').count()) === 4, await page.textContent('#dataMsg'));
  const sNow = await page.evaluate(() => window.__planner.state());
  const imported = sNow.plans.find((q) => q.id === sNow.currentId);
  const legKeysOk = Object.keys(imported.legs).every((k) => k.split('>').every((id) => imported.spots.some((s) => s.id === id)));
  ok('読み込み時に id を付け直し、区間の値も引き継ぐ', legKeysOk && Object.keys(imported.legs).length >= 1 && sNow.plans.filter((q) => q.id === imported.id).length === 1);

  // --- 読み込み（貼り付け・壊れた/悪意ある中身）
  await page.fill('#jsonBox', '{ broken');
  await page.tap('#btnImportText');
  ok('壊れた JSON はエラー表示', (await page.textContent('#dataMsg')).includes('読めませんでした'));
  const evil = { app: 'tabisaki-itinerary', plans: [{ title: '<img src=x onerror=window.__pwned=1>', start: '25:99', mode: 'rocket', spots: [{ name: '<script>window.__pwned=1</script>', lat: 'abc', stay: 99999 }, { name: '' }, { name: 'OK', lat: 35, lng: 135, stay: -5, open: '7:00' }], legs: { 'x>y': { min: 5 } } }] };
  await page.fill('#jsonBox', JSON.stringify(evil));
  await page.tap('#btnImportText');
  const pw = await page.evaluate(() => window.__pwned);
  const s5 = await page.evaluate(() => { const s = window.__planner.state(); return s.plans.find((q) => q.id === s.currentId); });
  ok('悪意ある中身でもスクリプトは動かない（文字として表示）', pw === undefined && (await page.locator('.sname').first().textContent()).startsWith('<script>'));
  ok('不正な値は直す（時刻・手段・滞在・座標・空の名前）', s5.start === '09:00' && s5.mode === 'walking' && s5.spots.length === 2 && s5.spots[0].stay === 1440 && s5.spots[0].lat === null && s5.spots[1].stay === 0 && s5.spots[1].open === '', JSON.stringify(s5.spots.map((s) => [s.stay, s.lat, s.open])) + ' / ' + await page.textContent('#dataMsg'));
  // 緯度経度なしがあると最適化を断る
  await page.tap('#btnAdd'); await page.fill('#sName', 'C'); await page.fill('#sCoord', '35.1,135.1'); await page.tap('#btnSheetSave');
  await page.tap('#btnOptimize');
  ok('緯度経度なしがあると最適化しない', (await page.textContent('#optResult')).includes('緯度経度が無い'));

  // --- 外への通信なし
  ok('外部への通信なし（リンクを開く以外）', requests.length === 0, requests.join(','));

  // --- タッチの大きさ（iPad 縦）
  await page.selectOption('#planSelect', { index: 1 });
  await page.waitForTimeout(100);
  const small = await page.evaluate(() => {
    const bad = [];
    for (const e of document.querySelectorAll('button, a, input, select, textarea, label.btn, .handle')) {
      if (e.id === 'fileImport') continue;
      const r = e.getBoundingClientRect(); if (!r.width || !r.height) continue;
      if (e.type === 'checkbox') { const lab = e.closest('label').getBoundingClientRect(); if (lab.height < 44) bad.push('checkbox-label ' + lab.height); continue; }
      if (r.height < 44 || r.width < 44) bad.push(`${e.tagName}#${e.id || ''}.${e.className} ${Math.round(r.width)}x${Math.round(r.height)} "${(e.textContent || '').trim().slice(0, 12)}"`);
    }
    return bad;
  });
  ok('押せる所はすべて 44×44px 以上（表示中のもの）', small.length === 0, small.slice(0, 8).join(' | '));
  const sheetSmall = await (async () => { await page.tap('#btnAdd'); const r = await page.evaluate(() => [...document.querySelectorAll('#sheet button, #sheet input, #sheet textarea')].map((e) => e.getBoundingClientRect()).filter((r) => r.height < 40 || r.width < 40).length); await page.tap('#btnSheetCancel'); return r; })();
  ok('編集シートの部品は 40px 以上（候補チップ 40px、他は 48px）', sheetSmall === 0);
  const hscroll = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
  ok('横にはみ出さない（iPad 縦）', !hscroll);

  await shot(page, 'ipad-portrait-top.png');
  await page.locator('#h-list').scrollIntoViewIfNeeded();
  await shot(page, 'ipad-portrait-list.png');
  await page.tap('[data-act="edit"]');
  await shot(page, 'ipad-portrait-sheet.png');
  await page.tap('#btnSheetCancel');

  ok('JS エラーなし', errors.length === 0, errors.join(' | '));

  // --- 横向き・暗い配色・電話幅
  const ctx2 = await browser.newContext({ ...devices['iPad (gen 7) landscape'], colorScheme: 'dark' });
  const pg2 = await ctx2.newPage();
  await pg2.goto(FILE);
  await pg2.tap('#btnSample');
  await pg2.waitForTimeout(400);
  await pg2.evaluate(() => window.scrollTo(0, 0));
  await shot(pg2, 'ipad-landscape-dark.png');
  ok('横向きで横にはみ出さない', !(await pg2.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)));
  const ctx3 = await browser.newContext({ ...devices['iPhone 13'] });
  const pg3 = await ctx3.newPage(); await pg3.goto(FILE); await pg3.tap('#btnSample'); await pg3.waitForTimeout(400);
  ok('電話幅でも横にはみ出さない', !(await pg3.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)));
  await pg3.locator('#h-list').scrollIntoViewIfNeeded();
  await shot(pg3, 'phone-list.png');

  // localStorage が使えないとき
  const ctx4 = await browser.newContext();
  await ctx4.addInitScript(() => { Object.defineProperty(window, 'localStorage', { get() { throw new Error('denied'); } }); });
  const pg4 = await ctx4.newPage(); const e4 = []; pg4.on('pageerror', (e) => e4.push(String(e)));
  await pg4.goto(FILE);
  await pg4.click('#btnSample');
  ok('保存できない環境でも動き、注意を出す', e4.length === 0 && (await pg4.textContent('#saveState')).includes('保存できませんでした') && (await pg4.locator('#list .spot').count()) === 6, e4.join());

  await browser.close();
  const failed = results.filter((r) => !r.pass);
  if (OUT) fs.writeFileSync(OUT + '/results.json', JSON.stringify(results, null, 2));
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
