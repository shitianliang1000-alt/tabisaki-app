# 観光地に特化した旅さきの AI を作る（Gemma 4 の再学習）

収録の観光地（kb/、約4万件）を調べて、1件ずつの**特徴**（分類・屋内か屋外か・向いている同行者と時間帯・
体の負担・混みやすさ・見ごろ・営業時間・料金）を取り出し、それを答えられるように Gemma 4 を LoRA で学習します。
学習・GGUF・採点・合否の一巡のくわしい決めごとは [docs/training.md](../docs/training.md)、
データセットの中身は [docs/datasets.md](../docs/datasets.md)、自前のモデルを持つわけは [docs/own-model.md](../docs/own-model.md) です。

> 自分の PC で、道具の導入からモデル選び・学習・使えるようにするまでを一本で進めるなら
> `./tabisaki ai start`（[docs/local-ai.md](../docs/local-ai.md)）。下の手順を PC に合わせて呼びます。

## 1. どの Gemma 4 を使うか

2026-12 時点で確かめられた Gemma 4 は、次の4つです（Apache-2.0。同意の手続きは要りません）。
**「27B」は Gemma 4 にはありません**（27B は1つ前の Gemma 3 の大きさです）。「E26B」という名前もありません
（E が付くのは E2B・E4B だけ）。どちらも、いちばん近い **26B-A4B** に読み替えて、そのことを画面に出します。

| 呼び名 | 正式な名前（Hugging Face） | 形 | 学習に要る GPU のメモリ（目安） | 設定ファイル |
| --- | --- | --- | --- | --- |
| `e2b` | `google/gemma-4-E2B-it` | 密・実効 約2.3B | LoRA 8〜10GB | `configs/gemma4-e2b.json`（既定） |
| `e4b` | `google/gemma-4-E4B-it` | 密・実効 約4.5B | LoRA 17GB | `configs/gemma4-e4b.json` |
| `26b-a4b` | `google/gemma-4-26B-A4B-it` | **MoE**・全体 26B、1語ごとに約3.8B が動く | LoRA 40GB 超 | `configs/gemma4-26b-a4b.json` |
| `31b` | `google/gemma-4-31B-it` | 密・31B | QLoRA 22GB | `configs/gemma4-31b.json` |

