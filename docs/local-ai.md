# 自分の PC で AI を導入して、学習して、使う（`./tabisaki ai`）

リポジトリを clone したら、あとは `./tabisaki ai start` だけで、
**この PC を調べる → 元にするモデルを選ぶ → 学習の道具を入れる → 学習 → Ollama に入れる → 旅さきの CUI から使う**
までが続けて進みます。元にするモデルは自分で選べます（Gemma 4 の4つの大きさのほか、Hugging Face のモデル）。

```sh
git clone git@github.com:shitianliang1000-alt/tabisaki-app.git
cd tabisaki-app
./tabisaki ai start
```

学習のくわしい決めごと（LoRA の値・採点・合否）は [docs/training.md](training.md)、
学習データの中身は [docs/datasets.md](datasets.md)、モデルの大きさの一覧は [training/README.md](../training/README.md) です。

## 目次

* [何が要るか](#何が要るか)
* [一つずつ進める](#一つずつ進める)
* [モデルを選ぶ](#モデルを選ぶ)
* [学習のしかたを変える](#学習のしかたを変える)
* [できたモデルを使う](#できたモデルを使う)
* [GGUF を持ってくる（ほかの PC・Colab で学習したとき）](#gguf-を持ってくるほかの-pccolab-で学習したとき)
* [どこに何が置かれるか](#どこに何が置かれるか)
* [うまくいかないとき](#うまくいかないとき)

## 何が要るか

| | 要るもの |
| --- | --- |
| OS | Linux、macOS（Apple シリコン）、Windows は **WSL2**（Ubuntu）の中で。`./tabisaki` が sh なので、Windows のそのままの端末では動きません |
| GPU | **NVIDIA**（Linux・WSL2）なら Unsloth で速く学習します。**Apple シリコン**は PEFT（torch の MPS）。GPU が無い PC は道具の確かめ（`--quick`）だけ |
| GPU のメモリ | E2B で 10GB（4bit なら 6GB）、E4B で 17GB、26B-A4B で 40GB、31B は 4bit で 22GB。Mac はメモリの約7割を使える分と見ます |
| ディスク | E2B で 40GB、E4B で 60GB、26B-A4B で 160GB ほど（元の重み・足し込んだもの・GGUF・Ollama の合計） |
| ソフト | Python 3.10 以上、Node.js 22 以上、git、Ollama（無ければ `setup --install-ollama` で入れます） |
| あると良いもの | cmake と C++ のコンパイラ（GGUF を Q4_K_M にする `llama-quantize` を組み立てます。無ければ Q8_0 になります） |
| ネット | 道具・元のモデル・llama.cpp を取るときだけ。学習したあとは切れていても使えます |

`./tabisaki ai doctor` が、上の表をこの PC について確かめて、勧めるモデルを出します。

## 一つずつ進める

`start` は下を順に呼んでいるだけです。途中で止まったら、そこから一つずつ進められます。

```sh
./tabisaki ai doctor        # この PC で何ができるか（GPU・メモリ・ディスク・Python・Node・Ollama・学習の道具）
./tabisaki ai models        # 選べるモデルと、この PC で学習できるか（◎ LoRA・○ 4bit・× 足りない）
./tabisaki ai choose e4b    # 元にするモデルを決める（.tabisaki/ai/choice.json に残る）
./tabisaki ai setup         # 学習の道具を .tabisaki/venv に、llama.cpp を .tabisaki/llama.cpp に。Ollama を確かめて起動
./tabisaki ai train         # 学習データ → LoRA → GGUF → Ollama → 採点 → 合否（training/pipeline.sh）
./tabisaki ai use           # CUI の設定（~/.tabisaki/settings.json）を、できたモデルに向けて、答えるか確かめる
```

`setup` が入れる道具は PC で変わります（`training/requirements/`）。

| PC | 学習の道具 | GGUF にするところ |
| --- | --- | --- |
| NVIDIA の GPU（Linux・WSL2） | Unsloth（`cuda.txt`） | Unsloth が学習のあとに作る |
| Apple シリコン | PEFT と torch の MPS（`mac.txt`） | llama.cpp（`training/to_gguf.sh`） |
| GPU なし | PEFT と CPU 版の torch（`cpu.txt`） | llama.cpp |

Ollama が無い Linux・WSL2 では `./tabisaki ai setup --install-ollama` で、公式の入れかた
（`curl -fsSL https://ollama.com/install.sh | sh`）を使います。その前に `zstd` が要ります（`sudo apt-get install zstd`）。
macOS は <https://ollama.com/download> から入れてください。

## モデルを選ぶ

```sh
./tabisaki ai models
./tabisaki ai choose 26b-a4b                 # Gemma 4 の呼び名: e2b・e4b・26b-a4b・31b
./tabisaki ai choose 31b --4bit              # 4bit（QLoRA）で学習（NVIDIA のときだけ）
./tabisaki ai choose Qwen/Qwen3-4B --name=tabisaki-qwen   # Hugging Face のモデル。出来上がりの名前も変える
./tabisaki ai choose ~/models/my-base        # 手元のフォルダ（Hugging Face の形）
```

* 何も選ばずに `train` すると、この PC に**勧めるもの**を使います。16bit の LoRA で入るうちでいちばん大きいもの、
  どれも入らなければ 4bit で入るうちでいちばん大きいものです。
* 「27b」「e26b」のような Gemma 4 に無い名前は、近い 26B-A4B に読み替えて、そのことを表示します（`training/models.json`）。
* Gemma 以外のモデルは、会話の形（チャットテンプレート）をモデル自身のものにし、Ollama にもそれを入れます。
  必要なメモリが分からないので `./tabisaki ai train --dry-run` で先に見積もってください。
  採点の下限（`training/baseline.json`）は Gemma で決めた仮の値です。
* この PC では足りない見込みのモデルを選ぶと、`train` は止まります。`--dry-run`（見積もりだけ）・
  `--quick`（数十歩だけ）・`--force`（それでも回す）のどれかを付けます。

## 学習のしかたを変える

```sh
./tabisaki ai train --dry-run                     # 重みを読まずに、行数・歩数・GPU のメモリの目安だけ（GPU 不要・数十秒）
./tabisaki ai train --quick                       # 30歩・300行だけ。道具が最後まで通るかを見る
./tabisaki ai train --noncommercial               # 国土数値情報など非商用のデータも入れる（重みは公開しない）
./tabisaki ai train --corpus ~/spots-finetune.jsonl   # 観光地の説明文の束も学ばせる（tools/spot_corpus.mjs）
./tabisaki ai train --epochs 2 --tag e4b-try2
./tabisaki ai train --config training/configs/gemma4-26b-a4b-spots.json   # 設定ファイルを自分で決める
```

そのまま使える設定ファイル（`training/configs/gemma4-<呼び名>.json`）があればそれを、
`--quick`・`--4bit`・`--noncommercial`・`--corpus` を付けたときや一覧に無いモデルのときは
`.tabisaki/ai/config.json` を書いて使います。結果は `runs/<TAG>/`（`run.json`・`eval.json`・`gate.md`）に残ります。

終わったときの意味:

| 終わりかた | 意味 | 次 |
| --- | --- | --- |
| 合格しました | 採点が下限を超えた | `./tabisaki ai use` |
| 採点が下限に届きませんでした | 学習も Ollama への登録もできたが、点が足りない | `runs/<TAG>/gate.md` を見て、データ・歩数を変えてもう一度。それでも使うなら `use` |
| 途中で止まりました | 道具・メモリ・ディスクのどこかで止まった | 上の出力と [うまくいかないとき](#うまくいかないとき) |

`start` は、合格したときと、点が届かなかったときに `use` まで進みます。

## できたモデルを使う

```sh
./tabisaki ai use                                 # 選んだモデル（既定 tabisaki-gemma）に向ける
./tabisaki plan "週末に温泉でのんびり" --local
./tabisaki plan "京都で紅葉と寺めぐり" --hybrid   # 自信が無いときだけクラウドに聞く（docs/model-router.md）
```

`use` は `./tabisaki settings ai own --model=<名前> --base=<元のモデル>` と `./tabisaki local setup --model=<名前>` を
続けて呼びます。設定は `~/.tabisaki/settings.json`（[docs/settings.md](settings.md)）。
携帯アプリから使うときは、中継の `OWN_MODEL_URL` をこの PC の Ollama に向けます（[docs/own-model.md](own-model.md)）。

## GGUF を持ってくる（ほかの PC・Colab で学習したとき）

この PC の GPU では足りないときは、学習だけ Colab（[notebooks/train-lora.ipynb](../notebooks/train-lora.ipynb)）や
RunPod で回して、できた `runs/<TAG>/gguf/`（`*.gguf` と `Modelfile`）をこの PC に持ってきます。

```sh
cd runs/<TAG>/gguf && ollama create tabisaki-gemma -f Modelfile && cd -
./tabisaki ai use
```

## どこに何が置かれるか

どれも `.gitignore` 済みで、リポジトリには入りません。

| 場所 | 中身 |
| --- | --- |
| `.tabisaki/venv/` | 学習の道具（torch・transformers・peft・Unsloth）。`TABISAKI_VENV` で変えられます |
| `.tabisaki/llama.cpp/` | GGUF にする道具。`LLAMA_CPP` で変えられます |
| `.tabisaki/ai/choice.json` | 選んだモデルと出来上がりの名前 |
| `.tabisaki/ai/config.json` | `train` が書いた設定ファイル（消してもまた作られます） |
| `.tabisaki/ai/last-run.json` | 最後の学習 |
| `.tabisaki/ai/ollama-serve.log` | `setup`・`train` が裏で起こした Ollama の出力 |
| `.tabisaki/training/` | 学習データ（`tools/export_training_data.mjs` が書く） |
| `runs/<TAG>/` | 学習の結果（LoRA・足し込んだもの・GGUF・採点） |
| `~/.cache/huggingface/` | 元のモデルの重み（Hugging Face が置く） |

消すときは `rm -rf .tabisaki/venv .tabisaki/llama.cpp runs/` と `ollama rm tabisaki-gemma`。

## うまくいかないとき

| 出ること | 直しかた |
| --- | --- |
| `venv を作れませんでした` | Ubuntu なら `sudo apt install python3-venv` |
| `GPU はあるのに torch から CUDA が見えません` | NVIDIA のドライバーを新しくする。WSL2 は Windows 側のドライバーを入れる（WSL の中には入れない） |
| `This version requires zstd`（Ollama を入れるとき） | `sudo apt-get install zstd` |
| `Ollama が動いていません` | `ollama serve` を別の端末で。macOS はアプリを起動 |
| `llama-quantize なし（Q8_0 にします）` | 動きます。Q4_K_M にするなら cmake と C++ のコンパイラ（Ubuntu は `sudo apt install cmake build-essential`、macOS は `xcode-select --install` と `brew install cmake`、または `brew install llama.cpp`）を入れて `./tabisaki ai setup` |
| 学習の途中で `CUDA out of memory` | 小さいモデルにするか、`./tabisaki ai choose <呼び名> --4bit` |
| Hugging Face から「匿名での取得が多い」と出て遅い | `hf auth login`（またはトークンを `HF_TOKEN` に）。Gemma 4 は同意の手続きなしで取れます |
| Gemma 以外のモデルで `LoRA を付ける層が見つかりません` | 層の名前が q_proj などと違うモデルです。いまは対応していません |

確かめたこと（2026-12、GPU の無い Linux）: 試験用の小さなモデル（`tiny-random/gemma-4-e`）で
`setup` → `train --quick`（学習・GGUF の Q8_0・Ollama 0.40 への登録・採点）→ `use`（Ollama が答える）まで通りました。
NVIDIA の GPU（Unsloth）・Mac（MPS）での本番の学習と、Gemma 以外のモデルは、まだ実際の機械で回していません。
