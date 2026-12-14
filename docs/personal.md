# 自分用の記録（タグ・評価・メモ・行った・行きたい）

スポットに、自分だけのタグ・評価・メモを付け、行った日と行きたい場所を残せます（#356）。
記録は手元の `~/.tabisaki/personal.json`（`TABISAKI_HOME` で変えられます）にだけ書きます。
公式の収録（`kb/`）にも、ユーザーKB（`kbs/<名前>/overlay.json`）にも混ぜません。どこにも送りません。

## コマンド

```text
tabisaki tag add <スポット> <タグ>…        タグを付ける（# は付けても付けなくても同じ）
tabisaki tag rm <スポット> <タグ>…
tabisaki tag ls [<タグ>]                   タグの一覧と数／そのタグのスポット
tabisaki rate <スポット> <1-5>             評価（--clear で消す）
tabisaki memo <スポット> "<文>"            メモ（--clear で消す）
tabisaki visited <スポット> [--date=YYYY-MM-DD] [--note=…]
tabisaki visited rm <スポット> [--date=…]
tabisaki visited ls [--year=2026]
tabisaki wishlist add <スポット> [--note=…]
tabisaki wishlist rm <スポット>
tabisaki wishlist ls
tabisaki mine [<スポット>] [--tag=…] [--q=…] [--min-rating=4] [--output=json]
tabisaki mine export [--format=json|csv] [--out=<file>]
tabisaki mine import <file.json>
```

スポットは名前・別名・id で指します。同じ名前がいくつもあるとき（清水寺は全国に十いくつあります）は候補と id を出すので、id で選んでください。

```sh
./tabisaki tag add kyoto-higashiyama-1 紅葉 また行く
./tabisaki visited kyoto-higashiyama-1 --date=2026-11-20 --note=朝いち
./tabisaki mine --tag=紅葉
```

## 決めたこと

| こと | 決まり |
|---|---|
| 日付 | 日本時間の `YYYY-MM-DD`。時刻は持ちません（旅先の日付として書くものなので）。既定は日本時間の今日。まだ来ていない日は断ります（行きたい場所は `wishlist`） |
| 何度も行った | 日ごとに1つ。同じ日にもう一度書いたら1つにまとめ、メモは新しい方 |
| 行ったら | 行きたい場所から自動で外します |
| 評価 | 1〜5 の整数だけ。0 や 4.5 は断ります |
| タグ | NFKC でそろえ、前後の空白と先頭の `#` を外します。30字まで、1か所30個まで。`,` と改行は使えません |
| 何も無くなった | タグ・評価・メモ・訪問・行きたいが全部消えたら、そのスポットの欄ごと消します |
| 公式の収録との関係 | id で結ぶだけで、名前は書いたときの写し。収録が変わっても記録は消えません |

## ファイルの形

```json
{
  "schema": "tabisaki.personal/1",
  "spots": {
    "kyoto-higashiyama-1": {
      "name": "清水寺",
      "tags": ["また行く", "紅葉"],
      "rating": { "value": 4, "at": "2026-12-14T03:00:00.000Z" },
      "memo": { "text": "舞台から", "at": "…" },
      "visits": [{ "date": "2026-11-20", "note": "朝いち" }],
      "wishlist": { "at": "…", "note": "…" }
    }
  }
}
```

## 控え・書き出し・取り込み

- 書くたびに、前の `personal.json` を `~/.tabisaki/personal-backups/` に写します（新しい5つだけ残す）。
- ファイルとフォルダは自分だけが読める `0600`／`0700`。書くときは一時ファイルに書いてから入れ替えます。
- `mine export --format=csv` は1スポット1行（BOM・CRLF つき、`=` などで始まる文は `'` を前に付けて式にしない）。
- `mine import` はほかの端末の書き出し（JSON）を足し合わせます。タグと訪問は合わせ、評価・メモ・行きたいは新しい方。
- リンク（シンボリックリンク）・5MB を超えるファイル・形のまちがったファイルは読みません。`__proto__` などの鍵は捨てます。
- まるごと持ち出すときは、`~/.tabisaki/` を写せば、ユーザーKB と一緒に持ち出せます（[user-kb.md](./user-kb.md)）。

## Node.js から

```js
import * as personal from "tabisaki-core/personal";
const doc = await personal.loadPersonal(personal.personalPath());
personal.addTags(doc, { id: "kyoto-higashiyama-1", name: "清水寺" }, ["紅葉"]);
await personal.savePersonal(doc, personal.personalPath(), { backups: personal.backupDir() });
```
