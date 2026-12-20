# 旅さき（C 版）— iPhone・Android アプリ

旅さきを **C 言語** で書いた携帯アプリです。1つのコード（`src/`）が iPhone・Android・パソコンで動きます。
画面の部品・文字の描画・行き先を選ぶ仕組みまで、アプリの中身はすべて C です。

| | |
|---|---|
| 言語 | C11 |
| 画面・指の操作・キーボード | [SDL3](https://libsdl.org/)（C のライブラリ。iOS・Android の公式の受け口がある） |
| 日本語の文字 | [stb_truetype](https://github.com/nothings/stb)（`src/stb_truetype.h`）＋ Noto Sans JP |
| 収録 | 357 エリア・1974 か所（`kb/` から `tools/gen_data.py` で `src/data_gen.c` を作る） |
| 通信 | しない（圏外でも同じ答え。位置情報も使わない） |

Android だけは、起動の入口に SDL3 が用意している Java（`SDLActivity`）が要ります。
このアプリの Java は `android/java/.../TabisakiActivity.java` の数行だけで、「`libmain.so`（C）を読む」と伝えるだけです。

## 画面

配色は旅先の森と水を思わせる **松葉色（緑）** に統一し、文字はどの地の上でも 4.5:1 以上の濃さを保っています。
暗い配色・文字の大きさ（ふつう/大きめ）・動きをへらす設定にも対応しています。

1. **つくる（ホーム）** — 上に、季節と時刻で変わる景色（空・太陽や月と星・3枚の山・舞う雪や花びら）を C で描き、
   「どんな旅に出かけたい？」と問いかけます。その下に浮かぶカードに、入力欄・季節の入力の例・**切符**
   （出発地 → 行き先の候補。半券で日程）と「旅程をつくる」をまとめました。下に気分の札と、絵はがきのような
   今月のおすすめが3つ並びます。
2. **おすすめの行き先** — 希望から読み取ったこと（出発地・日程・気分・紅葉など）を札で見せ、合いそうな順に 12 か所。
   それぞれに「温泉・自然の見どころ 8か所」「1泊にちょうどいい距離」のような理由がつきます。
3. **エリア** — 紹介、片道の目安・回る所・日程、**時刻つきの回りかた**（出発 → 駅 → 見どころ → お昼 → … → 帰り着く。
   泊まる日は「〇〇周辺に泊まる」で区切り）。「この旅を保存」。
4. **保存した旅** — 端末の中だけに残ります。
5. **設定** — 配色・文字の大きさ・出発地・行き先の選びかた・データの出典。

画面の写真は、プロジェクトのファイルの `mobile-c/screens/` にあります。

## 行き先の選びかた（`src/engine.c`）

大きな言語モデルではなく、端末の中で点数をつけて選びます。

1. 希望の文から、気分・季節のもの（紅葉・桜・夜景）・日程（「日帰り」「1泊」）・出発地（「大阪から」）・県や場所の名前を読む
2. エリアごとに、気分に合う見どころの数、名所の多さ、いまの季節に見頃のもの、出発地からの時間が日程に合うか、を足す。
   同じ県ばかりにならないように並べ替える
3. 玄関口の駅から近い順に、好みに合う所を、滞在の目安・開いている時間・お昼をはさんで1日に入るだけ並べる

移動の時間は距離からの目安です（650km を超えると飛行機として数えます）。

## 組み立てかた

まず、SDL3 のソースと書体を取ってきます（リポジトリには入れていません）。

```sh
sh app-c/tools/fetch_deps.sh      # → app-c/deps/SDL3, app-c/assets/fonts/
```

### Android（apk）

Android SDK（`platforms;android-35`・`build-tools`）、NDK（r26 以降）、JDK 17 以降が要ります。Gradle は使いません。

```sh
ANDROID_HOME=~/Android/Sdk sh app-c/android/build.sh
# → app-c/out/tabisaki-c-<日付>-debug.apk（試験用の鍵で署名）
```

端末で「提供元不明のアプリ」を許して入れます。arm64・32bit arm・x86_64（エミュレーター）の3つが1つの apk に入ります。
いまの Capacitor 版（`mobile/`、`jp.tabisaki.app`）とは別のアプリ（`jp.tabisaki.app.c`）なので、並べて入れられます。

### iPhone

macOS と Xcode 15 以降が要ります。

```sh
TEAM_ID=<Apple Developer のチーム ID> sh app-c/ios/build.sh
```

Xcode が開くので、上の機種を自分の iPhone にして ▶︎（Run）。チーム ID は Xcode の Signing & Capabilities で選んでもかまいません。
配るときは Product → Archive です。

### 画面の動き

ホームの動きはすべて `src/app.c` の C と、`src/ui.c` の描く部品（グラデーション・稜線・ぼかした影・光・角の切り抜き）でできています。新しいライブラリは使っていません。

- **景色**: 値ノイズで山の稜線を作り、奥の山ほどゆっくり動かして奥行きを出します（スクロールの視差）。雪・花びら・光の粒・葉は時刻から位置を決めるので、状態を持ちません。
- **書けることの示唆**: 入力欄が空のあいだ、季節の例の文が1文字ずつ打たれていきます。切符の行き先は、今月のおすすめの上位が入れかわります。
- **押したときの反応**: カード・札・ボタンは押した所から波紋が広がり、気分の札は押した所から色が満ちます。主なボタンには、ときどき光がすべります。
- **登場**: ホームを開くと、見出し → 入力のカード → 気分 → おすすめの順に、少しずつ浮かび上がります。日程のつまみ・タブの丸い札はすべって移ります。
- **電池**: 触らずに 14 秒たつと景色の動きを止め、次に触るまで画面を描きません。設定の「動き」を「へらす」にすると、景色・波紋・登場の動きを止めます。

### パソコンで試す

SDL3 を入れてあれば（`brew install sdl3` など）、

```sh
cmake -S app-c -B build && cmake --build build && ./build/tabisaki
ctest --test-dir build      # 行き先を選ぶ仕組みの試験（画面なし）
```

試験用に、環境変数 `TABISAKI_SIZE=375x667`（画面の大きさ）、`TABISAKI_SCALE=3`（細かさ）、`TABISAKI_DARK=1`、
`TABISAKI_DATE=11-20`（今日の日付）、`TABISAKI_SAFE_TOP=47`（切り欠きの余白）が使えます。
`-DTABISAKI_SHOTS=ON` で組むと、`TABISAKI_SHOTS=<出力先>` で全画面を自動で撮ります。

## 収録を作り直す

```sh
python3 app-c/tools/gen_data.py
```

名の知れた（`fame_tier` が major / known）で説明文のあるスポットと、それが3か所以上あるエリアだけを入れます。
位置を Yahoo! のサービスで求めたもの（`src=tourlist-geocoded`）と、国土数値情報の非商用データは入れません。

## ファイル

```
app-c/
  src/app.c         画面と動き（SDL3 の SDL_AppInit / SDL_AppEvent / SDL_AppIterate）
  src/ui.c, ui.h    配色・角の丸い四角・アイコン・押したかの判定
  src/text.c, text.h 日本語の文字（stb_truetype、折り返しと行頭の禁則）
  src/engine.c, .h  行き先を選ぶ・回りかたを組む（SDL に頼らない）
  src/data_gen.c    収録（自動で作る）
  tests/engine_test.c
  android/          AndroidManifest・アイコン・入口の Java・build.sh
  ios/              Info.plist・起動画面・アイコン・build.sh
  tools/            fetch_deps.sh・gen_data.py
```

## まだ無いもの

- 地図（Capacitor 版の Leaflet にあたるもの）。C で地図の画像を出すには地図の配信元の条件を決める必要があります
- 電車・バスの実際の時刻（中継 `PROXY_URL` につなぐには HTTP の部品が要ります）
- ストアへの公開（署名の鍵・審査。iPhone は Apple Developer への登録が要ります）

## ライセンス

プログラムはリポジトリと同じ PolyForm Noncommercial 1.0.0。SDL3 は zlib License、stb_truetype はパブリックドメイン（または MIT）、
Noto Sans JP は SIL Open Font License 1.1（`assets/fonts/OFL.txt`）。収録の説明文はウィキペディア由来（CC BY-SA 4.0）を含みます。
