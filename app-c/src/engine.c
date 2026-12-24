/* 旅さき（C 版）— 行き先を選ぶ仕組み。説明は engine.h。 */
#include "engine.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

const Origin ORIGINS[] = {
    {"札幌", 43.0687f, 141.3508f},
    {"仙台", 38.2601f, 140.8824f},
    {"東京", 35.6812f, 139.7671f},
    {"名古屋", 35.1709f, 136.8815f},
    {"金沢", 36.5781f, 136.6480f},
    {"大阪", 34.7025f, 135.4959f},
    {"広島", 34.3976f, 132.4753f},
    {"福岡", 33.5897f, 130.4207f},
    {"那覇", 26.2124f, 127.6792f},
};
const int ORIGIN_COUNT = (int)(sizeof ORIGINS / sizeof ORIGINS[0]);

const GenreLabel GENRES[GENRE_COUNT] = {
    {G_ONSEN, "温泉"}, {G_NATURE, "自然"}, {G_HISTORY, "歴史"},
    {G_SEA, "海"}, {G_CITY, "街歩き"}, {G_FOOD, "グルメ"},
    {G_ART, "アート"}, {G_VIEW, "絶景"}, {G_FAMILY, "子どもと"},
};

/* 文の中のことば → 気分・しるし */
typedef struct { const char *word; uint32_t genres, tags; } Word;
static const Word WORDS[] = {
    {"温泉", G_ONSEN, 0}, {"湯", G_ONSEN, 0}, {"露天", G_ONSEN, 0},
    {"自然", G_NATURE, 0}, {"山", G_NATURE | G_VIEW, 0}, {"ハイキング", G_NATURE, 0},
    {"登山", G_NATURE, 0}, {"森", G_NATURE, 0}, {"滝", G_NATURE, 0}, {"湖", G_NATURE, 0},
    {"高原", G_NATURE | G_VIEW, 0}, {"キャンプ", G_NATURE, 0}, {"花", G_NATURE, T_FLOWERS},
    {"歴史", G_HISTORY, 0}, {"寺", G_HISTORY, 0}, {"神社", G_HISTORY, 0}, {"城", G_HISTORY, 0},
    {"古都", G_HISTORY, 0}, {"お参り", G_HISTORY, 0}, {"世界遺産", G_HISTORY, T_HERITAGE},
    {"海", G_SEA, 0}, {"ビーチ", G_SEA, 0}, {"島", G_SEA | G_NATURE, 0}, {"港", G_SEA, 0},
    {"街", G_CITY, 0}, {"町並み", G_CITY | G_HISTORY, 0}, {"散歩", G_CITY, 0},
    {"買い物", G_CITY, 0}, {"ショッピング", G_CITY, 0}, {"食べ", G_FOOD, 0},
    {"グルメ", G_FOOD, 0}, {"ご飯", G_FOOD, 0}, {"ごはん", G_FOOD, 0}, {"市場", G_FOOD, 0},
    {"美術", G_ART, 0}, {"アート", G_ART, 0}, {"博物館", G_ART, 0}, {"建築", G_ART | G_HISTORY, 0},
    {"絶景", G_VIEW, 0}, {"景色", G_VIEW, 0}, {"眺め", G_VIEW, 0}, {"写真", G_VIEW, 0},
    {"夜景", G_VIEW, T_NIGHT}, {"紅葉", G_NATURE, T_AUTUMN}, {"もみじ", G_NATURE, T_AUTUMN},
    {"桜", G_NATURE, T_SAKURA}, {"花見", G_NATURE, T_SAKURA},
    {"子ども", G_FAMILY, 0}, {"子供", G_FAMILY, 0}, {"家族", G_FAMILY, 0},
    {"動物", G_FAMILY, 0}, {"水族館", G_FAMILY | G_SEA, 0},
};

static int contains(const char *hay, const char *needle) {
    return needle && *needle && strstr(hay, needle) != NULL;
}

double engine_km(double lat1, double lng1, double lat2, double lng2) {
    const double r = 6371.0, d2r = 3.14159265358979323846 / 180.0;
    double dlat = (lat2 - lat1) * d2r, dlng = (lng2 - lng1) * d2r;
    double a = sin(dlat / 2) * sin(dlat / 2) +
               cos(lat1 * d2r) * cos(lat2 * d2r) * sin(dlng / 2) * sin(dlng / 2);
    return 2 * r * atan2(sqrt(a), sqrt(1 - a));
}

