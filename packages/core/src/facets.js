// スポットの属性タグを8つの軸（ファセット）に分けて持つしくみ。#424
//
//   activity   何をするか     （参拝・歩く・湯に浸かる・見学…）
//   atmosphere どんな場所か   （自然・歴史・海・街・芸術・眺め）
//   time       いつ行くと良いか（朝・夕方・夜・春夏秋冬）
//   transport  どう行くか     （車が向く）
//   audience   誰と行くか     （子ども・ふたり・年配・ひとり・車いす）
//   physical   体の負担       （楽・ふつう・きつい）
//   pricing    お金           （無料・有料）
//   special    特別なもの     （世界遺産・国宝・重要文化財・国立公園・定番）
//
// どれも収録にある手がかり（分類・名前・説明文・知名度・料金・OpenStreetMap の osmInfo）
// からのルールでの見立てです。tags.js の細かいタグ（紅葉・夜景…）と spotProfile を土台にしています。
// physical はどのスポットにも1つ付くので、全スポットに少なくとも1つのタグが付きます。
// 何も手がかりが無いときの activity は「見物（sightseeing）」で、見立てが弱い印でもあります
// （tools/tag_report.mjs が数えます。誤りの傾向は docs/tags.md）。

import { spotTags, spotProfile } from "./tags.js";

/** 軸ごとの値（id → 日本語の名前）。並びは出す順です。 */
export const FACETS = {
  activity: {
    label: "すること",
    values: {
      worship: "参拝", stroll: "散策", hiking: "歩く・登る", bathing: "湯に浸かる",
      viewing: "見学・鑑賞", eating_shopping: "食べる・買う", play: "遊ぶ・体験",
      swimming: "泳ぐ", skiing: "滑る", sightseeing: "見物",
    },
  },
  atmosphere: {
    label: "場所の性格",
    values: { nature: "自然", history: "歴史", sea: "海", urban: "街", art: "芸術", scenic: "眺め" },
  },
  time: {
    label: "時間帯・季節",
    values: {
      morning: "朝", sunset: "夕方", night: "夜",
      spring: "春", summer: "夏", autumn: "秋", winter: "冬",
    },
  },
  transport: { label: "行きかた", values: { car: "車が向く", ropeway: "乗り物で上がる" } },
  audience: {
    label: "誰と",
    values: { kids: "子どもと", couple: "ふたりで", elderly: "年配の人と", solo: "ひとりで", wheelchair: "車いす可" },
  },
  physical: { label: "体の負担", values: { easy: "楽", moderate: "ふつう", hard: "きつい" } },
  pricing: { label: "料金", values: { free: "無料", paid: "有料" } },
  special: {
    label: "特別",
    values: {
      world_heritage: "世界遺産", national_treasure: "国宝", cultural_property: "重要文化財",
      national_park: "国立・国定公園", famous: "定番",
    },
  },
};

export const FACET_NAMES = Object.keys(FACETS);

// 分類 → [activity, atmosphere]。null はその軸を分類からは決めない。
const BY_CATEGORY = {
  寺院: ["worship", "history"], 神社: ["worship", "history"], 教会: ["worship", "history"],
  城: ["viewing", "history"], 史跡: ["stroll", "history"], 町並み: ["stroll", "history"], 建築: ["viewing", "history"],
  名勝: ["stroll", "nature"], 天然記念物: [null, "nature"],
  博物館: ["viewing", null], 美術館: ["viewing", "art"], 文化施設: ["viewing", "art"],
  公園: ["stroll", "nature"], 庭園: ["stroll", "history"],
  山: ["hiking", "nature"], 登山: ["hiking", "nature"], 峠: [null, "nature"], 渓谷: ["hiking", "nature"],
  高原: ["stroll", "nature"], 湖: [null, "nature"], 滝: [null, "nature"], 川: [null, "nature"], 自然: [null, "nature"],
  国立公園: [null, "nature"], 国定公園: [null, "nature"],
  海岸: ["stroll", "sea"], 岬: [null, "sea"], 島: [null, "sea"], 灯台: [null, "sea"], 漁港: ["eating_shopping", "sea"],
  海水浴場: ["swimming", "sea"],
  温泉: ["bathing", null], スキー場: ["skiing", "nature"], 展望台: [null, "scenic"],
  道の駅: ["eating_shopping", null], 商店街: ["eating_shopping", "urban"], 市場: ["eating_shopping", "urban"],
  グルメ: ["eating_shopping", "urban"], 商業施設: ["eating_shopping", "urban"], 酒蔵: ["viewing", "history"],
  遊園地: ["play", null], テーマパーク: ["play", null], 動物園: ["play", null], 水族館: ["play", null],
  牧場: ["play", "nature"], 乗り物: ["play", null], ロープウェイ: ["play", "scenic"], ダム: ["viewing", "nature"],
};

