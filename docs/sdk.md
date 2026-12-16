# SDK の公開範囲（#377）

旅さきの旅程づくりを、ほかのアプリから呼ぶための窓口です。ここで決めたことと、使いかたをまとめます。

## 決めたこと

| 項目 | 決め | 理由 |
|---|---|---|
| まず出すもの | **JavaScript（TypeScript の型つき）だけ**。`packages/sdk` | サーバー・CLI・携帯アプリがすべて JavaScript。同じ言葉なら保守が1つで済む |
| Python | **まだ出さない**。API は JSON と HTTP だけなので `requests` で呼べる（下の例）。使いたい人が Discussions で3件を超えたら考える | 使う人が見えないまま2つ目を保守しない |
| 呼べる API | API サーバーの `POST /v1/plan`・`GET /v1/merge`・`GET /v1/gap`・`GET /v1/health`（[api.md](./api.md)）と、データ配信の `GET /v1/data/…`（[data-api.md](./data-api.md)） | `/v1/` は「項目を足すことはあっても消さない」と決めてある、安定した道だけ |
| 動く場所 | Node.js 20 以上・ブラウザ・Cloudflare Workers・Deno（`fetch` だけを使う。依存なし） | |
| 待ち時間 | 1回 30 秒（`timeoutMs`）。旅程を組むのに数秒かかります | |
| やり直し | 429・503・504・通信の失敗だけを、既定で2回まで。`Retry-After` があれば従い、無ければ 0.5 秒・1 秒と空ける | 400 などは何度送っても同じ |
| エラー | `TabisakiError`（`status`・`code`・`requestId`・`retryable`）。`code` は api.md の「エラーの形」の言葉 | プログラムは `code` を見る |
| 鍵 | `token` は**サーバーの中か手元の道具からだけ**使う。ブラウザに置かない | 置くと誰でも読めます |
| 配りかた | 今は**リポジトリの中だけ**（`private: true`、npm には出さない）。npm に出すのは、利用規約（非商用ライセンス）と #445 の結論のあと | ライセンスが非商用なので、配る前に使ってよい範囲をはっきりさせる |

## 版の決まり

* SDK の版は `packages/sdk/package.json` の `version`（`SDK_VERSION`）。[releases.md](./releases.md) と同じ `0.X.Y` の決まりです
* API の `/v1/` が続くあいだ、SDK の `0.X` の中では関数の名前と引数を消したり意味を変えたりしません（足すだけ）
* API が `/v2/` を足したら、SDK は `0.(X+1).0` で新しい道を足し、`/v1/` を呼ぶ関数は少なくとも1つ前の版まで残します

## 使いかた

```js
import { createClient, TabisakiError } from "./packages/sdk/index.mjs";

const t = createClient({ baseUrl: "http://127.0.0.1:8787", token: process.env.TABISAKI_API_TOKEN });
try {
  const { plan } = await t.plan({ wish: "京都で歴史を感じたい", from: "新大阪駅", date: "2026-12-20" });
  console.log(plan.itinerary.days.length);
} catch (e) {
  if (e instanceof TabisakiError && e.code === "unknown_place") console.error("駅の名前で書いてください");
  else throw e;
}

await t.gap({ at: "松本駅", min: 43 });          // 空き時間で寄れる場所
await t.data("stations/東京駅");                  // データ配信 API（baseUrl は Worker の URL）
```

API サーバーの立てかたは [self-hosting.md](./self-hosting.md) にあります。

### Python から（SDK なし）

```python
import os, requests
r = requests.post("http://127.0.0.1:8787/v1/plan", timeout=30,
                  headers={"Authorization": f"Bearer {os.environ['TABISAKI_API_TOKEN']}"},
                  json={"wish": "京都で歴史を感じたい", "from": "新大阪駅", "date": "2026-12-20"})
r.raise_for_status()
print(r.json()["plan"]["itinerary"]["title"])
```

## 試験

`tests/sdk.test.js` が、鍵と問い合わせの付けかた・やり直しの決まり・エラーの形を偽物の `fetch` で、旅程が組めることを本物の API サーバーで確かめます。