/* 直線距離から、乗り継ぎを含めたおおよその所要時間。
 * 線路は直線よりおよそ 1.3 倍長く、乗り換えや待ちを足します。
 * 650km を超えると飛行機（空港までの行き来と手続きを含めて）にします。 */
int engine_travel_minutes(double km) {
    double route = km * 1.3, h;
    if (km < 12) h = 0.25 + km / 25.0;
    else if (km < 80) h = 0.4 + route / 55.0;
    else if (km < 200) h = 0.6 + route / 85.0;
    else if (km < 650) h = 0.7 + route / 190.0;
    else h = 2.6 + km / 700.0;
    return (int)(h * 60.0 / 5.0 + 0.5) * 5;
}

const char *engine_travel_mode(double km) {
    if (km < 12) return "電車・バス";
    if (km < 80) return "電車";
    if (km < 200) return "特急・電車";
    if (km < 650) return "新幹線・特急";
    return "飛行機";
}

void engine_format_minutes(int min, char *buf, int n) {
    if (min < 60) snprintf(buf, (size_t)n, "%d分", min);
    else if (min % 60 == 0) snprintf(buf, (size_t)n, "%d時間", min / 60);
    else snprintf(buf, (size_t)n, "%d時間%d分", min / 60, min % 60);
}

static int mmdd_in(int md, int from, int to) {
    if (!from || !to) return 0;
    if (from <= to) return md >= from && md <= to;
    return md >= from || md <= to;          /* 年をまたぐ */
}

int engine_in_season(const Spot *s, int month, int day, const char **label) {
    int md = month * 100 + day;
    /* 見頃の2週間前から「もうすぐ」として扱う */
    int early = md + 14; if (early % 100 > 31) early = (early / 100 + 1) * 100 + early % 100 - 31;
    if (early > 1231) early -= 1200;
    if (s->season1 && (mmdd_in(md, s->s1_from, s->s1_to) || mmdd_in(early, s->s1_from, s->s1_to))) {
        if (label) *label = s->season1;
        return 1;
    }
    if (s->season2 && (mmdd_in(md, s->s2_from, s->s2_to) || mmdd_in(early, s->s2_from, s->s2_to))) {
        if (label) *label = s->season2;
        return 1;
    }
    return 0;
}

void engine_parse(const Query *q, Parsed *p) {
    memset(p, 0, sizeof *p);
    p->origin = -1;
    p->region = -1;
    const char *t = q->text;
    if (!*t) return;

    for (size_t i = 0; i < sizeof WORDS / sizeof WORDS[0]; i++)
        if (contains(t, WORDS[i].word)) { p->genres |= WORDS[i].genres; p->tags |= WORDS[i].tags; }

    if (contains(t, "日帰り") || contains(t, "半日") || contains(t, "サクッと")) p->days = DAYS_DAYTRIP;
    if (contains(t, "1泊") || contains(t, "一泊") || contains(t, "１泊")) p->days = DAYS_ONE_NIGHT;
    if (contains(t, "2泊") || contains(t, "二泊") || contains(t, "２泊") || contains(t, "3泊") ||
        contains(t, "三泊") || contains(t, "連休") || contains(t, "長め")) p->days = DAYS_LONG;

    if (contains(t, "子ども") || contains(t, "子供") || contains(t, "家族")) p->family = 1;
    if (contains(t, "デート") || contains(t, "カップル") || contains(t, "ふたり") || contains(t, "二人")) p->couple = 1;
    if (contains(t, "のんびり") || contains(t, "ゆっくり") || contains(t, "癒") || contains(t, "疲れ")) p->relax = 1;

    /* 「大阪から」「東京発」 */
    for (int i = 0; i < ORIGIN_COUNT; i++) {
        char a[64], b[64];
        snprintf(a, sizeof a, "%sから", ORIGINS[i].name);
        snprintf(b, sizeof b, "%s発", ORIGINS[i].name);
        if (contains(t, a) || contains(t, b)) p->origin = i;
    }

    /* エリアの名前（長いものを優先）。出発地として書いた街は外す。 */
    size_t best = 0;
    for (int i = 0; i < REGION_COUNT; i++) {
        const char *n = REGIONS[i].name;
        size_t len = strlen(n);
        if (len < 6 || len <= best) continue;    /* 2文字未満は取りちがえが多い */
        const char *hit = strstr(t, n);
        if (!hit) continue;
        if (p->origin >= 0 && strncmp(hit + len, "から", 6) == 0) continue;
        best = len;
        p->region = i;
    }
    /* 県の名前（「京都府」「長野」） */
    for (int i = 0; i < REGION_COUNT && !p->pref[0]; i++) {
        const char *pf = REGIONS[i].pref;
        char base[32];
        snprintf(base, sizeof base, "%s", pf);
        size_t L = strlen(base);
        /* 末尾の 都・道・府・県 を外した形でも探す（北海道はそのまま） */
        if (L > 3 && strcmp(pf, "北海道") != 0) base[L - 3] = 0;
        const char *hit = contains(t, pf) ? strstr(t, pf) : (strlen(base) >= 6 ? strstr(t, base) : NULL);
        if (!hit) continue;
        if (p->origin >= 0 && strstr(hit, "から") == hit + strlen(base)) continue;
        snprintf(p->pref, sizeof p->pref, "%s", pf);
    }
}