// tags.js のタグ → [軸, 値]
const BY_TAG = {
  temple: [["activity", "worship"], ["atmosphere", "history"]],
  shrine: [["activity", "worship"], ["atmosphere", "history"]],
  museum: [["activity", "viewing"]],
  art_museum: [["activity", "viewing"], ["atmosphere", "art"]],
  onsen: [["activity", "bathing"]], footbath: [["activity", "bathing"]],
  ski_resort: [["activity", "skiing"], ["time", "winter"]],
  world_heritage: [["special", "world_heritage"]],
  autumn_foliage: [["time", "autumn"], ["atmosphere", "nature"]],
  cherry_blossom: [["time", "spring"]],
  flowers: [["atmosphere", "nature"]],
  night_view: [["atmosphere", "scenic"]], illumination: [],
  sunrise_sunset: [["atmosphere", "scenic"]],
  historical_street: [["activity", "stroll"], ["atmosphere", "history"]],
  observatory: [["atmosphere", "scenic"]],
  dam: [["activity", "viewing"]], island: [["atmosphere", "sea"]], cave: [["atmosphere", "nature"]],
  waterfall: [["atmosphere", "nature"]], botanical_garden: [["activity", "stroll"], ["atmosphere", "nature"]],
  zoo: [["activity", "play"]], aquarium: [["activity", "play"]], planetarium: [["activity", "viewing"]],
  factory_tour: [["activity", "viewing"]], fruit_picking: [["activity", "play"]], rafting: [["activity", "play"]],
  cycling: [["activity", "play"]], stargazing: [["time", "night"], ["atmosphere", "nature"]],
  power_spot: [], hiking: [["activity", "hiking"], ["atmosphere", "nature"]],
  castle: [["activity", "viewing"], ["atmosphere", "history"]],
  garden: [["activity", "stroll"]], beach: [["activity", "swimming"], ["atmosphere", "sea"], ["time", "summer"]],
};

// 説明文の書き出し（「〜は、…にある○○である」）の語 → [すること, 場所の性格]。
// 分類が「観光名所」のままのスポット（約1.2万件）は、ここでしか中身が分かりません。
// 分類から決まっていないときだけ使います（分類のほうが確かなため）。
const BY_HEAD = [
  [/宗の寺院|寺院(?:である|。)|山号は|本尊は/, "worship", "history"],
  [/神社(?:である|。)|祭神は|御嶽/, "worship", "history"],
  [/教会堂|教会(?:である|。)|聖堂/, "worship", "history"],
  [/(?:にある|の)山(?:である|。)|山地|連山|連峰|標高\s?[0-9,]+\s?(?:m|メートル)/, "hiking", "nature"],
  [/遊園地|テーマパーク|牧場/, "play", null],
  [/料理店|食堂|酒造|蔵元|醸造所|朝市|市場(?:である|。)|商店街/, "eating_shopping", null],
  [/博物館|資料館|記念館|美術館|ギャラリー|見学施設|展示施設/, "viewing", null],
  [/西洋館|洋館|邸宅|旧.{1,8}邸|住宅(?:である|。)|建造物|建築物/, "viewing", "history"],
  [/都市公園|公園(?:である|。)/, "stroll", "nature"],
  [/閘門|ダム(?:である|。)|橋(?:である|。)|灯台(?:である|。)/, "viewing", null],
  [/温泉(?:である|。)|野湯/, "bathing", null],
  [/盆地|峡谷|渓谷|湿原|湖(?:である|。)|池(?:である|。)|川(?:である|。)/, null, "nature"],
];

