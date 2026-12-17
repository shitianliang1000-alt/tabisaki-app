# 旅さき
[![Test](https://github.com/shitianliang1000-alt/tabisaki-app/actions/workflows/test.yml/badge.svg?branch=main&event=push)][1]
[![KB Check](https://github.com/shitianliang1000-alt/tabisaki-app/actions/workflows/kb-check.yml/badge.svg)][2]
[![Web](https://img.shields.io/badge/Web-%E6%97%85%E3%81%95%E3%81%8D-0D96F6?logo=cloudflare&logoColor=white)][3]
[![License](https://img.shields.io/badge/License-PolyForm_Noncommercial_1.0.0-24292F)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-5FA04E?logo=nodedotjs&logoColor=white)](docs/cli-usage.md)
[![Dependencies](https://img.shields.io/badge/npm_install-%E4%B8%8D%E8%A6%81-2EA44F)](docs/architecture.md)


## ⚠️ 注意事項

**本プログラムは大半の物をAIを使用して作成したため、間違いなどが多く含まれている可能性があります。重要な情報はご自身で確認して使用してください**

## 旅さきとは？

**文ひとつで、その日に本当に回れる旅程を。端末から、SSH の先からでも。**

旅さきは、「行きたいこと」から旅程をつくる旅行プランナーです。「鎌倉でお寺と海を歩いて回りたい」のような文から、行き先・立ち寄る順番・移動時間・営業時間を考えて、時刻つきの旅程を組みます。Node.js だけで動き、`npm install` も API キーも要りません。

<sub>A trip planner for Japan that runs in your terminal: one sentence in, a timed itinerary that respects opening hours and travel time out. Works over SSH, no dependencies, no API key. Noncommercial license.</sub>

<p align="center">
  <img width="720px" alt="./tabisaki plan で鎌倉の旅程が出て、./tabisaki tui で日と予定をキーボードで見ている録画" src="docs/images/demo.gif">
</p>

## 30 秒で試す

Node.js 22 以上があれば、次の 3 行で旅程が出ます（外への通信はしません）。

```sh
git clone https://github.com/shitianliang1000-alt/tabisaki-app.git
cd tabisaki-app
./tabisaki plan "鎌倉でお寺と海を歩いて回りたい"
```

`./tabisaki tui "鎌倉でお寺と海を歩いて回りたい" --days=2` で、端末の中でキーボードだけで見られます。ブラウザで試すなら [Web 版][3] です。

| Web | 端末（plan） | 端末（tui） |
|:---:|:---:|:---:|
| <img width="300" alt="Web 版で、鎌倉の旅程の候補（ゆったり・王道・探索）が出た画面" src="docs/images/web.png"> | <img width="300" alt="./tabisaki plan で時刻つきの旅程が出た端末" src="docs/images/cli.png"> | <img width="300" alt="./tabisaki tui で1日目の予定を選んでいる端末" src="docs/images/tui.png"> |

## Features

* 文で頼むだけで旅程になる（「京都で歴史を感じたい」「温泉に入りつつ海も見たい」）
* 開館時間・最終入場・移動時間・食事・帰着時刻を守って時刻を割り当てる
* 全国のエリア **1,371** か所・スポット **40,843** か所を収録(11月5日現在)（[知識ベース](docs/knowledge-base.md)）
* 定番と穴場の割合、混雑・天気・日没・季節に合わせた順番
* 日帰り・複数日・片道・周遊に対応
* AI が出した場所も、収録の候補と照らし合わせてから使う（無い場所は旅程に入らない）
* API キーが無くても動く（移動時間は距離からの目安、行き先は収録データから）
* 旅程を英語でも出せる（`--lang=en`。翻訳は [docs/i18n.md](docs/i18n.md)）

## 端末（SSH）での機能

* `./tabisaki plan` で旅程を Markdown・テキスト・JSON で出す
* `./tabisaki tui` で、端末の中でキーボードだけで見る（j/k・h/l・Enter・q）
* 旅程をカレンダーへ（Web 版は .ics、端末は `./tabisaki sync` で CalDAV に直接）。声で希望を伝えることもできる（[カレンダーと声](docs/calendar-and-voice.md)）
* `./tabisaki plan --local` で、手元の LLM（Ollama など）に行き先を選ばせる（[docs/local-llm.md](docs/local-llm.md)）
* `./tabisaki plan --hybrid` で、手元の LLM で答え、自信が無いときと Web 検索が要るときだけクラウドに聞き直す（[docs/model-router.md](docs/model-router.md)）
* `./tabisaki ai start` で、自分の PC に AI を導入 → 学習（ファインチューニング）→ `--local` で使う、までを一本で。元にするモデルは `./tabisaki ai choose` で選べる（[docs/local-ai.md](docs/local-ai.md)）
* 自分でチューニングした Gemma を中継の行き先にする・学習データを書き出す・採点する（[docs/own-model.md](docs/own-model.md)）
* 手元・自前のモデル（vLLM・Ollama）の出力と道具の呼び出しを JSON Schema でしばる。しばりの有無で崩れを比べる `tools/tool_call_eval.mjs`（[docs/guided-decoding.md](docs/guided-decoding.md)）
* `./tabisaki similar "清水寺"` で似たスポットを探し、`./tabisaki kb extract --region=関東` で地域のぶんだけ切り出す（[docs/kb-extract.md](docs/kb-extract.md)）
* `./tabisaki api` で、手元用の API サーバー（`POST /v1/plan`、[docs/api.md](./docs/api.md)）を立てる。Docker でも動く
* 観光地・駅・バス停のデータを HTTP で取る（`GET /v1/data/…`、[docs/data-api.md](./docs/data-api.md)）。`./tabisaki data get spots --near 35.68,139.76`
* Node.js 22 以上だけで動き、`npm install` も外への通信も要らない（`--local` のときは手元の LLM へだけ）

## Install

```sh
git clone git@github.com:shitianliang1000-alt/tabisaki-app.git
cd tabisaki-app
./tabisaki plan "温泉と海をゆっくり楽しみたい" --days=2
```

端末から使う: [docs/cli-usage.md](docs/cli-usage.md)

自分の PC で AI を学習して使う（モデルは自分で選ぶ）: `./tabisaki ai start`（[docs/local-ai.md](docs/local-ai.md)）

スポットに別名・営業時間・季節・写真を足す（出典つき）: [docs/spot-data.md](docs/spot-data.md)

手元の API サーバー（Docker）: [docs/self-hosting.md](docs/self-hosting.md)

携帯アプリ（Android の apk・iOS）: [docs/mobile.md](docs/mobile.md)

Web 版は <https://tabisaki-github-io.shitianliang1000.workers.dev/>（PHP 版 <https://tabisaki.site.je/>）

## Development

### [しくみとファイルの構成](docs/architecture.md)

### [Web 版の開発・試験・公開](docs/web-development.md)

### [AI と API キー](docs/ai-and-keys.md)

### [知識ベース](docs/knowledge-base.md)

### [多言語対応と翻訳](docs/i18n.md)

### [外のデータの取り口](docs/data-providers.md)

### [特殊な旅程（青春18きっぷ・寝台列車・世界遺産全制覇など）](docs/special-journeys.md)

開発に参加するときは [CONTRIBUTING.md](CONTRIBUTING.md) を読んでください。これからの計画は [docs/roadmap.md](docs/roadmap.md)、版の付けかたは [docs/releases.md](docs/releases.md) と [CHANGELOG.md](CHANGELOG.md)、脆弱性の知らせかたは [SECURITY.md](SECURITY.md) です。スポットの情報がまちがっていたら [Issue の「スポット情報の訂正」](../../issues/new?template=spot_report.md) から知らせてください。

## Related

* [OpenStreetMap][4]: 地図と、一部の座標の出どころ（ODbL 1.0）
* [Wikidata][5] / [Wikipedia][6]: 名前・座標・説明・写真の出どころ
* [Leaflet][7]: Web 版の地図
* [国土数値情報][8]: 観光資源・文化施設・鉄道・バス停留所のデータ（データごとの条件は [docs/kokudo-licenses.md](docs/kokudo-licenses.md)）

## License

旅さきのプログラムは [PolyForm Noncommercial License 1.0.0](LICENSE) で配っています。**商用利用はできません。** 個人の利用・学習・研究・趣味の改変や、非営利の団体での利用はできます。2026-10-27 より前に公開した版は The Unlicense のままです。

収録データ（`kb/`）のうち外から取り込んだ部分は、それぞれの提供元の条件に従います（たとえば OpenStreetMap 由来は ODbL、Wikipedia の文は CC BY-SA）。同梱の部品（`vendor/` の Leaflet・フォントなど）も、それぞれのライセンスです。国土数値情報の「非商用」のデータや、Yahoo! JAPAN の API で取った座標など、**再配布してよいかを確かめていないもの**があります。公開・再配布の前に [docs/data-licenses.md](docs/data-licenses.md) を読んでください。

  [1]: https://github.com/shitianliang1000-alt/tabisaki-app/actions/workflows/test.yml
  [2]: https://github.com/shitianliang1000-alt/tabisaki-app/actions/workflows/kb-check.yml
  [3]: https://tabisaki-github-io.shitianliang1000.workers.dev/
  [4]: https://www.openstreetmap.org/copyright
  [5]: https://www.wikidata.org/
  [6]: https://ja.wikipedia.org/
  [7]: https://leafletjs.com/
  [8]: https://nlftp.mlit.go.jp/ksj/
