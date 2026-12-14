# 端末から旅程を組む（CLI）

ブラウザを開かずに、端末（SSH の先でも）から旅程を組めます。

```sh
./tabisaki plan "温泉と海をゆっくり楽しみたい" --days=2
./tabisaki plan "京都で歴史を感じたい" --from=新大阪駅 --date=2026-11-03 --output=json
```

要るもの: Node.js 22 以上と、このリポジトリ（`kb/` の収録データを読みます）。依存パッケージは要りません。

```sh
git clone git@github.com:shitianliang1000-alt/tabisaki-app.git && cd tabisaki-app
```

SSH でつないだ先のサーバーで動かすときも同じです。出力は stdout だけなので、手元へ持ってくるなら
`ssh server 'cd tabisaki-app && ./tabisaki plan "温泉"' > trip.md` のようにもできます。
`./tabisaki` が使えない環境（Windows など）では `node packages/cli/bin/tabisaki-plan.mjs plan …` と同じです。

## できること・できないこと

| | |
|---|---|
| ✅ できる | 収録の40,000か所以上から行き先と立ち寄りを選び、営業時間・食事・宿・帰りの時刻を考えて時刻を割り付ける |
| ⚠ 目安 | 移動時間は**直線距離からの推定**です。実際の乗換・時刻表は調べません |
| ❌ しない | 外への通信（AI・経路・天気・写真）。希望の文の読み取りは、AI を使わない簡易なものです |
| ✅ 選べる | `--local` で、手元の LLM（Ollama など）に希望文を読ませ、行き先を選ばせる（[local-llm.md](./local-llm.md)） |
| ✅ 選べる | `--hybrid` で、手元の LLM とクラウドのモデルを確信度で使い分ける。記録は `tabisaki router`（[model-router.md](./model-router.md)） |
| ✅ 選べる | `tabisaki trace` で、工程・Research Agent の考えと道具・収録のID・経路の出どころ・裏取りを追い、問題の起きた工程を見立てる（[dev-trace.md](./dev-trace.md)） |
| ✅ できる | `tabisaki kb extract`・`tabisaki similar` で、地域の切り出しと似たスポットの検索（[kb-extract.md](./kb-extract.md)） |
| ✅ できる | `tabisaki chaos "<希望>"` で、遅れ・雨を入れたときの完遂確率と単一障害点を出し、`--capsule` で圏外用の組み直しを HTML に書く（[chaos-test.md](./chaos-test.md)） |
| ✅ できる | `tabisaki route tokaido --days=3` で東海道五十三次を N 日に圧縮し、`tabisaki route survive` で最長片道の途中下車から生還できるかを判定する。`tabisaki route historical --name=旧東海道` で宿場の位置と現代の交通の目安を出す（[survival-journeys.md](./survival-journeys.md)） |
| ✅ できる | `tabisaki light "<希望>"` で立ち寄りを順光・夕景で着く順に並べ替え、`--spot=松本城` でその日の順光の時間と日の入りを出す（[helios.md](./helios.md)） |
| ✅ できる | `tabisaki merge --branch="A:歴史" --branch="B:食べ歩き"` で、同行者のこだわりを徒歩圏の場所で合流させる（[git-merge-travel.md](./git-merge-travel.md)） |
| ✅ できる | `tabisaki gap --at=松本駅 --min=43` で、乗り換えの空き時間に歩いて往復できる立ち寄り先を出す（[gap-radar.md](./gap-radar.md)） |

Web 版と同じエンジン（`packages/core/src/`）で組むので、AI を使わないときの Web 版と同じ旅程になります。

## オプション

