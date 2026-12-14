# これからの計画（ロードマップ）

**この文書にある機能の多くは、まだありません。** 今あるのは Web 版（チャットの画面・エリアのページ・管理画面）と、
端末から旅程を組む `./tabisaki plan` と旅程ファイル（`./tabisaki build trip.yaml`）、手元用の API サーバー（`docker compose up`）、組み立て・公開の道具（`./tabisaki`）です。下の表の「状態」で区別しています。

一度に大きく作り変えず、今の Web 版と公開アドレスを保ったまま、少しずつ進めます。
各項目の詳しい中身は Issue にあります。

| 状態 | 意味 |
|---|---|
| ✅ ある | 使えます |
| 🚧 一部 | 一部だけ入っています |
| 📝 計画 | まだありません。Issue で設計中 |
| ⏸ 判断待ち | 持ち主が決めることがあり、止めています |

## Phase 1: リポジトリと運用

| 項目 | 状態 | Issue |
|---|---|---|
| Issue・PR のひな形、CONTRIBUTING・SECURITY・行動規範・CHANGELOG | ✅ ある | #340 #341 #380 |
| ブランチと PR の決まり（[CONTRIBUTING.md](../CONTRIBUTING.md)） | ✅ ある（`main` の保護は持ち主の設定） | #344 |
| 版の付けかた（[releases.md](./releases.md)） | ✅ ある（最初のタグはまだ） | #346 |
| 公開先の整理（GitHub Pages はやめ、Cloudflare Worker と PHP 版） | ✅ ある | #339 #347 |
| 商用利用を認めないライセンスへの変更（PolyForm Noncommercial 1.0.0） | ✅ ある | #365 #383 |
| 非商用の方針に沿った運営・支援のしかた（[governance.md](./governance.md)） | ✅ ある（お金の支援を始めるかは ⏸ 判断待ち） | #384 |

## Phase 2: Web 以外からも使う

| 項目 | 状態 | Issue |
|---|---|---|
| 旅程を組む部分を `packages/core` に分ける（Node.js からも使える） | ✅ ある（本体は `packages/core/src/`。Web 版もここを読む） | #348 |
| `tabisaki plan "温泉と海" --days=2 --output=markdown` の CLI（[cli-usage.md](./cli-usage.md)） | ✅ ある（通信なし・移動は距離の目安） | #349 |
| 端末の中で旅程を見る TUI（`./tabisaki tui`、[cli-usage.md](./cli-usage.md)） | ✅ ある（見るだけ。並べ替えはまだ） | #350 |
| Docker で動く手元の API（`POST /v1/plan`、[self-hosting.md](./self-hosting.md)） | ✅ ある（認証なし・127.0.0.1 だけ） | #351 |

`./tabisaki plan` で旅程を組めます。そのほかのコマンド（build・deploy など）は組み立て・公開の道具です。

## Phase 3〜5: 手元の AI・自分の知識ベース・旅程をファイルで書く