// 名前の終わり → [すること, 場所の性格]。説明文の無い「観光名所」（約8,700件）向けです。
const BY_NAME = [
  [/(?:神社|大社|八幡宮|天満宮|稲荷)$/, "worship", "history"],
  [/(?:寺|院|観音|不動尊|大師)$/, "worship", "history"],
  [/教会(?:堂)?$/, "worship", "history"],
  [/(?:跡|墓|碑|古墳|旧居|生家|陣屋)$/, "stroll", "history"],
  [/(?:キャンプ場|オートキャンプ場|キャンプ村)$/, "play", "nature"],
  [/(?:農園|ファーム|牧場|果樹園|観光農園)$/, "play", "nature"],
  [/(?:資料館|博物館|記念館|美術館|郷土館|文学館|科学館)$/, "viewing", null],
  [/(?:温泉|の湯)$/, "bathing", null],
  [/(?:展望台|展望所|展望公園)/, null, "scenic"],
  [/公園$/, "stroll", "nature"],
  [/(?:山|岳|峰)$/, "hiking", "nature"],
  [/(?:蒸溜所|蒸留所|酒造|醸造|醤油|ワイナリー)/, "eating_shopping", null],
  [/(?:物産館|直売所|市場|横丁|商店街)$/, "eating_shopping", "urban"],
];

// 説明文の語 → [軸, 値]。分類・タグで取れない「どんな場所か」を補います。
const BY_TEXT = [
  [/世界遺産|世界文化遺産|世界自然遺産/, "special", "world_heritage"],
  [/国宝/, "special", "national_treasure"],
  [/重要文化財|重文/, "special", "cultural_property"],
  [/国立公園|国定公園/, "special", "national_park"],
  [/古墳|遺跡|城跡|城址|陣屋|宿場|藩|江戸時代|明治|奈良時代|平安時代|鎌倉時代|戦国|史跡|戦争|平和記念|創業/, "atmosphere", "history"],
  [/海岸|砂浜|入り江|海に面|海を望|岬|漁港/, "atmosphere", "sea"],
  [/渓谷|湿原|原生林|森林|ブナ林|高原|湖畔|清流|自然/, "atmosphere", "nature"],
  [/眺望|展望|絶景|見晴らし|一望/, "atmosphere", "scenic"],
  [/美術|アート|彫刻|工芸/, "atmosphere", "art"],
  [/ロープウェイ|ロープウエイ|ゴンドラ|ケーブルカー|リフト/, "transport", "ropeway"],
];

const TIME_FROM_PROFILE = { morning: "morning", sunset: "sunset", night: "night" };

/**
 * スポットのファセット。軸ごとに、決まった順（FACETS の並び）の値の配列を返します。
 * @param {object} s 収録のスポット
 * @returns {Record<string, string[]>}
 */
