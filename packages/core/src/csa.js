// 接続スキャン（Connection Scan Algorithm, CSA）による、時刻表の上の到達判定。
//
// 「この駅で2時間途中下車したら、1日3本しかない次の列車に乗り継いで、その日のうちに
// 宿のある町まで生還できるか」を、時刻表から厳密に判定します（docs/survival-journeys.md）。
//
// 接続（connection）は「便 trip が、駅 from を dep に出て、駅 to に arr に着く」の1区間です。
// 出発時刻の順に並べた接続を1回なめるだけで、全部の駅の最早到着時刻が出ます（O(接続数)）。
// 同じ便に乗り続けるときは乗り換えの時間を要らず、別の便へは transferMin を空けます。
//
// 時刻はその日の0時からの分（24時を越えてもよい）で持ちます。

/**
 * @typedef {{trip: string, from: string, to: string, dep: number, arr: number}} Connection
 */

/** 便ごとの停車の並び（[{stop, arr, dep}]）から、接続を作って出発順に並べます。 */
export function connectionsFromTrips(trips) {
  const out = [];
  for (const t of trips) {
    for (let i = 0; i + 1 < t.stops.length; i++) {
      const a = t.stops[i]; const b = t.stops[i + 1];
      const dep = a.dep ?? a.arr; const arr = b.arr ?? b.dep;
      if (!Number.isFinite(dep) || !Number.isFinite(arr) || arr < dep) continue;
      out.push({ trip: t.id, from: a.stop, to: b.stop, dep, arr });
    }
  }
  return out.sort((x, y) => x.dep - y.dep || x.arr - y.arr);
}

/**
 * 最早到着時刻（CSA）。
 * @param {Connection[]} connections 出発順に並んだ接続
 * @param {string} source
 * @param {number} departMin 出発できるいちばん早い時刻（分）
 * @param {{transferMin?: number, until?: number}} [opts]
 * @returns {{arrival: Map<string, number>, via: Map<string, Connection>}}
 */
export function earliestArrival(connections, source, departMin, { transferMin = 3, until = Infinity } = {}) {
  const arrival = new Map([[source, departMin]]);
  const via = new Map();
  const onTrip = new Set();
  for (const c of connections) {
    if (c.dep > until) break;
    const reached = arrival.get(c.from);
    // 同じ便に乗っていれば乗り換えの時間なしで続けられる。駅に着いた便から別の便へは transferMin。
    const boardable = onTrip.has(c.trip)
      || (reached !== undefined && c.dep >= reached + (c.from === source && reached === departMin ? 0 : transferMin));
    if (!boardable) continue;
    onTrip.add(c.trip);
    if (c.arr < (arrival.get(c.to) ?? Infinity)) {
      arrival.set(c.to, c.arr);
      via.set(c.to, c);
    }
  }
  return { arrival, via };
}

/** via をたどって、乗る区間の並びに戻します（同じ便は1区間にまとめます）。 */
export function journeyTo(via, source, target) {
  const legs = [];
  let at = target;
  let guard = 0;
  while (at !== source && via.has(at) && guard++ < 100000) {
    const c = via.get(at);
    const last = legs[0];
    if (last && last.trip === c.trip) { last.from = c.from; last.dep = c.dep; } else legs.unshift({ ...c });
    at = c.from;
  }
  return at === source ? legs : null;
}

/**
 * 途中下車して滞在したあと、その日のうちに宿のある駅へ「生還」できるか。
 * @param {object} req
 * @param {Connection[]} req.connections
 * @param {string} req.stop 途中下車する駅
 * @param {number} req.arriveMin その駅に着く時刻（分）
 * @param {number} req.stayMin 滞在（分）
 * @param {Iterable<string>} req.lodging 泊まれる駅
 * @param {number} [req.deadlineMin=24*60] その日のうちに着く期限
 * @returns {{ok:boolean, departMin:number, reach:{stop:string, arr:number}|null, legs:object[]|null, reachable:number}}
 */