static int popcount(uint32_t x) { int n = 0; while (x) { n += (int)(x & 1); x >>= 1; } return n; }

static void add_reason(Suggestion *s, const char *text) {
    if (s->reason_count >= REASON_MAX) return;
    for (int i = 0; i < s->reason_count; i++) if (strcmp(s->reasons[i], text) == 0) return;
    snprintf(s->reasons[s->reason_count++], sizeof s->reasons[0], "%s", text);
}

static const char *genre_label(uint32_t bit) {
    for (int i = 0; i < GENRE_COUNT; i++) if (GENRES[i].bit == bit) return GENRES[i].label;
    return "";
}

static int cmp_suggestion(const void *a, const void *b) {
    float d = ((const Suggestion *)b)->score - ((const Suggestion *)a)->score;
    return d > 0 ? 1 : d < 0 ? -1 : 0;
}

void engine_suggest(const Query *q, Result *out) {
    memset(out, 0, sizeof *out);
    engine_parse(q, &out->parsed);
    const Parsed *p = &out->parsed;
    uint32_t want = q->genres | p->genres;
    if (p->family) want |= G_FAMILY;
    if (p->couple && !want) want = G_VIEW | G_ART | G_CITY;
    if (p->relax) want |= G_ONSEN;
    int days = p->days ? p->days : (q->days ? q->days : DAYS_DAYTRIP);
    int origin = p->origin >= 0 ? p->origin : q->origin;
    if (origin < 0 || origin >= ORIGIN_COUNT) origin = 2;
    out->genres = want;
    out->days = days;
    out->origin = origin;

    static Suggestion all[4096];
    int n = 0;
    const Origin *o = &ORIGINS[origin];
    for (int r = 0; r < REGION_COUNT && n < (int)(sizeof all / sizeof all[0]); r++) {
        const Region *rg = &REGIONS[r];
        if (p->pref[0] && strcmp(rg->pref, p->pref) != 0 && p->region != r) continue;
        Suggestion s;
        memset(&s, 0, sizeof s);
        s.region = r;
        double km = engine_km(o->lat, o->lng, rg->lat, rg->lng);
        s.minutes = engine_travel_minutes(km);
        float score = 0;

        /* 気分に合うスポットの多さ */
        int match[GENRE_COUNT] = {0};
        int fame = 0, season_hits = 0, tag_hits = 0;
        const char *season_label = NULL;
        for (int k = 0; k < rg->count; k++) {
            const Spot *sp = &SPOTS[rg->first + k];
            fame += sp->fame == 2 ? 3 : 1;
            for (int g = 0; g < GENRE_COUNT; g++) if (sp->genres & GENRES[g].bit) match[g]++;
            const char *lab = NULL;
            if (engine_in_season(sp, q->month, q->day, &lab)) { season_hits++; season_label = lab; }
            if (p->tags & sp->tags) tag_hits++;
        }
        score += (float)(fame > 24 ? 24 : fame) * 0.35f;

        if (want) {
            int wanted = 0, covered = 0, any = 0;
            char names[64] = "";
            for (int g = 0; g < GENRE_COUNT; g++) {
                if (!(want & GENRES[g].bit)) continue;
                wanted++;
                if (match[g]) {
                    covered++;
                    if (strlen(names) + strlen(GENRES[g].label) + 4 < sizeof names) {
                        if (names[0]) strcat(names, "・");
                        strcat(names, GENRES[g].bit == G_FAMILY ? "子ども向け" : GENRES[g].label);
                    }
                }
                score += (float)(match[g] > 5 ? 5 : match[g]) * 1.4f;
            }
            for (int k = 0; k < rg->count; k++) if (SPOTS[rg->first + k].genres & want) any++;
            score += wanted ? 14.0f * (float)covered / (float)wanted : 0;
            if (covered < wanted) score -= 6.0f * (float)(wanted - covered);
            if (any) {
                char buf[96];
                snprintf(buf, sizeof buf, "%sの見どころ %dか所", names, any);
                add_reason(&s, buf);
            }
        }
        if (season_hits && !tag_hits) {
            score += 2.0f + (float)(season_hits > 3 ? 3 : season_hits) * 1.0f;
            char buf[64];
            snprintf(buf, sizeof buf, "%sの見頃", season_label ? season_label : "季節");
            add_reason(&s, buf);
        }
        if (tag_hits) {
            score += 4.0f + (float)(tag_hits > 3 ? 3 : tag_hits) * 1.5f;
            if (season_hits) { char b[64]; snprintf(b, sizeof b, "%sの見頃", season_label ? season_label : "季節"); add_reason(&s, b); }
            if (p->tags & T_AUTUMN) add_reason(&s, "紅葉の名所");
            else if (p->tags & T_SAKURA) add_reason(&s, "桜の名所");
            else if (p->tags & T_HERITAGE) add_reason(&s, "世界遺産");
            else if (p->tags & T_NIGHT) add_reason(&s, "夜景");
        }
        /* 冬は雪の温泉、夏は海 */
        if ((q->month == 12 || q->month <= 2) && match[0]) score += 1.5f;
        if ((q->month >= 7 && q->month <= 8) && match[3]) score += 1.5f;

        /* 日程に合う距離か */
        float h = (float)s.minutes / 60.0f;
        if (days == DAYS_DAYTRIP) {
            if (h <= 2.0f) { score += 6.0f; add_reason(&s, "日帰りしやすい距離"); }
            else if (h <= 3.0f) score += 1.0f;
            else score -= (h - 3.0f) * 6.0f;
        } else if (days == DAYS_ONE_NIGHT) {
            if (h >= 1.2f && h <= 4.5f) { score += 5.0f; add_reason(&s, "1泊にちょうどいい距離"); }
            else if (h < 1.2f) score += 1.0f;
            else score -= (h - 4.5f) * 3.0f;
        } else {
            if (h >= 2.0f) { score += 4.0f; add_reason(&s, "遠くまで足をのばせる"); }
            if (h > 7.0f) score -= (h - 7.0f) * 2.0f;
        }

        if (s.minutes < 40 && p->region != r) score -= 4.0f;   /* 近すぎると旅らしくない */
        if (p->region == r) { score += 60.0f; add_reason(&s, "希望に書いた場所"); }
        if (rg->tagline[0]) score += 4.0f;    /* 人が紹介文を書いたエリア */
        if (popcount(want) == 0 && !season_hits && !p->region) {
            if (fame > 18) add_reason(&s, "定番の見どころが多い");
        }
        s.score = score;
        all[n++] = s;
    }
    qsort(all, (size_t)n, sizeof all[0], cmp_suggestion);

    /* 同じ県ばかりにならないように、同じ県の2つめからは少し下げて選び直す */
    int used[4096] = {0};
    for (int pick = 0; pick < SUGGEST_MAX && pick < n; pick++) {
        int best = -1;
        float best_score = -1e9f;
        for (int i = 0; i < n && i < 400; i++) {
            if (used[i]) continue;
            float sc = all[i].score;
            int same = 0;
            for (int j = 0; j < out->count; j++)
                if (strcmp(REGIONS[out->items[j].region].pref, REGIONS[all[i].region].pref) == 0) same++;
            if (!p->pref[0]) sc -= (float)same * 5.0f;
            if (sc > best_score) { best_score = sc; best = i; }
        }
        if (best < 0) break;
        used[best] = 1;
        out->items[out->count++] = all[best];
    }
    (void)genre_label;
}

