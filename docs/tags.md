# 属性タグ（8つの軸）

スポットの性格を、分類（category）とは別に、8つの軸のタグで持ちます（Issue #424）。
分類は1つしか持てませんが、たとえば清水寺は「寺院」で、紅葉の名所で、世界遺産でもあります。

コードは `packages/core/src/facets.js`（`spotFacets`・`parseFacetQuery`・`filterByFacets`）。
細かいタグ（紅葉・夜景…）の `packages/core/src/tags.js` と、時間帯・同行者・体の負担の見立て `spotProfile` を土台にしています。

## 軸と値

| 軸 | 値 |
|---|---|
| `activity`（すること） | `worship` 参拝・`stroll` 散策・`hiking` 歩く・登る・`bathing` 湯に浸かる・`viewing` 見学・鑑賞・`eating_shopping` 食べる・買う・`play` 遊ぶ・体験・`swimming` 泳ぐ・`skiing` 滑る・`sightseeing` 見物 |
| `atmosphere`（場所の性格） | `nature` 自然・`history` 歴史・`sea` 海・`urban` 街・`art` 芸術・`scenic` 眺め |
| `time`（時間帯・季節） | `morning` 朝・`sunset` 夕方・`night` 夜・`spring` 春・`summer` 夏・`autumn` 秋・`winter` 冬 |
| `transport`（行きかた） | `car` 車が向く・`ropeway` 乗り物で上がる |
| `audience`（誰と） | `kids` 子どもと・`couple` ふたりで・`elderly` 年配の人と・`solo` ひとりで・`wheelchair` 車いす可 |
| `physical`（体の負担） | `easy` 楽・`moderate` ふつう・`hard` きつい |
| `pricing`（料金） | `free` 無料・`paid` 有料 |
| `special`（特別） | `world_heritage` 世界遺産・`national_treasure` 国宝・`cultural_property` 重要文化財・`national_park` 国立・国定公園・`famous` 定番 |

値の名前（id）は軸をまたいで重なりません。`physical` はどのスポットにも1つ付くので、**全スポットに少なくとも1つのタグが付きます**。

## どう付けるか（ルール）

収録にある手がかりだけを使います。通信はしません。

1. **分類** → すること・場所の性格（例: 寺院 → 参拝・歴史、海水浴場 → 泳ぐ・海）
2. 分類が「観光名所」か無いもの（約1.2万件）は、**説明文の書き出し**（「〜は、…にある○○である」）と**名前の終わり**（〜神社・〜キャンプ場・〜資料館…）から
3. **tags.js のタグ**（紅葉 → 秋、スキー場 → 冬、夜景 → 眺め…）
4. **説明文の語**（世界遺産・国宝・重要文化財・国立公園、古墳・宿場・江戸時代 → 歴史、ロープウェイ → 乗り物で上がる…）
5. **spotProfile**（時間帯・同行者・体の負担）
6. **料金**（収録の `fee`、無ければ OpenStreetMap の `osmInfo.fee`・`charge`）と **車いす**（`osmInfo.wheelchair=yes`）
7. **知名度**（`fame_tier=major` → 定番）
8. 何も決まらないときの「すること」は `sightseeing`（見物）。手がかりが弱い印でもあります

人が確かめて足したタグ（`kb/curated.json` → スポットの `tags`）は tags.js 経由で効きます。

## 使いかた

```sh
./tabisaki kb tags                                   # 軸と値の一覧と件数（全国）
./tabisaki kb tags --region=長野                      # 地域を絞って数える
./tabisaki kb tags --tag=activity:bathing,time:autumn # すべてに当たるスポット（知名度の順）
./tabisaki kb tags --tag=湯に浸かる,秋 --region=関東 --output=json
```

`--tag` は「軸:値」「値」「日本語の名前」のどれでも書けます。知らない値は 2 で終わり、候補を出します。

コードからは、`searchSpotsByKeyword(kb, words, { facets: parseFacetQuery("hiking,sea") })` で、探す前に絞り込めます。

## 付きかたと誤りの傾向

`node tools/tag_report.mjs` が `data/tag-report.json` を作ります（`--check` で古くなっていないか）。2026-12-12 の収録 40,843 件では:

| 軸 | 付いた件数 |
|---|---|
| activity | 40,843（100%。うち「見物」だけ 12,447） |
| physical | 40,843（100%） |
| atmosphere | 27,692（67.8%） |
| audience | 11,601（28.4%） |
| time | 10,646（26.1%） |
| transport | 2,724（6.7%） |
| special | 1,276（3.1%） |
| pricing | 918（2.2%） |

見て分かった傾向（`data/tag-report.json` の `suspects` に例があります）:

- **「観光名所」の分類が広すぎる。** 約1.2万件が「観光名所」で、中身は寺・山・公園・資料館・会社までまざります。説明文と名前から補っていますが、説明文の無い約8,400件は「見物」のままです。人の補い（#427 の優先度）か、分類の直しが要ります
- **説明文が観光地のものでないことがある。** 会社・発電所・体育館・競技場の記事が説明文になっているもの（`notSpotText`、約200件）。ウィキペディアの記事が会社や施設の運営者に結び付いたためです。ただし酒蔵・牧場のように会社の記事でも観光地として正しいものもまざります
- **説明文が市町村の記事のもの**（`municipalityText`、約50件。例: 美祢市化石館に美祢市の説明）。#422 の「広い記事」と同じ問題で、タグが町の性格を拾ってしまいます
- **もう無いかもしれない場所**（`maybeClosed`、約270件）。説明文に「かつて存在」「閉園」などがあります。タグの誤りではありませんが、旅程に出す前に確かめるべきものです
- **分類の取り違え**: 動物園・水族館なのに説明は遊園地（`zooButPark`、9件）、湖なのに説明はダム（`lakeButDam`、2件）
- **名前の語にだまされる**: 「紅葉温泉」は名前に紅葉があるので「秋」が付きます。tags.js の名前のルールの弱さで、人の印（curated）で打ち消すしかありません
- **料金・行きかたは手がかりがほとんど無い。** 料金は収録の `fee` か OpenStreetMap にあるものだけ（2.2%）。駅からの近さは収録に無いので「電車で行ける」は付けていません（車が向く分類だけ）
- 「穴場」は付けません。収録の 9 割が `fame_tier=hidden` で、印にならないためです

## 前からある tools/auto_tag.mjs との関係

`tools/auto_tag.mjs` は、設計資料の語彙（`temple_visit`・`romantic` など）で `kb/tags-*.json` を書き出す下書きです。
書き出したファイルはリポジトリに無く、アプリからも使われていません（`tools/build_summaries.mjs`・`tools/area_quality.mjs` が `loadKb` だけを使っています）。
アプリ・CLI・検索が使うのは facets.js です。auto_tag.mjs を facets.js にまとめるかは別に決めます。