| オプション | 既定 | 意味 |
|---|---|---|
| `--from=<駅>` | 東京駅 | 出発地。収録の駅・空港の名前（`新宿` でも `新宿駅` に当たります） |
| `--days=<N>` | 1 | 日数（1〜14） |
| `--date=<YYYY-MM-DD>` | 明日 | 出発日 |
| `--start=<HH:MM>` | 08:00 | 出発の時刻 |
| `--back=<HH:MM>` | 20:00 | 最終日に出発地へ帰り着く時刻 |
| `--kb=<名前>` | なし | ユーザーKB（`~/.tabisaki/kbs/<名前>/`）を公式の収録に重ねて組む（[docs/user-kb.md](./user-kb.md)） |
| `--transport=<手段>` | any | `any` / `transit`（電車・バス）/ `car` / `walk` / `local`（普通列車だけ） |
| `--output=<形式>` | markdown | `markdown` / `text` / `json` / `ics`（カレンダー） / `csv`（表計算。[integrations.md](./integrations.md)） |
| `--lang=<言語>` | ja | `ja` / `en`。環境変数 `TABISAKI_LANG` でも決められます（[i18n.md](i18n.md)）。地名やスポットの名前は原文のままです |

時刻はすべて日本時間です（端末の時間帯によりません）。

## 出力

- **stdout には旅程だけ**を出します。ファイルに保存したり、ほかの道具に渡したりできます
  （`./tabisaki plan "温泉" > trip.md`）
- エラーは stderr に `tabisaki: …` の1行で出します
- エンジンの途中経過を見たいときは `TABISAKI_DEBUG=1` を付けます（stderr に出ます）

`--output=json` の形（`version: 1`）:

```json
{
  "version": 1,
  "request": { "wish": "…", "from": "東京駅", "days": 2, "departAt": "…", "arriveBy": "…", "transport": "any" },
  "title": "熱海",
  "totalCostYen": 21700,
  "days": [
    { "n": 1, "date": "…", "items": [
      { "kind": "spot", "start": "…", "end": "…", "title": "MOA美術館", "detail": "…",
        "hours": "09:00〜16:00・最終入場 15:30", "estimated": false, "km": null,
        "sources": ["wikipedia", "wikidata", "tabisaki_original"] }
    ] }
  ],
  "license_summary": { "schema": "tabisaki.license-summary/1", "sources": [ … ], "licenses": [ … ],
                       "shareAlike": ["wikipedia"], "attribution": ["Wikipedia の執筆者（CC BY-SA 4.0）"], "complete": true }
}
```

`kind` は `spot`（立ち寄り）・`transit`（移動）・`meal`（食事）・`lodging`（宿）などです。

## 終了コード

| コード | 意味 |
|---|---|
| 0 | 組めた |
| 1 | 組めなかった（エンジンの中のエラー） |
| 2 | 使いかたのまちがい（希望の文が無い、知らない駅、日数がおかしい、`--kb` の名前が無い、など） |

## 旅程をファイルに書く（Journey as Code）

条件を YAML のファイルに書いておけば、同じ旅程をいつでも組み直せ、条件を守っているかを確かめられます。

```sh
./tabisaki build examples/trips/hakone.yaml
./tabisaki test examples/trips/hakone.yaml
./tabisaki simulate examples/trips/hakone.yaml --delay=20% --late=15   # 遅れたら成り立つか（通信しない）
./tabisaki replan examples/trips/hakone.yaml --weather-check           # 予報を見て、雨なら屋内に入れ替えた案を出す
```

書きかたとコマンドは [journey-as-code.md](./journey-as-code.md) にあります。

## 端末の中で見る（TUI）

```sh
./tabisaki tui "温泉と海をゆっくり楽しみたい" --days=2
```

オプションは `plan` と同じです（`--output` は使いません）。キーボードだけで動きます。

| キー | 動き |
|---|---|
| `j` / `↓`・`k` / `↑` | 次・前の予定 |
| `l` / `→`・`h` / `←` | 次・前の日 |
| `g` / `G` | その日の最初・最後 |
| `Enter` | 詳しく（営業時間・距離・説明）。もう一度で戻る |
| `?` | キーの一覧 |
| `q` / `Ctrl+C` | 終わる |

- 部品の本（blessed・Ink）は使わず、少しの制御文字だけで描きます。SSH の先や古い端末でも動き、依存も増えません
- `NO_COLOR=1` を付けると色を使いません。幅の狭い端末では長い名前を切って並べます
- パイプやファイルへ出すときは使えません（`tabisaki plan` を使ってください）

