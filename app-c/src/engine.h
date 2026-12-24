/* 旅さき（C 版）— 行き先を選ぶ仕組み
 *
 * 画面とは切り離してあり、SDL にも頼りません（tests/engine_test.c から
 * そのまま試せます）。収録は src/data_gen.c（tools/gen_data.py が作る）。
 *
 * 「AI」といっても大きな言語モデルではありません。希望の文から気分・季節・
 * 日数・出発地を読み取り、エリアごとに点数をつけて上から選びます。
 * 通信はしないので、圏外でも同じ答えが出ます。
 */
#ifndef TABISAKI_ENGINE_H
#define TABISAKI_ENGINE_H

#include <stdint.h>

/* 気分（ジャンル）のビット。tools/gen_data.py の G と同じ並び。 */
enum {
    G_ONSEN = 1 << 0, G_NATURE = 1 << 1, G_HISTORY = 1 << 2, G_SEA = 1 << 3,
    G_CITY = 1 << 4, G_FOOD = 1 << 5, G_ART = 1 << 6, G_VIEW = 1 << 7,
    G_FAMILY = 1 << 8
};
#define GENRE_COUNT 9

/* スポットのしるし。tools/gen_data.py の T と同じ並び。 */
enum {
    T_HERITAGE = 1 << 0, T_SAKURA = 1 << 1, T_AUTUMN = 1 << 2, T_FLOWERS = 1 << 3,
    T_NIGHT = 1 << 4
};

typedef struct {
    const char *name, *category, *desc;
    float lat, lng;
    int dwell;            /* 滞在の目安（分） */
    int open, close;      /* 開く・閉まる時（時）。分からなければ -1 */
    int fee;              /* 料金（円）。分からなければ -1 */
    uint32_t genres, tags;
    int fame;             /* 2 = 定番中の定番、1 = 名の知れた */
    const char *season1;  int s1_from, s1_to;   /* 見頃（月日 MMDD） */
    const char *season2;  int s2_from, s2_to;
} Spot;

typedef struct {
    const char *id, *name, *pref, *tagline, *desc, *station;
    float lat, lng;       /* 玄関口の駅 */
    uint32_t genres;
    int first, count;     /* SPOTS[first .. first+count) */
} Region;

extern const Spot SPOTS[];
extern const int SPOT_COUNT;
extern const Region REGIONS[];
extern const int REGION_COUNT;

/* 出発地 */
typedef struct { const char *name; float lat, lng; } Origin;
extern const Origin ORIGINS[];
extern const int ORIGIN_COUNT;

/* 気分の名前（画面の札） */
typedef struct { uint32_t bit; const char *label; } GenreLabel;
extern const GenreLabel GENRES[GENRE_COUNT];

/* 日程 */
enum { DAYS_DAYTRIP = 1, DAYS_ONE_NIGHT = 2, DAYS_LONG = 3 };

typedef struct {
    char text[512];       /* 希望の文（そのまま） */
    uint32_t genres;      /* 札で選んだ気分 */
    int days;             /* DAYS_* */
    int origin;           /* ORIGINS の番号 */
    int month, day;       /* 今日（見頃の判定に使う） */
} Query;

/* 希望の文を読んだ結果 */
typedef struct {
    uint32_t genres;      /* 文から読めた気分（札のぶんは入れない） */
    uint32_t tags;        /* 紅葉・桜など */
    int days;             /* 0 = 文に書いていない */
    int origin;           /* -1 = 文に書いていない */
    int region;           /* -1 = 書いていない。書いてあればそのエリア */
    char pref[32];        /* 県の名前（空 = 書いていない） */
    int family, couple, relax;
} Parsed;

#define REASON_MAX 4
typedef struct {
    int region;           /* REGIONS の番号 */
    float score;
    int minutes;          /* 出発地からの移動の目安（分） */
    char reasons[REASON_MAX][96];
    int reason_count;
} Suggestion;

#define SUGGEST_MAX 12
typedef struct {
    Suggestion items[SUGGEST_MAX];
    int count;
    Parsed parsed;
    uint32_t genres;      /* 札と文を合わせた気分 */
    int days, origin;
} Result;

void engine_parse(const Query *q, Parsed *out);
void engine_suggest(const Query *q, Result *out);

/* 二点の距離（km）と、移動の目安（分）。鉄道と飛行機を距離で切り替えます。 */
double engine_km(double lat1, double lng1, double lat2, double lng2);
int engine_travel_minutes(double km);
/* 「新幹線・特急」「飛行機」など、目安の乗り物の名前 */
const char *engine_travel_mode(double km);

/* 回りかた */
#define PLAN_MAX 16
typedef struct {
    int spot;             /* SPOTS の番号 */
    int day;              /* 1, 2, 3 */
    int arrive, leave;    /* 0 時からの分 */
    int move_min;         /* ひとつ前からの移動（分）。その日の最初は駅から */
    int walk;             /* 1 = 歩いて行ける距離 */
    int lunch_after;      /* 1 = このあとにお昼（50分） */
} PlanStop;

typedef struct {
    PlanStop stops[PLAN_MAX];
    int count;
    int days;
    int travel_min;       /* 出発地 → 玄関口の駅 */
    int day_start[3], day_end[3];   /* 各日の駅に着く・駅を出る時刻 */
} Plan;

void engine_plan(int region, int days, int origin, uint32_t genres, Plan *out);

/* 見頃か（今日が MMDD の範囲に入るか） */
int engine_in_season(const Spot *s, int month, int day, const char **label);

/* 「1時間40分」のように書く */
void engine_format_minutes(int min, char *buf, int n);

#endif