export function spotFacets(s) {
  const sets = Object.fromEntries(FACET_NAMES.map((f) => [f, new Set()]));
  const add = (f, v) => { if (v && FACETS[f]?.values[v]) sets[f].add(v); };
  const cat = BY_CATEGORY[s?.category];
  if (cat) { add("activity", cat[0]); add("atmosphere", cat[1]); }
  if (!cat || s?.category === "観光名所") {
    const desc = String(s?.description ?? "");
    for (const [re, act, atm] of BY_HEAD) if (re.test(desc)) { add("activity", act); add("atmosphere", atm); }
    const name = String(s?.name ?? "");
    for (const [re, act, atm] of BY_NAME) if (re.test(name)) { add("activity", act); add("atmosphere", atm); }
  }
  const tags = spotTags(s);
  for (const t of tags) for (const [f, v] of BY_TAG[t] ?? []) add(f, v);
  const text = `${s?.name ?? ""} ${s?.description ?? ""}`;
  for (const [re, f, v] of BY_TEXT) if (re.test(text)) add(f, v);
  if (["国立公園", "国定公園"].includes(s?.category)) add("special", "national_park");

  const prof = spotProfile(s);
  for (const t of prof.bestTime) add("time", TIME_FROM_PROFILE[t]);
  for (const a of prof.suitableFor) add("audience", a);
  add("physical", prof.effort);

  // 行きかた: 駅から離れていることが多い分類（鉄道の便の手がかりは収録にまだありません）。
  if (["道の駅", "峠", "ダム", "スキー場"].includes(s?.category)) add("transport", "car");
  if (s?.category === "ロープウェイ") add("transport", "ropeway");

  // OpenStreetMap（osmInfo）と収録の料金
  const osm = s?.osmInfo ?? {};
  if (osm.wheelchair === "yes") add("audience", "wheelchair");
  if (typeof s?.fee === "number") add("pricing", s.fee > 0 ? "paid" : "free");
  else if (osm.fee === "yes" || /\d+\s*JPY/.test(osm.charge ?? "")) add("pricing", "paid");
  else if (osm.fee === "no") add("pricing", "free");

  // 知名度（「穴場」は付けません。収録の9割が fame_tier=hidden で、印にならないため。docs/tags.md）
  if (s?.fame_tier === "major") add("special", "famous");

  // 何も決まらないときの「すること」
  if (!sets.activity.size) add("activity", "sightseeing");

  const out = {};
  for (const f of FACET_NAMES) out[f] = Object.keys(FACETS[f].values).filter((v) => sets[f].has(v));
  return out;
}

/** すべての値を「軸:値」の形で並べたもの（索引・CSV 向け）。 */
export function facetList(s) {
  const f = spotFacets(s);
  return FACET_NAMES.flatMap((n) => f[n].map((v) => `${n}:${v}`));
}

/**
 * 絞り込みの条件を読みます。「activity:hiking」「hiking」「歩く・登る」「hiking,sea」のどれでも。
 * 値の名前が2つの軸にまたがることはありません（試験で確かめています）。
 * @param {string|string[]} spec
 * @returns {{facet: string, value: string}[]}
 * @throws {Error} 知らない値のとき（message に候補）
 */
export function parseFacetQuery(spec) {
  const words = (Array.isArray(spec) ? spec : String(spec ?? "").split(/[,、]/)).map((w) => String(w).trim()).filter(Boolean);
  return words.map((w) => {
    const [a, b] = w.includes(":") ? w.split(":", 2) : [null, w];
    for (const f of a ? [a] : FACET_NAMES) {
      const vals = FACETS[f]?.values;
      if (!vals) break;
      for (const [id, label] of Object.entries(vals)) if (id === b || label === b) return { facet: f, value: id };
    }
    const known = FACET_NAMES.flatMap((f) => Object.keys(FACETS[f].values).map((v) => `${f}:${v}`));
    throw Object.assign(new Error(`知らないタグです: ${w}（例: ${known.slice(0, 6).join(", ")} …。tabisaki kb tags で一覧）`), { exitCode: 2 });
  });
}

/**
 * 条件にすべて当たるスポットだけを返します（AND）。
 * @param {object[]} spots
 * @param {{facet: string, value: string}[]} query parseFacetQuery の結果
 */
export function filterByFacets(spots, query) {
  if (!query?.length) return spots;
  return spots.filter((s) => {
    const f = spotFacets(s);
    return query.every((q) => f[q.facet]?.includes(q.value));
  });
}