学習では Unsloth が配っている同じ重み（`unsloth/gemma-4-…-it`）を読みます。メモリの目安は
[Unsloth の Gemma 4 学習ガイド](https://unsloth.ai/docs/models/gemma-4/train) の数字です。26B-A4B を 4bit（QLoRA）で
学習するときの必要量は、公式の数字がまだありません。一覧は [models.json](models.json) にあり、モデルを足すのはここだけです。

## 2. 手順

### GPU の無い機械で、先に確かめる（ドライラン）

```sh
node tools/export_training_data.mjs --no-plans                 # 学習データを書く（1秒ほど）
DRY_RUN=1 CONFIG=training/configs/gemma4-26b-a4b.json bash training/pipeline.sh
```

重みは読まず、torch も GPU も使いません。分かること:

- 使うモデルの正式な名前（読み替えたときは「注意:」の行）
- 学習・確かめの行数、問いの種類ごとの数、1周の歩数、トークン数の概算
- GPU のメモリの目安と、勧める GPU
- 長すぎる行・確かめ用のデータが無い、などの問題
- 採点の仕組みの確かめ（手本の答えを採点して、ほぼ 1.0 になること）

結果は `runs/<TAG>/dry_run.json` と `self-check.json` に残ります。

### GPU の機械で、学習から合否まで

```sh
bash training/pipeline.sh                                              # 既定: E2B（Colab の L4 で 40〜60分）
CONFIG=training/configs/gemma4-26b-a4b.json bash training/pipeline.sh  # 26B-A4B（RunPod の L40S 48GB / A100 80GB）
CONFIG=training/configs/gemma4-31b.json BASE_EVAL=runs/base-eval.json bash training/pipeline.sh
```

`CONFIG` を変えるだけでモデルが替わります。設定ファイルの値は、引数（`TRAIN_ARGS="--r 16"` など）や
`BASE=e4b` で上書きできます。Colab なら [notebooks/train-lora.ipynb](../notebooks/train-lora.ipynb) を「すべて実行」。

段ごとに1つずつ回すときは:

```sh
node tools/spot_features.mjs --stats                                  # 特徴を調べる（件数だけ）
node tools/export_training_data.mjs                                   # 学習データ（特徴の指示も入る）
python training/train_lora.py --config training/configs/gemma4-e4b.json --out runs/e4b --gguf q4_k_m
node tools/model_eval.mjs --url=http://localhost:11434 --model=tabisaki-gemma --out=runs/e4b/eval.json
node training/eval_gate.mjs --after=runs/e4b/eval.json
```

## 3. 観光地の特徴を調べる・学ばせる

`tools/spot_features.mjs` が、収録の1件ずつについて特徴を決めます。新しい推定の仕組みは作らず、
アプリが旅程を組むときに使っているものをそのまま使います。

| 特徴 | どこから | 種類 |
| --- | --- | --- |
| 分類・都道府県・エリア・営業時間・料金・見て回る時間・見ごろ | kb/ の値 | 収録の値 |
| 寺・神社・紅葉・夜景・世界遺産などのタグ | `packages/core/src/tags.js`（名前・分類・説明の語の規則と、人が確かめたタグ） | 見立て |
| 向いている時間帯・同行者・体の負担 | `tags.js` の `spotProfile` | 見立て |
| 屋内か屋外か | `replan.js` の `indoorness`（雨の日の組み直しと同じ表） | 見立て |
| 混みやすさ（平日の午前・休日の昼） | `crowd.js` の `crowdLevel`（知名度×曜日×時間帯×分類。実測ではない） | 見立て |

見立ては答えの中でも「目安」と書きます。モデルが推定を事実として覚えないためです。
特徴の一覧は `node tools/spot_features.mjs` で `.tabisaki/training/features.jsonl` に書けます。

その特徴から、次の6種類の問いと答えを作り、学習データに足します（`--no-features` で外せます）。

| 問い（meta.task） | 例 | 数（既定の範囲） |
| --- | --- | ---: |
| spot_profile | 「大通公園の特徴を教えて」 | 1,566 |
| spot_when | 「二条市場はいつ行くのがいい？」 | 約620 |
| spot_rain | 「雨の日でも札幌市時計台は楽しめる？」（屋外なら 10km 以内の屋内の代わりも） | 約530 |
| similar_spots | 「大通公園に似た場所は？」（同じ県で、分類とタグが重なる場所） | 約420 |
| feature_search | 「北海道で子ども連れに向いた場所を教えて」（県×20の特徴） | 約240 |
| spot_compare | 「大通公園と札幌市時計台、どっちに行くのがいい？」 | 約270 |

答えに出す場所は、学習に入れてよい場所（下のライセンスと裏取りで残ったもの）だけです。
評価用に回った場所は、学習用の行の答えにも出しません（評価の答えを先に覚えさせないため）。
これで学習データは 2,487 行から **6,000 行ほど**になります。

## 3.5 観光地ごとの説明文の束（spots-finetune.jsonl）も学ばせる

収録の1件ずつに、所在地・最寄り停留所・周辺の場所・説明の本文をまとめた束（1行1か所の JSONL、約5.4万行・92MB）を、
`tools/spot_corpus.mjs` が「〇〇について詳しく教えて」→ 本文、の行（`meta.task` は `spot_corpus`）に直して足します。

**束はリポジトリに入れません。** Wikipedia の本文（CC BY-SA）と国土数値情報（非商用・再配布不可）が入っているためです。
学習する機械に置いて、場所を教えます。

```sh
# 置き場所の既定は .tabisaki/spots-finetune.jsonl（.gitignore 済み）。別の場所なら CORPUS=… か --corpus=…
node tools/spot_corpus.mjs ~/spots-finetune.jsonl --noncommercial --verify=high    # 何行入るか・何をなぜ外すかだけ見る
DRY_RUN=1 CORPUS=~/spots-finetune.jsonl CONFIG=training/configs/gemma4-26b-a4b-spots.json bash training/pipeline.sh
CORPUS=~/spots-finetune.jsonl CONFIG=training/configs/gemma4-26b-a4b-spots.json bash training/pipeline.sh   # GPU の機械で
```

束の中身（2026-12-16 に確かめたもの）

| 束の source | 行 | 中身 | 区分 |
| --- | ---: | --- | --- |
| public | 40,843 | kb/ のスポットと同じ id。うち 24,334 行に Wikipedia の本文 | kb/ の出どころどおり（CC0・Yahoo! の座標・ODbL・CC BY-SA …） |
| mlit | 12,931 | 国土数値情報 P12 観光資源（n…）・P27 文化施設（p27-…） | 非商用・再配布不可 |

ほかに、ほぼ全行の「最寄り停留所」は国土数値情報 P11（バス停・非商用）から来ています。
個人の名前・連絡先は見つかりませんでした（電話番号は施設の代表番号が10件ほど）。

入れかたの決まり（書き出しの区分・裏取りと同じ）

- 行そのものは、kb/ のスポットの区分で入れるかを決めます。kb/ に無い mlit の行は国土数値情報（`--with-kokudo` か `--noncommercial` のとき）
- 説明の本文（所在地・停留所・周辺などの決まった行と、束が作った紹介文以外）は、Wikipedia か収録の説明文なので `--with-cc-by-sa` のときだけ
- 最寄り停留所は、kb/stops-rail.json の駅名なら常に、バス停なら国土数値情報を入れるときだけ
- `&#8451;` などの文字の参照を戻し、同じ行の重なりを1つにし、別の記事（「〇〇一覧」）の本文は外します
- 評価用に回った場所（約5%）の行は学習に入れません。国土数値情報の行は裏取りの記録が無いので、国の一覧として `high` と同じに扱います

| 書き出しの引数 | 束から入る行 | 学習の行（全体） |
| --- | ---: | ---: |
| 既定（Apache-2.0 で出せる範囲） | 1,511 | — |
| `--noncommercial --verify=high`（`gemma4-26b-a4b-spots.json`） | 40,897 | 130,686 |

`--noncommercial --verify=high` で外れるのは、裏取りが低い 9,706 行・出どころ不明（opendata）1,077 行・評価用の場所 2,094 行です。
**この重みは非商用で、公開しません**（§5）。

## 4. 採点

`tools/model_eval.mjs` に、特徴についての点を4つ足しました（合否の下限は `baseline.json`。どれも仮の値）。

| 点 | 下限（仮） | 見ること |
| --- | ---: | --- |
| feature.match | 0.70 | 「雨でも楽しめる場所」などで挙げた場所が、本当にその特徴を持つか（似た場所・代わりは、収録にあって同じ県か） |
| feature.category | 0.80 | 特徴のまとめで、分類（寺院・美術館…）を正しく言えたか |
| feature.grounded | 0.85 | 収録に無い固有名を書かなかったか |
| feature.indoor | 0.70 | 雨の日に向くかの見立てが、分類から決まる屋内・屋外と合っているか |

`node tools/model_eval.mjs --self-check` は、通信せずに手本の答えを採点します（採点の仕組みが正しければ 1.0 近く）。

## 5. ライセンスと、重みを出すときの決まり

- 既定で学習に入れるのは、出典が CC0・旅さきの収録・寛容なライセンス（Overture の CDLA-Permissive など）で、
  裏取りの済んだ場所（1,566件）だけです。この範囲なら重みは Apache-2.0 で出せます（出典の表示は要ります）
- `--noncommercial --verify=high`（約3万件、行数は約9万）にすると、Wikipedia（CC BY-SA）・OpenStreetMap（ODbL）・
  国土数値情報（非商用）・Yahoo! JAPAN の座標を含む一覧も入ります。**この重みは公開しません。**
  国土数値情報は、学習した重みを出す前に事務局へ確かめる約束です。Yahoo! 由来は、使うならクレジットの表記
  （https://developer.yahoo.co.jp/attribution/#guideline）が要ります
- `training/publish_hf.py` が、合格していることと、学習データの出典を確かめてから上げます（既定は見るだけ・非公開）
- 鍵（`HF_TOKEN`・`OWN_MODEL_KEY`）は環境変数からだけ読みます。ブラウザにもリポジトリにも置きません

## 6. この環境で確かめたこと

| | 結果 |
| --- | --- |
| 特徴の取り出しと6種類の問いの生成 | 既定の範囲で約3,600行・1秒。`--noncommercial --verify=high` で約6万行・50秒 |
| 採点の仕組み（手本の答えを採点） | feature.* はすべて 1.0 |
| ドライラン（4つの設定ファイル） | 通る。「27b」「E26B」は 26B-A4B に読み替えて注意を出す |
| 説明文の束のドライラン（26B-A4B） | 学習 130,686 行・1周 8,168 歩（1×16）・トークン約2,780万・GPU のメモリ 40GB の目安。書き出し 80秒ほど |
| 試験 | `tests/spot-corpus.test.js`（7件）・`tests/spot-features.test.js`（7件）・`training/test_config.py`（7件）。CI で回ります |
| **GPU での学習** | **まだ。** この環境に GPU が無いため。Colab か RunPod で `bash training/pipeline.sh` を回すと埋まります |