| 項目 | 状態 | Issue |
|---|---|---|
| 手元の LLM（Ollama など）で旅程を組む | ✅ `tabisaki plan --local`・`tabisaki local setup`（[local-llm.md](./local-llm.md)） | #352 |
| 手元とクラウドのモデルを確信度で使い分ける | ✅ `tabisaki plan --hybrid`・`tabisaki router`（[model-router.md](./model-router.md)） | #439 |
| 開発者向けに AI の動きと工程を見る | ✅ `tabisaki trace`（[dev-trace.md](./dev-trace.md)） | #444 |
| 道具の呼び出しを JSON Schema でしばる（vLLM の Guided Decoding・比べる道具） | ✅ しくみと比べる道具。本物のモデルでの数字はまだ（[guided-decoding.md](./guided-decoding.md)） | #435 |
| 自前でチューニングした Gemma（学習データの書き出し・採点・中継の切り替え） | 🚧 準備だけ。学習・公開はまだ（[own-model.md](./own-model.md)） | — |
| 地域ごとの知識ベースの切り出し・似たスポットの検索 | ✅ `tabisaki kb extract`・`kb index`・`similar`（[kb-extract.md](./kb-extract.md)） | #353 |
| 自分で足し・直せる知識ベース（公式の `kb/` には触らない重ね合わせ） | 🚧 一部（形・重ね合わせ・控え・`--kb`・`spot add/edit/rm`・CSV/GeoJSON/KML の取り込み・書き出し・`kb fork/switch/diff/merge/validate/stats`・履歴と取り消し `spot history/undo/redo/blame`・`kb snapshot`・`spot batch`・git への写し・関係とかたまりと回る順番 `spot relate/cluster/route/gap`。自分用のタグ・評価・メモ・行った記録・行きたい場所 `tag/rate/memo/visited/wishlist/mine`（[docs/personal.md](./personal.md)）。[docs/user-kb.md](./user-kb.md)） | #354〜#358 #360 |
| 旅程を YAML で書いて組む・試す・比べる（Journey as Code）、lint・fmt | 📝 計画 | #359 #364 |
| スポットの補完・写真・季節・営業時間・別名、自分で決めるエリア（`./tabisaki spot`・`area`、[spot-data.md](./spot-data.md)） | ✅ ある（端末から。出典・確認の状態・鮮度つき。Web 版の画面にはまだ出ない） | #361 |
| 旅程の模擬実行・天気での組み直し | ✅ `tabisaki simulate`・`tabisaki replan --weather-check`（[journey-as-code.md](./journey-as-code.md)）。Web 版は天気・混雑での組み直し | #362 |
| カレンダーとの同期・声での入力 | ✅ 段階 2 まで（`tabisaki sync`・`voice-plan`・Web 版のマイク。[calendar-and-voice.md](./calendar-and-voice.md)） | #363 |

## Phase 6: 品質・データ・参加のしやすさ

| 項目 | 状態 | Issue |
|---|---|---|
| Yahoo! から取っているデータを、別の API に移す | 🚧 一部（駅すぱあと・NAVITIME・HERE・Transitous に対応。キーを入れたら Yahoo! を止める） | #367 |
| 外部データの取り口を差し替えられる形にする（[docs/data-providers.md](data-providers.md)） | ✅ ある | #369 |
| 知識ベースの点検（PR ごと・週に1回、`tools/kb_check.mjs`） | ✅ ある | #370 #374 #345 |
| 旅程の成立率ベンチマーク（PR ごと、[benchmarks.md](./benchmarks.md)） | ✅ ある | #374 |
| スポット情報の訂正を Issue で受け付ける | ✅ ある（ひな形） | #371 |
| 速さの基準と計測（[performance.md](./performance.md)） | ✅ ある（CLI・KB・Web の LCP/INP/CLS、PR ごと） | #372 |
| 旅程づくりから地図までの画面の試験（E2E） | ✅ ある（`tests/e2e/`） | #373 |
| 多言語対応（決まり・翻訳の流れ・英語の旅程。Web 版の画面はこれから） | 🚧 一部（[i18n.md](i18n.md)） | #379 |
| 実際に回れたかの任意の感想（端末の中だけ。[docs/feedback.md](feedback.md)） | ✅ ある | #382 |
| 文書の見直し | 🚧 一部 | #366 #386 |
| 発信・コミュニティの計画（[community.md](./community.md)） | 🚧 一部（計画だけ。投稿・Discussions はまだ） | #381 |

## Phase 7: 外への広がり

| 項目 | 状態 | Issue |
|---|---|---|
| プラグインの仕組み（[plugins.md](./plugins.md)） | 🚧 一部（データだけの第1版: ひな形と除外。CLI で使える） | #375 |
| 公開 API の認証・回数の制限（[api.md](./api.md)） | ✅ ある（鍵・回数・CORS・Host の確かめ） | #376 |
| JS/TS・Python の SDK | ✅ JS（型つき）を `packages/sdk` に。Python は API を直接（[sdk.md](./sdk.md)） | #377 |
| 書き出し・外部サービス連携の順番 | ✅ CSV 書き出しを足し、順番を決めた（[integrations.md](./integrations.md)） | #378 |
| 携帯アプリ化（Capacitor で Android の apk を作れる。iOS は Xcode で。[mobile.md](./mobile.md)） | 🚧 一部（試験版。ストアはまだ） | #385 |
| 公共交通オープンデータ（ODPT）の時刻表との連携 | 📝 計画 | — |