## カレンダーへ・声から

```sh
./tabisaki plan "温泉" --output=ics > trip.ics                       # カレンダーに取り込むファイル
./tabisaki plan "温泉" --output=csv > trip.csv                       # Excel・スプレッドシートで開く表
./tabisaki sync "温泉" --caldav-url=https://…/calendars/me/travel/   # CalDAV に直接（確かめてから書く）
./tabisaki voice-plan wish.wav                                      # 手元の whisper.cpp で声を文字にして組む
```

`sync` だけは、指定したカレンダーへ通信します。合言葉の渡しかた・書く範囲・消しかたは [calendar-and-voice.md](./calendar-and-voice.md) にあります。

## スポットに情報を足す（spot・area）

```sh
./tabisaki spot hours set 雲場池 9:00-17:00 --closed=水 --source=公式サイト
./tabisaki spot show 雲場池
./tabisaki area define my-pond --name=軽井沢の池 --center=36.35,138.63 --radius=3
```

足した情報は手元（`~/.tabisaki/spots.json`）に出典・確認の状態つきで入り、確認済みの営業時間は `plan`・`tui` の旅程に効きます。
くわしくは [spot-data.md](./spot-data.md)。

自分でスポットを足す・直す・消す・取り込む（CSV・GeoJSON・KML）ときは、ユーザーKB に入ります。`plan --kb=mine` で旅程に重なります。

```sh
./tabisaki spot add name=秘密の滝 lat=35.1 lng=139.2 genres=nature
./tabisaki spot import mymaps.kml --dry-run
./tabisaki plan "静岡で滝" --kb=mine
```

ユーザーKB は、分けて（`kb fork`）、切り替えて（`kb switch`）、違いを見て（`kb diff`）、まとめられます（`kb merge`）。

```sh
./tabisaki kb fork family && ./tabisaki kb switch family
./tabisaki kb diff mine family
./tabisaki kb merge family --kb=mine --dry-run
./tabisaki kb validate
```

書くたびに履歴が残り、取り消せます。項目ごとに、いつ入れた値かも調べられます。

```sh
./tabisaki spot history                     # いつ・どのコマンドで・何を変えたか
./tabisaki spot undo                        # いちばん新しい変更を取り消す（spot redo でやり直す）
./tabisaki spot blame takao-1               # 項目ごとに、いまの値を最後に書いた変更
./tabisaki kb snapshot save before-trip     # 名前を付けて取っておく（kb snapshot restore で戻す）
./tabisaki spot batch fix.js                # スクリプトでまとめて直す。--apply を付けるまでは試すだけ
./tabisaki kb git init                      # git があれば、書くたびにコミットもする
```

くわしくは [user-kb.md](./user-kb.md#コマンド) と [履歴・取り消し・スナップショット](./user-kb.md#履歴取り消しスナップショット)。

自分だけのタグ・評価・メモ・行った日・行きたい場所は `tabisaki tag help`（[personal.md](./personal.md)）。

## Node.js から使う（packages/core）

```js
import { createCore, toMarkdown } from "./packages/core/index.mjs";

const core = await createCore();          // 知識ベースを読む（1回だけ）
const result = await core.plan({ wish: "温泉と海", from: "東京駅", days: 2, date: "2026-11-07" });
console.log(toMarkdown(result));
```

- 入力のまちがいは `CoreError` で、`code` が `invalid_input`（入力の形）・`unknown_place`（知らない駅）・`plan_failed`（組めなかった）のどれかです
- `createCore()` はその process の `fetch` を「リポジトリの中だけを読む」ものに差し替え、時間帯を日本時間にします
- 旅程を組む本体は `packages/core/src/` にあり、Web 版（`js/app.js`）も同じファイルを読みます。中の部品だけを使うときは `packages/core/src/feasibility.js` のように直に読めます（[packages/core/README.md](../packages/core/README.md)）
