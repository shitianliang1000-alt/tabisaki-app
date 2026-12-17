# 変更の履歴

旅さきの、利用者から見える変更をまとめます。細かい変更はプルリクエスト（PR）の一覧を見てください。
版の付けかたは [docs/releases.md](./docs/releases.md) にあります。

書きかた: 新しい PR をマージしたら「まだ版にしていない変更」に1行足します。
版を出すときに、その見出しを版の番号と日付に変えます。

## まだ版にしていない変更

- clone したら `./tabisaki ai start` だけで、自分の PC に AI を導入して学習（ファインチューニング）し、`./tabisaki plan --local` で使えるようにしました。PC を調べて（`ai doctor`）、元にするモデルを自分で選び（`ai choose e4b`・Hugging Face の名前も可。PC に合うものを勧めます）、学習の道具と llama.cpp・Ollama を入れ（`ai setup`）、学習から Ollama への登録・採点まで回して（`ai train`）、CLI の設定を向けます（`ai use`）。Apple シリコンの GPU（MPS）でも学習できるようにしました（[docs/local-ai.md](./docs/local-ai.md)）
- 現在地を初めて使う前に、使いみち（近い駅を出発地に入れる・着いたかを見る）と「送らない・保存しない」を出して同意をいただくようにしました（設定で取り消せます）。端末の中の旅程・チャット・感想は3か月（90日）で消えます。プライバシーポリシー（`/privacy.html`）を足しました（[docs/privacy.md](./docs/privacy.md)、#446）
- アプリから共有した旅程のリンクを、アプリが無い人も読めるページ（`/trip`）で開くようにしました。前の Web 版のリンク（`/app?p=…`・`/app#t=…`・`/#t=…`）も、404 にせずここへ移します。旅程はリンクの中だけにあり、どこにも保存しません。あわせて、紹介ページの下のページが携帯の幅で横に 59px はみ出していたのを直しました（#514・#515）
- エリアページで、収録の説明が読めないスポット 3,974 件に、ウィキペディアの記事の書き出しを記事へのリンクと「CC BY-SA 4.0」つきで添えるようにしました。エリアページの説明なしは 46.6% から 39.4% に減りました。ウィキペディアとの結び付きも取り直し、説明文のあるスポットは 53.5% から 59.5% になりました（[docs/area-quality.md](./docs/area-quality.md)、#428・#422）
- スポットに自分だけのタグ・評価・メモを付け、行った日と行きたい場所を残せるようにしました（`./tabisaki tag add 清水寺 紅葉`・`rate`・`memo`・`visited`・`wishlist`・`mine`）。手元の `~/.tabisaki/personal.json` にだけ書き、公式の収録やユーザーKBには混ぜません。JSON・CSV で書き出せます（[docs/personal.md](./docs/personal.md)、#356）
- 旅程を CSV で書き出せるようにしました（`./tabisaki plan … --output=csv`）。Excel・Google スプレッドシート・Notion にそのまま取り込めます（[docs/integrations.md](./docs/integrations.md)、#378）
- ほかのアプリから旅程づくりを呼ぶ JavaScript の SDK（`packages/sdk`、型つき・やり直しとエラーの形を決めたもの）を足しました（[docs/sdk.md](./docs/sdk.md)、#377）
- 分類が「観光名所」のままだったスポットのうち、名前で種類がはっきり分かる 654 件を、寺院・神社・博物館・城・温泉・展望台・市場などに直しました。エリアページの「名前と分類の食い違い」は 1,137 件から 561 件に減りました。説明なし・短い・食い違いの割合が基準より悪くなったら、CI で止まります（[docs/area-quality.md](./docs/area-quality.md)、#428）
- チャットのネット検索で、Brave の LLM Context API を使えるようにしました（中継に `BRAVE_API_KEY` を入れたとき）。本文から抜いた文を1回の往復で受け取るので速く、断られたら Tavily → Wikipedia と下ります。中継の検索の控えは、Upstash の Redis を設定すれば全部のデータセンターで分け合えます（[docs/cache.md](./docs/cache.md)、#438）
- スポットの属性タグを8つの軸（すること・場所の性格・時間帯と季節・行きかた・誰と・体の負担・料金・特別）にまとめ、収録の全スポットに付くようにしました。分類・説明文・名前・OpenStreetMap の料金と車いす情報から付けます。`./tabisaki kb tags` で一覧と件数、`--tag=activity:bathing,time:autumn` で絞り込めます。付きかたと誤りの疑いは `node tools/tag_report.mjs` で数えます。使われていなかった `kb/tags-*.json`（約4MB）と `tools/auto_tag.mjs` は消しました（[docs/tags.md](./docs/tags.md)、#424）
- 旅程ファイルの検査と書きかたの統一を足しました。`./tabisaki lint trip.yaml` は形のまちがい・時刻の前後・過ぎた日付・休みの日・遠すぎる移動・収録に無い名前などを、まちがい／注意／形に分けて出し（`--strict`・`--output=json`）、`./tabisaki fmt --write trip.yaml` は項目の並び・字下げ・引用を決まった形にします（何度かけても同じ。`--check` は CI 向け）（[docs/journey-as-code.md](./docs/journey-as-code.md)、#364）
- 歴史的旅程DB を足しました。東海道五十三次の55の節（宿場の位置・日本橋からの道のり・最寄り駅・見どころ・難所）を GeoJSON で持ち、現代の交通でたどるときの区間と日数の目安を出します（`./tabisaki route historical --name=旧東海道 [--geojson=…]`）。研究エージェントの `search_historical_route` も宿場を位置つきで返します。中山道などは同じ形で足せます（[docs/survival-journeys.md](./docs/survival-journeys.md)、#432）
- 最長片道切符の経路で、ある駅に途中下車して滞在したあと、その日のうちに宿のある町まで生還できるかを判定し、いちばん長く居られる時間も出すようにしました（`./tabisaki route survive --from=稚内 --stop=名寄 --arrive=10:00 --stay=120`）。時刻表（GTFS-JP）を渡すと接続スキャンで厳密に、渡さなければ目安ダイヤで判定し、そう明記します。あわせて、東海道五十三次の宿場を錨にして、現代の鉄道と徒歩で N 日に圧縮した一筆書きの旅程を組めるようにしました（`./tabisaki route tokaido --days=3 --html=tokaido.html`。宿場ごとに本陣跡・関所・一里塚などの見どころを選びます）（[docs/survival-journeys.md](./docs/survival-journeys.md)）
- 太陽の方位と高さを手元で計算して、立ち寄りの順番を、順光や夕景で着く回り方に並べ替える「順光ルーティング」を足しました（`./tabisaki light "鎌倉でお寺と海"`）。営業時間と帰りの時刻は守り、最後が展望台や海なら夕景の時刻まで待ちます。`./tabisaki light --spot=松本城 --from=松本駅` で、その日の順光の時間・日の入り・シルエットの撮りどきが出ます。手元の API は `POST /v1/plan?opt=light`。標高データはまだ無いので、地平線は平らとみなしています（[docs/helios.md](./docs/helios.md)）
- 同行者のこだわりがぶつかったとき（「歴史巡りしたい」「食べ歩きしたい」「休みたい」）、時間帯を割り振るのではなく、徒歩10分圏に全員の望みが同居する場所を探す「Git-Merge Travel」を足しました（`./tabisaki merge --branch="A:歴史巡りしたい" --branch="B:食べ歩きしたい" --area=鎌倉`）。各自の一番が離れていれば CONFLICT と出し、満足度の積がいちばん大きい（ナッシュ交渉解）徒歩圏を選びます。1人ずつのこだわりは `tabisaki merge fork` で URL に入る文字列（ブランチ）になり、アカウントもサーバーの保存も要りません。`--plan` で合流した場所をめぐる旅程も組みます。手元の API は `GET /v1/merge?merge=…&with=…`（[docs/git-merge-travel.md](./docs/git-merge-travel.md)）
- 出かける前に、旅程へ電車の遅れ・滞在の延長・急な雨をわざと入れて 1,000 回たどり、最後まで回りきれる確率と、崩れの元になる立ち寄り（単一障害点）を出す「カオス・テスト」を足しました（`./tabisaki chaos "鎌倉でお寺と海"`。ゆったり・王道・探索の3案を比べます）。`--capsule=trip.html` を付けると、「+15分」「+30分」「急な雨」のときの組み直しを出発前に全部計算し、圏外でも開ける1枚の HTML に書き出します。手元の API は `POST /v1/plan?chaos_test=1&compile_fallback=true` です（[docs/chaos-test.md](./docs/chaos-test.md)）
- 乗り換えの空き時間に、歩いて往復して乗り遅れずに戻れる立ち寄り先を出す「隙間時間レーダー」を足しました（`./tabisaki gap --at=松本駅 --min=43`、手元の API は `GET /v1/gap`）。往路の徒歩・最小滞在・復路の徒歩・乗車の余裕（既定7分）の合計が残り時間に収まるものだけを出し、`--time` を付ければ営業時間と最終入場も確かめて戻る時刻まで出します。この旅でもう続いた種類（`--visited=寺社`）は後ろに回します。徒歩はまだ直線距離×1.3の目安です（[docs/gap-radar.md](./docs/gap-radar.md)）
- ls8h に入っていないバス（両備・岡電・和歌山バス・ことでんバス・佐賀県の路線バス・長崎県営バス・秋田中央交通・沖縄バス・東陽バスなど 18 本）の時刻を、旅さきの中継の中で引けるようにしました（旅さきのバス時刻表）。バス1本と1回乗り換えを探し、ls8h・Transitous と同時に聞いて早く着くほうを選びます。時刻表の出典は著作権表記のページと答えに自動で付きます。あわせて、Worker の入口から数を export していたせいで、新しい版が起動しなかった問題を直しました（[docs/bus-timetable.md](./docs/bus-timetable.md)）
- 手元の OpenTripPlanner に読ませる時刻表（GTFS-JP）を、1本のコマンドで集めて・検査して・組み立て直せるようにしました（`bash tools/otp_pipeline.sh`）。県を書けば GTFS データリポジトリの一覧から範囲の時刻表を自動で選び、公開日が変わったものだけ落とし、壊れているもの・期限切れは理由を書いて外します。2つ目の地域として富山（時刻表 23本）を足しました。全国 572本を検査して、収録のスポットのそばに便のある停留所があるかを県ごとにまとめました（[docs/gtfs-pipeline.md](./docs/gtfs-pipeline.md)・[docs/gtfs-coverage.md](./docs/gtfs-coverage.md)、#430）
- 収録のデータを、項目ごとに「どこから来たか」で追えるようにしました（Wikipedia・OpenStreetMap・Wikidata・Yahoo! JAPAN・国土地理院・旅さきの独自データなど）。旅程の Markdown・カレンダー（.ics）・画面には、その旅程が使ったデータの出典が自動で付きます。旅程の JSON と API、スポットの書き出しには、出どころ・ライセンス・書くべき表記をまとめた `license_summary` が入ります。収録を出どころごとに分けた形へ移す道具と手順も用意しました（[docs/data-provenance.md](./docs/data-provenance.md)、#426）
- スポットどうしの関係を書きとめ（`./tabisaki spot relate`。一緒に回る・どちらか・先に行く・中にある）、近くにかたまっているスポットをまとめ（`spot cluster`）、直線の距離がいちばん短くなる回る順番を出し（`spot route`）、ほかに比べて収録の少ない地域と分類を探せます（`spot gap`）。距離は直線で、移動の時間ではないことを毎回出します（[docs/user-kb.md](./docs/user-kb.md#関係かたまり回る順番足りないところ)、#357）
- 旅程ファイルを、時計を進めながらたどって確かめられるようにしました（`./tabisaki simulate trip.yaml --delay=20% --late=15`。電車の遅れ・寝坊・行ったら休みだった、を出かける前に試せます。通信はしません）。予報を見て、雨の時間に屋外へ行く予定を屋内に入れ替えた案も出せます（`./tabisaki replan trip.yaml --weather-check`。天気が取れなければ旅程は変えず、`must_visit` の場所は入れ替えず、元のファイルは書き換えません。cron で毎朝動かす書きかたも説明に入れました）（[docs/journey-as-code.md](./docs/journey-as-code.md)、#362）
- ユーザーKB に書くたびに履歴を残し、取り消せるようにしました（`./tabisaki spot history`・`undo`・`redo`）。項目ごとに、いつ・どのコマンドで入った値かを調べられます（`spot blame`）。名前を付けて中身を取っておき、戻せます（`kb snapshot`）。スクリプトでまとめて直せます（`spot batch`。`--apply` を付けるまでは試すだけで、まちがいが1つでもあれば1つも書きません。スクリプトは別スレッドの囲いの中で動かします）。git が入っていれば、書くたびにコミットもできます（`kb git init`。git が無くても、ほかは全部動きます）（[docs/user-kb.md](./docs/user-kb.md#履歴取り消しスナップショット)、#360）
- `./tabisaki … | head` のように、読む側が先に閉じても落ちないようにしました
- ユーザーKB を分けて、切り替えて、比べて、まとめられるようにしました（`./tabisaki kb fork`・`switch`・`diff`・`merge`・`validate`・`stats`）。まとめるときは、分かれたときの中身と比べて、片方だけが変えたところは自動で取り込み、両方が同じ項目を別の値にしたところだけを聞きます。競合が残っているうちは書き込まず、途中でやめても続きから解けます。別の端末の `overlay.json` も取り込めます。`kb switch` で決めたユーザーKB は、`plan` にも重なります（[docs/user-kb.md](./docs/user-kb.md#分ける比べるまとめる)、#358）
- 公式の収録に手を入れずに、自分でスポットを足す・直す・消すユーザーKB を、端末から使えるようにしました（`./tabisaki spot add`・`edit`・`rm`・`restore`・`list`・`dedup`、`plan --kb=mine`）。CSV（Shift_JIS も）・GeoJSON・Google マイマップの KML から取り込み、書き出せます。消すのは印を付けるだけで、書くたびに控えを取ります（[docs/user-kb.md](./docs/user-kb.md)、#355）
- 国土数値情報の非商用データ（バス停 P11・観光資源 P12・文化施設 P27）を、Cloudflare の Workers KV（無料プランの中、カード登録なし）に置いて中継の中だけで使えるようにしました。中継が返すのは「歩ける距離にバス停があるか」「その名前が近くに載っているか」の true/false だけで、名前や座標は返しません。山のスポットでは、近くにバス停があればその場所のまま乗り換え検索に聞くようになります。管理画面から入れる手順とコマンドの道具は [docs/private-kb.md](./docs/private-kb.md) にあります（リポジトリに残すのはパラメータだけ）
- 今日・明日の旅では、行き先に気象庁の注意報・警報が出ていれば旅程に出すようにしました（大雨・土砂災害・暴風・大雪など。2026年5月からの「危険警報」にも対応）。どの旅程にも、気象庁の警報のページと、ハザードマップと避難場所（国土地理院）への入口、「出発前に最新の情報を確かめ、避難の呼びかけが出たら避難を優先してください」の一文を添えます。位置情報は使わず、行き先の府県だけで調べます（#448）
- 中継（Cloudflare Worker）を、ほかの人に使い込まれにくくしました。IPv6 は /64 ごとにまとめて数え（末尾を変えても枠が増えません）、AI・経路のようにお金や無料枠を使う入口には、全員の合計で1日の上限（既定 40,000 点）を置きました。上限に当たると「今日の上限に達しました。日本時間の0時に戻ります」と出ます（#448）
- 自前モデルに学ばせるデータセットを作りました。旅の知恵（65項目）、道具を使う考えの流れ（ReAct。結果は本物の道具から取る 331件）、収録に無い・決めきれない・無理な要望への応じ方（49場面を手で書き、収録から型を足して 226件）と、そこから選んだ指示 500件です。学習用と確かめ用に分けてあり、学習データの書き出しに自動で入ります。あわせて、学習データで営業時間が「8.75時」と出ていたのを「8時45分」に直しました（[docs/datasets.md](./docs/datasets.md)、#433）
- 自前モデルの学習を、データから GGUF まで1本の手順で回せるようにしました。Gemma 4 E2B に LoRA（r=64）をかけ、Q4_K_M の GGUF にして Ollama に入れ、採点して、下限を割ったら不合格にします。Colab で「すべて実行」するノートブックもあります。重みの置き場所は Hugging Face Hub に決めました（Git LFS は無料の枠が小さいため）。GPU の機械は Colab Pro、大きいモデルのときだけ RunPod です（[docs/training.md](./docs/training.md)、#434）
- 乗り換え検索を、自分の機械で動かす OpenTripPlanner でも引けるようにしました。GTFS-JP の時刻表と OpenStreetMap の地図から「徒歩→バス→鉄道→徒歩」を1回で計算し、1回 0.15秒ほどで返ります。中継に `OTP_URL` を入れたときだけ、いちばん先に試します（範囲の外はいつもの検索へ回ります）。はじめの地域は熊本です（[docs/otp.md](./docs/otp.md)、#429）
- 「最長片道切符で旅したい」に、JR の路線網（4,249駅・営業キロ 17,427.8km）から実際の経路を出すようにしました。Rust で書いた専用のソルバーで、全国でも5秒で1万km ほどの経路が出ます（最長と確かめきるところまでは行かないので、「候補」と書き添えます）。「東京から」のように書けば、その駅から出ます。路線網は日本語版ウィキペディアの駅の記事から作り、CC BY-SA 4.0 です。いまは Node.js（CLI・API サーバー）だけで、サイトとアプリには入れていません（[docs/longest-ticket.md](./docs/longest-ticket.md)、#431）
- 収録の約3,900か所に、OpenStreetMap の営業時間・電話・公式サイト・車いすの可否を足しました（配布ファイルを手元で読みます。Overpass API は使いません）。営業時間が読み取れた約1,100か所は、分類の目安ではなく、その施設の時間と定休日で旅程を組みます。車椅子・ベビーカーを選ぶと、施設ごとの情報があれば先に使います。出典は © OpenStreetMap contributors（ODbL）です（#423）。
- 帰りの時刻を過ぎる旅程を出さないようにしました。最終日の昼食は、食べ終わってから帰って間に合うときだけ入り、入らないときは「移動の途中で」と書きます。遠くへの日帰りで立ち寄りが1つも入らない旅程、着く前に次の予定が始まる旅程、夕方に着く旅で2日目が消える旅程も直しました。成立率のベンチマークは、ランダムな頼みごとで 81.7% → 100% です（[docs/benchmarks.md](./docs/benchmarks.md)）
- 旅さきを映像で紹介するページ（tour.html）を足しました。実際の画面の録画とコードで描いた映像で、旅程ができるまでと、確かめていること（営業時間・天気・定番と穴場）を見せます。トップの「映像で見る」から開けます
- 国土数値情報の非商用データ（観光資源 P12 9,492件・文化施設 P27 3,609件・バス停留所 P11）を、公開の `kb/`・サイト・PHP 版・アプリから外しました。データは手元の `kb-private/` に移しただけで、消していません。公開の収録は 40,999件です（[docs/kokudo-licenses.md](./docs/kokudo-licenses.md)）
- GPU が無くても #435 の数字が取れるよう、Colab で「すべて実行」するだけのノートブックを足しました（[notebooks/gpu-eval.ipynb](./notebooks/gpu-eval.ipynb)）
- はじめの頼みに「どこ・いつ／何日・誰と」が書いていなければ、足りない分だけをチャットで聞くようにしました。書いてあることは聞き直しません。選択肢・「上記以外（自由に書く）」・チャットへの返信で答えられ、最後に読み取った内容と追加の要望（任意）を確かめてから組みます。「次からは聞かずに組む」で止められます（#440）
- 足りない条件を聞くときの選択肢を、頼んだ文と季節に合わせて AI（Gemma）が作るようにしました（「紅葉を見たい」なら「紅葉の山」「古い町並み」など）。出すのは方向性だけで、スポット名・地名の入った選択肢は収録の名前で引いて捨てます。「上記以外（自由に書く）」は必ず付き、AI が使えないときは決め打ちの選択肢のままです（#441）
- 開発者向けに、旅程ができるまでの工程を追う `./tabisaki trace` を足しました。Research Agent の考えと道具、収録のスポットID、経路の出どころ、裏取りの結果を流して出し、問題の起きた工程の見立てを出します。利用者の画面には出しません（[docs/dev-trace.md](./docs/dev-trace.md)）
- ネット検索の答えを1日覚えておき、同じ語は聞き直さないようにしました（アプリは端末の中、中継は Cloudflare の中。Redis は使いません）。管理画面に当たりの割合と時間が出ます（[docs/cache.md](./docs/cache.md)）
- 手元の LLM と自前のモデル（vLLM・Ollama など）に JSON を頼むとき、JSON Schema で出力をしばるようにしました（Guided Decoding）。道具の呼び出しの崩れを、しばりの有無で比べる `tools/tool_call_eval.mjs` を足しました（[docs/guided-decoding.md](./docs/guided-decoding.md)）
- 旅程を出す前の裏取りを必須にしました。立ち寄り・移動・AIの説明文を収録と時刻表に突き合わせ、確かめられないものは外すか、そう書きます。火山・山・水辺・冬の山道には、確かめ先の公的な窓口を書きます（[docs/architecture.md](./docs/architecture.md)）
- 収録の分類とエリアの取り違えを直しました（スキー場が「温泉」、美術館が「博物館」、千葉の博物館が東京のエリアに入る、など約1,700件）。清水寺のような有名どころが「穴場」に出ないようにし、休館中・閉館の場所を行き先から外しました。「紅葉」「夜景」「世界遺産」で探せるタグ、例年の見頃、定番の回り方（10本）を足しました
- 乗り換え検索で、駅すぱあと・NAVITIME・HERE・Transitous の API を使えるようにしました（中継の `POST /transit`。キーのあるものから順に試します。[docs/transit-apis.md](./docs/transit-apis.md)）
- アプリの乗り換え検索を中継の `/transit` に切り替えました。キーが無くても Yahoo!路線情報で引けない区間は Transitous で引き直し、旅程には答えた API の名前が出ます
- **ライセンスを The Unlicense から PolyForm Noncommercial License 1.0.0 に変えました（商用利用はできません）。** これより前に公開した版は Unlicense のままです。収録データは、それぞれの提供元の条件に従います

- リポジトリの運用を整えました: Issue・PR のひな形、[CONTRIBUTING.md](./CONTRIBUTING.md)、[SECURITY.md](./SECURITY.md)、行動規範、この履歴、版の付けかた、これからの計画（[docs/roadmap.md](./docs/roadmap.md)）
- 知識ベースの点検（`tools/kb_check.mjs`）を足し、PR ごとと週に1回走らせるようにしました
- 端末から旅程を組む `./tabisaki plan` と、Node.js から使う入口 `packages/core` を足しました（[docs/cli-usage.md](./docs/cli-usage.md)）
- 組んだ旅程を端末の中でキーボードだけで見る `./tabisaki tui` を足しました
- 旅程を YAML のファイルに書いて組む・確かめる・比べる・文にする `./tabisaki build / test / diff / narrate` を足しました（[docs/journey-as-code.md](./docs/journey-as-code.md)）
- 手元用の API サーバー（`POST /plan`、`docker compose up`）を足しました（[docs/self-hosting.md](./docs/self-hosting.md)）
- API サーバーに鍵（`TABISAKI_API_TOKEN`）・`/v1/` の道・CORS の許可リスト・要求番号（`X-Request-Id`）を足しました。127.0.0.1 以外で待ち受けるときは、鍵が無いと起動しません（[docs/api.md](./docs/api.md)）
- 組んだ旅程を CalDAV のカレンダー（Nextcloud・iCloud・Fastmail など）に書く `./tabisaki sync` と、`--output=ics` を足しました。同じ旅は上書きし、`--remove` で消せます（[docs/calendar-and-voice.md](./docs/calendar-and-voice.md)）
- 声で希望を伝えられるようにしました: Web 版は入力欄のマイク（聞き取った文は欄に入れるだけで送りません）、端末は手元の whisper.cpp を使う `./tabisaki voice-plan`
- 端末版にプラグイン（第1版）を足しました。旅程のひな形と行き先の除外を JSON で足せます。コードは動かさず、`tabisaki plugins trust` で控えたものだけを読みます（[docs/plugins.md](./docs/plugins.md)）
- README の古い説明（⚙ 設定からキーを入れる、など）を今のつくりに合わせました
- 経路・天気・地名・スポットの取り口を差し替えられるようにしました。キー不要の `mock` と通信しない `off` もあります（[docs/data-providers.md](./docs/data-providers.md)）
- README と CONTRIBUTING を [UTM](https://github.com/utmapp/UTM) の文書の形（短い README と、くわしい内容を `docs/` に分ける）にそろえました
- 旅程を組む部分（59ファイル）を `js/` から `packages/core/src/` へ移しました。Web 版・CLI・TUI・API が同じファイルを使います（[packages/core/README.md](./packages/core/README.md)）。画面の動きは変わりません
- 旅程を英語でも出せるようにしました（`./tabisaki plan --lang=en`、API の `"lang": "en"`）。翻訳の決まりと送りかたは [docs/i18n.md](./docs/i18n.md)、点検は `tools/i18n_check.mjs` です
- 行ってきた旅の「見込みと違ったところ」を、任意で端末の中に残せるようにしました。送るのは利用者が GitHub の画面で自分で送ったときだけです（[docs/feedback.md](./docs/feedback.md)）
- 手元の LLM（Ollama など）で旅程を組めるようにしました（`./tabisaki plan --local`、確かめとモデルの取得は `./tabisaki local setup --pull`。[docs/local-llm.md](./docs/local-llm.md)）
- 知識ベースを地域ごとに切り出し（`./tabisaki kb extract --region=関東`）、似たスポットを探せるようにしました（`./tabisaki similar "清水寺"`。[docs/kb-extract.md](./docs/kb-extract.md)）

## 0.1.0 — 2026-10-25（最初の版にする予定のところ）

ここまでに入った主な変更です（タグはまだ付けていません）。

### 2026-10-22 〜 25: 公開のしかたを変えた

- GitHub Pages をやめ、Cloudflare Worker と PHP 版（InfinityFree）で公開するように（#161）
- 動く紹介のトップ（`/`）とチャットの画面（`/app`）、紹介ページ（#160・#161）
- 正式なアドレスを workers.dev に（#166）、404 のページ、トップの構造化データ（#164）
- 設定の画面をなくし、トップから書いてそのまま旅程を組めるように（#165）
- 試験が通ったものだけを公開する。圏外でのホーム画面からの起動を試験する（#153・#169）
- トップの見本のレイアウトのずれ（CLS）を直す（#168）

### 2026-10-11 〜 15: チャットの画面と AI

- 旅程づくりをチャットの画面に（#132〜#134）
- 質問か旅程の頼みかを AI が決め、旅行以外の質問にも答える（#139〜#144）
- AI は Gemma だけ。考え中の印、質問から「そこ行ってみたい」でプランへ（#147）
- 短いやりとりも「最近のチャット」に残す（#148）、Gemma のチャットでネット検索（#152・#154）
- 旅の目的（デート・アクティブ・のんびり・子どもと・学び）で選ぶ（#158）
- 上高地を独立したエリアに（#155）

### 2026-10-09 〜 10: データと経路

- 全国のスポット（約5万4千件）、写真・地図、都道府県のページ
- バス・飛行機の経路、名前の付いた長い旅（最長往復切符など）
- 著作権表記のページ（credits.html）
