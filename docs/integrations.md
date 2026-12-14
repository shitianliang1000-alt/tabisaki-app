# 書き出しと外部サービス連携の順番（#378）

旅程を、ほかのサービスへ持っていく方法の順番と、その理由です。

## 今あるもの

| 形 | 使いかた | 取り込める先 |
|---|---|---|
| Markdown・文 | `./tabisaki plan … --output=markdown`（既定）・`text` | Notion・Slack・LINE に貼る |
| JSON | `--output=json` | 自分のプログラム、[SDK](./sdk.md) |
| ICS | `--output=ics`、`tabisaki sync`（CalDAV） | Google・Apple・Outlook のカレンダー（[calendar-and-voice.md](./calendar-and-voice.md)） |
| YAML | 旅程ファイル（[journey-as-code.md](./journey-as-code.md)） | Git で管理・差分を見る |
| **CSV（新しく足した）** | `--output=csv` | Excel・Google スプレッドシート・Notion のデータベース |

## 候補の比べ

| 候補 | 利用者の得 | API の条件 | 保守 | 認証 | 判断 |
|---|---|---|---|---|---|
| CSV 書き出し | 表で日程・費用をいじれる。Notion のデータベースにもなる | 無し | 小 | 無し | **最初に作った**（この Issue） |
| Google カレンダー直接 | 1押しで予定に入る | OAuth の審査（機密スコープ） | 中 | OAuth・トークン保管 | ICS の取り込みで足りる。見送り |
| Google スプレッドシート直接 | 共有の表がすぐできる | OAuth（Drive スコープ） | 中 | OAuth | CSV の取り込みで足りる。見送り |
| Notion 直接 | 旅のページが自動でできる | Notion の連携（トークン） | 中 | トークン保管 | CSV・Markdown の取り込みで足りる。需要が見えたら次の候補 |
| LINE・Slack に送る | 同行者にすぐ共有 | Messaging API・Webhook | 中 | チャネルの鍵 | 共有リンク（#514）とコピーで足りる。見送り |
| Excel ファイル（.xlsx） | 体裁を整えた表 | 無し | 中（ライブラリ） | 無し | CSV を Excel で開けば足りる。見送り |

## 決めたこと

1. **汎用の書き出し（CSV・ICS・JSON・Markdown・YAML）で済む要件は、書き出しで済ませる。** 外部サービスの鍵を旅さきが持たない
2. 直接の連携は、**Discussions の Ideas で同じ要望が3件を超えたもの**から1つずつ。次の候補は Notion
3. 直接の連携を作るときの決まり
   * トークンは端末の中だけ（携帯アプリは安全な保管庫、CLI は `~/.config/tabisaki/` の 600 のファイル）。中継（Worker）には置かない
   * 権限は書き込み先1つだけ（Notion なら選んだページ1つ、カレンダーなら選んだカレンダー1つ）
   * 消すときは、旅さきが作ったものだけを消す（CalDAV の `tabisaki sync --remove` と同じ考え）。トークンも消す手順を文書に書く

## CSV の形（最初の1つの受け入れ条件）

* 先頭に BOM、行の区切りは CRLF（Excel で字化けしない）
* 列: 日目・日付・開始・終了・種類（spot / transit / meal / lodging / rest）・名前・詳しく・営業時間・移動km・推定・出どころ
* 時刻は日本時間の `HH:MM`、日付は `YYYY-MM-DD`
* `=`・`+`・`-`・`@` で始まる欄は頭に `'` を付ける（表計算ソフトが式として動かさないように）
* 試験: `tests/format-csv.test.js`