export function survive({ connections, stop, arriveMin, stayMin, lodging, deadlineMin = 24 * 60, transferMin = 3 }) {
  const departMin = arriveMin + stayMin;
  const { arrival, via } = earliestArrival(connections, stop, departMin, { transferMin, until: deadlineMin });
  const targets = new Set(lodging);
  let best = null;
  for (const [s, t] of arrival) {
    if (s === stop || !targets.has(s) || t > deadlineMin) continue;
    if (!best || t < best.arr) best = { stop: s, arr: t };
  }
  // 途中下車した駅そのものに泊まれるなら、それも生還です。
  if (targets.has(stop) && departMin <= deadlineMin && (!best || departMin < best.arr)) best = { stop, arr: departMin };
  return { ok: Boolean(best), departMin, reach: best, legs: best && best.stop !== stop ? journeyTo(via, stop, best.stop) : [], reachable: arrival.size - 1 };
}

/**
 * 「最大でどれだけ滞在できるか」（生還できるいちばん長い滞在、分）。二分探索。
 * 生還できなければ null。
 */
export function maxStay(req, { hi = 12 * 60 } = {}) {
  if (!survive({ ...req, stayMin: 0 }).ok) return null;
  let lo = 0; let up = hi;
  if (survive({ ...req, stayMin: up }).ok) return up;
  while (up - lo > 1) {
    const m = Math.floor((lo + up) / 2);
    if (survive({ ...req, stayMin: m }).ok) lo = m; else up = m;
  }
  return lo;
}

// --- GTFS（GTFS-JP）の読み込み -------------------------------------------------

/** "HH:MM:SS"（24時を越えてよい）→ 分。 */
export function gtfsTime(s) {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(s ?? "").trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) + Number(m[3] ?? 0) / 60 : null;
}

/** 素朴な CSV の1行（"…" と、その中の "" に対応）。 */
export function csvRow(line) {
  const out = []; let cur = ""; let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch;
    } else if (ch === '"') q = true; else if (ch === ",") { out.push(cur); cur = ""; } else cur += ch;
  }
  out.push(cur);
  return out;
}

/** CSV の文字列 → オブジェクトの配列（BOM を取り、空行は捨てます）。 */
export function parseCsv(text) {
  const lines = String(text).replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim() !== "");
  if (!lines.length) return [];
  const head = csvRow(lines[0]).map((h) => h.trim());
  return lines.slice(1).map((l) => { const r = csvRow(l); return Object.fromEntries(head.map((h, i) => [h, r[i]?.trim() ?? ""])); });
}

/** その日に走る service_id（calendar.txt と calendar_dates.txt）。 */
export function servicesOn(calendar, calendarDates, ymd) {
  const ok = new Set();
  const d = new Date(`${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}T12:00:00Z`);
  const dow = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"][d.getUTCDay()];
  for (const c of calendar ?? []) if (c[dow] === "1" && c.start_date <= ymd && ymd <= c.end_date) ok.add(c.service_id);
  for (const x of calendarDates ?? []) {
    if (x.date !== ymd) continue;
    if (x.exception_type === "1") ok.add(x.service_id);
    if (x.exception_type === "2") ok.delete(x.service_id);
  }
  return ok;
}

/**
 * GTFS の表（stops・trips・stop_times・calendar・calendar_dates）から、その日の接続を作ります。
 * 駅は名前（stop_name）でまとめます（同じ駅の別ののりばを1つに）。
 */
export function connectionsFromGtfs({ stops, trips, stopTimes, calendar = [], calendarDates = [] }, ymd) {
  const name = new Map(stops.map((s) => [s.stop_id, s.stop_name]));
  const parent = new Map(stops.filter((s) => s.parent_station).map((s) => [s.stop_id, s.parent_station]));
  const stopName = (id) => name.get(parent.get(id) ?? id) ?? name.get(id) ?? id;
  const running = servicesOn(calendar, calendarDates, ymd);
  const tripOk = new Set(trips.filter((t) => running.has(t.service_id)).map((t) => t.trip_id));
  const byTrip = new Map();
  for (const st of stopTimes) {
    if (!tripOk.has(st.trip_id)) continue;
    const list = byTrip.get(st.trip_id) ?? [];
    list.push(st);
    byTrip.set(st.trip_id, list);
  }
  const list = [];
  for (const [id, sts] of byTrip) {
    sts.sort((a, b) => Number(a.stop_sequence) - Number(b.stop_sequence));
    list.push({ id, stops: sts.map((s) => ({ stop: stopName(s.stop_id), arr: gtfsTime(s.arrival_time), dep: gtfsTime(s.departure_time) })) });
  }
  return connectionsFromTrips(list);
}