/* ---- 回りかた ---- */

static int move_minutes(double km, int *walk) {
    double route = km * 1.3;
    if (route <= 1.6) { *walk = 1; return (int)(route * 15.0 + 0.5) < 5 ? 5 : (int)(route * 15.0 + 0.5); }
    *walk = 0;
    int m = (int)(12.0 + route * 2.2);          /* バス・電車の待ちを含めて */
    return (m + 4) / 5 * 5;
}

static float spot_pref(const Spot *s, uint32_t genres) {
    float v = (float)s->fame * 2.0f;
    if (genres & s->genres) v += 3.0f;
    return v;
}

void engine_plan(int region, int days, int origin, uint32_t genres, Plan *out) {
    memset(out, 0, sizeof *out);
    const Region *rg = &REGIONS[region];
    if (origin < 0 || origin >= ORIGIN_COUNT) origin = 2;
    const Origin *o = &ORIGINS[origin];
    double km = engine_km(o->lat, o->lng, rg->lat, rg->lng);
    out->travel_min = engine_travel_minutes(km);
    out->days = days < 1 ? 1 : days > 3 ? 3 : days;

    /* 候補: 好みに合う順に最大 12 か所 */
    int cand[64], nc = 0;
    for (int k = 0; k < rg->count && nc < 64; k++) cand[nc++] = rg->first + k;
    for (int i = 0; i < nc; i++)
        for (int j = i + 1; j < nc; j++)
            if (spot_pref(&SPOTS[cand[j]], genres) > spot_pref(&SPOTS[cand[i]], genres)) {
                int t = cand[i]; cand[i] = cand[j]; cand[j] = t;
            }
    if (nc > 12) nc = 12;
    int used[64] = {0};

    for (int d = 0; d < out->days; d++) {
        int start, end;
        if (d == 0) {
            start = 8 * 60 + out->travel_min;           /* 8時に出て、着いた時刻から */
            if (start < 9 * 60 + 30) start = 9 * 60 + 30;
        } else {
            start = 9 * 60;
        }
        if (d == out->days - 1) {
            end = 20 * 60 + 30 - out->travel_min;     /* 20時半ごろまでに帰り着く */
            if (end > 17 * 60 + 30) end = 17 * 60 + 30;
        } else {
            end = 17 * 60 + 30;
        }
        if (end - start < 120) end = start + 120;
        out->day_start[d] = start;
        double lat = rg->lat, lng = rg->lng;
        int now = start;
        int lunch_done = 0;
        for (;;) {
            /* お昼: 11時を過ぎたら、次へ行く前に50分 */
            if (!lunch_done && now >= 11 * 60 && out->count > 0 && out->stops[out->count - 1].day == d + 1) {
                out->stops[out->count - 1].lunch_after = 1;
                now += 50;
                lunch_done = 1;
            }
            int best = -1, best_move = 0, best_walk = 0;
            float best_v = -1e9f;
            for (int i = 0; i < nc; i++) {
                if (used[i]) continue;
                const Spot *s = &SPOTS[cand[i]];
                int walk;
                double dk = engine_km(lat, lng, s->lat, s->lng);
                int mv = move_minutes(dk, &walk);
                int arrive = now + mv;
                int leave = arrive + s->dwell;
                int back_walk;
                int back = move_minutes(engine_km(s->lat, s->lng, rg->lat, rg->lng), &back_walk);
                if (leave + back > end) continue;
                if (s->open >= 0 && s->close > s->open) {
                    if (arrive < s->open * 60) { arrive = s->open * 60; leave = arrive + s->dwell; }
                    if (leave > s->close * 60) continue;
                    if (leave + back > end) continue;
                }
                float v = spot_pref(s, genres) * 4.0f - (float)mv * 0.35f;
                if (v > best_v) { best_v = v; best = i; best_move = arrive - now; best_walk = walk; }
            }
            if (best < 0 || out->count >= PLAN_MAX) break;
            const Spot *s = &SPOTS[cand[best]];
            PlanStop *ps = &out->stops[out->count++];
            used[best] = 1;
            ps->spot = cand[best];
            ps->day = d + 1;
            ps->move_min = best_move;
            ps->walk = best_walk;
            ps->arrive = now + best_move;
            ps->leave = ps->arrive + s->dwell;
            now = ps->leave;
            lat = s->lat; lng = s->lng;
        }
        int bw;
        out->day_end[d] = now + move_minutes(engine_km(lat, lng, rg->lat, rg->lng), &bw);
    }
}
