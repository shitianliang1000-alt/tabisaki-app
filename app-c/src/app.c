/* 旅さき（C 版）— 画面と動き
 *
 * SDL3 の「main callbacks」（SDL_AppInit / SDL_AppEvent / SDL_AppIterate /
 * SDL_AppQuit）で書いています。iPhone・Android・パソコンで同じコードが動きます。
 *
 * 画面は3つのタブ（さがす・保存した旅・設定）。各タブが画面を積み重ねて持ち、
 * 右からすべり込む iPhone の動きで行き来します。 */
#define SDL_MAIN_USE_CALLBACKS 1
#include <SDL3/SDL.h>
#include <SDL3/SDL_main.h>

#include <math.h>
#include <stdio.h>
#include <string.h>

#include "engine.h"
#include "text.h"
#include "ui.h"

#define APP_VERSION "1.0.0"

/* ------------------------------------------------------------------ */
/* 状態                                                                */
/* ------------------------------------------------------------------ */

enum { SCR_HOME, SCR_RESULTS, SCR_DETAIL, SCR_ORIGIN, SCR_SAVED, SCR_SETTINGS, SCR_CREDITS, SCR_ABOUT_AI };
enum { TAB_SEARCH, TAB_SAVED, TAB_SETTINGS, TAB_COUNT };

typedef struct {
    int type;
    float scroll, vel, content_h;
    float drag_scroll;            /* 引っぱり始めたときの位置 */
    int region, days, origin;     /* SCR_DETAIL */
    uint32_t genres;
    Plan plan;
} Screen;

#define STACK_MAX 8
typedef struct { Screen s[STACK_MAX]; int depth; } Stack;

#define SAVED_MAX 60

/* 押した所から広がる波紋 */
typedef struct { unsigned id; double t0; float lx, ly; } Ripple;
#define RIPPLE_MAX 6
typedef struct {
    char region_id[48];
    int days, origin;
    uint32_t genres;
    char date[16];
} SavedTrip;

static struct {
    SDL_Window *win;
    SDL_Renderer *ren;
    Stack tabs[TAB_COUNT];
    int tab;

    /* 画面の切り替え */
    int anim;                     /* 0 なし、1 進む、-1 戻る */
    double anim_start;
    Screen anim_from;             /* 戻るとき、消えていく画面 */

    /* さがす */
    char query[512];
    char composing[128];          /* 変換中の文字 */
    int focused;
    float field_x, field_y, field_w, field_h;   /* 入力欄の場所（いまの画面） */
    uint32_t genres;
    int days, origin;
    Result result;
    Result featured;              /* ホームの「この時期のおすすめ」 */
    int featured_key;
    int month, day;

    /* 設定 */
    int theme_mode;               /* 0 端末に合わせる、1 明るい、2 暗い */
    int text_large;
    int reduce_motion;            /* 1 = 動きをへらす */

    /* 動き */
    int hour;                     /* いまの時（景色の太陽の位置） */
    double last_input;            /* 最後に触った時刻 */
    double amb_t;                 /* 景色の時計（動いている間だけ進む） */
    float frame_dt;
    double fx_until;              /* この時刻までは描き続ける */
    double home_enter;            /* ホームが出てきた時刻（登場の動き） */
    Ripple ripples[RIPPLE_MAX];
    float days_thumb;             /* 日程の札のつまみの位置 */
    uint32_t chip_anim_bit;       /* 色が満ちていく気分の札 */
    double chip_anim_t;
    float chip_anim_lx, chip_anim_ly;
    float pill_x;                 /* タブの丸い札の位置 */
    double tab_t;
    /* 試験の自動操作が押す場所 */
    float chip_x[GENRE_COUNT], chip_y[GENRE_COUNT];
    float cta_x, cta_y, cta_w, cta_h;
    float origin_x, origin_y, origin_w, origin_h;

    SavedTrip saved[SAVED_MAX];
    int saved_count;

    /* 指の速さ */
    float vel_y;
    double last_move_t;
    float last_move_y;

    double last_frame;
    int frames;
    int dirty;
    char pref_path[512];
} A;

/* ------------------------------------------------------------------ */
/* 保存（端末の中だけ）                                                 */
/* ------------------------------------------------------------------ */

static void prefs_file(char *out, size_t n) { SDL_snprintf(out, n, "%sprefs.txt", A.pref_path); }

static void save_prefs(void) {
    char path[600];
    prefs_file(path, sizeof path);
    SDL_IOStream *io = SDL_IOFromFile(path, "w");
    if (!io) return;
    SDL_IOprintf(io, "theme=%d\ntext=%d\nmotion=%d\norigin=%d\ndays=%d\ngenres=%u\n", A.theme_mode, A.text_large,
                 A.reduce_motion, A.origin, A.days, (unsigned)A.genres);
    for (int i = 0; i < A.saved_count; i++) {
        SavedTrip *t = &A.saved[i];
        SDL_IOprintf(io, "saved=%s\t%d\t%d\t%u\t%s\n", t->region_id, t->days, t->origin, (unsigned)t->genres, t->date);
    }
    SDL_CloseIO(io);
}

static void load_prefs(void) {
    char path[600];
    prefs_file(path, sizeof path);
    size_t size = 0;
    char *data = SDL_LoadFile(path, &size);
    if (!data) return;
    char *save = NULL;
    for (char *line = SDL_strtok_r(data, "\n", &save); line; line = SDL_strtok_r(NULL, "\n", &save)) {
        unsigned u;
        int v;
        if (sscanf(line, "theme=%d", &v) == 1) A.theme_mode = v;
        else if (sscanf(line, "text=%d", &v) == 1) A.text_large = v;
        else if (sscanf(line, "motion=%d", &v) == 1) A.reduce_motion = v ? 1 : 0;
        else if (sscanf(line, "origin=%d", &v) == 1 && v >= 0 && v < ORIGIN_COUNT) A.origin = v;
        else if (sscanf(line, "days=%d", &v) == 1 && v >= 1 && v <= 3) A.days = v;
        else if (sscanf(line, "genres=%u", &u) == 1) A.genres = u;
        else if (SDL_strncmp(line, "saved=", 6) == 0 && A.saved_count < SAVED_MAX) {
            SavedTrip t;
            SDL_zero(t);
            if (sscanf(line + 6, "%47[^\t]\t%d\t%d\t%u\t%15s", t.region_id, &t.days, &t.origin, &u, t.date) >= 4) {
                t.genres = u;
                A.saved[A.saved_count++] = t;
            }
        }
    }
    SDL_free(data);
}

static int region_by_id(const char *id) {
    for (int i = 0; i < REGION_COUNT; i++) if (SDL_strcmp(REGIONS[i].id, id) == 0) return i;
    return -1;
}

static int saved_index(int region, int days, int origin) {
    for (int i = 0; i < A.saved_count; i++)
        if (SDL_strcmp(A.saved[i].region_id, REGIONS[region].id) == 0 && A.saved[i].days == days &&
            A.saved[i].origin == origin)
            return i;
    return -1;
}

static void toggle_saved(const Screen *s) {
    int i = saved_index(s->region, s->days, s->origin);
    if (i >= 0) {
        SDL_memmove(&A.saved[i], &A.saved[i + 1], sizeof A.saved[0] * (size_t)(A.saved_count - i - 1));
        A.saved_count--;
    } else {
        if (A.saved_count >= SAVED_MAX) A.saved_count = SAVED_MAX - 1;
        SDL_memmove(&A.saved[1], &A.saved[0], sizeof A.saved[0] * (size_t)A.saved_count);
        SavedTrip *t = &A.saved[0];
        SDL_zerop(t);
        SDL_snprintf(t->region_id, sizeof t->region_id, "%s", REGIONS[s->region].id);
        t->days = s->days;
        t->origin = s->origin;
        t->genres = s->genres;
        SDL_snprintf(t->date, sizeof t->date, "%d/%d", A.month, A.day);
        A.saved_count++;
    }
    save_prefs();
}

/* ------------------------------------------------------------------ */
/* 画面の積み重ね                                                       */
/* ------------------------------------------------------------------ */

#define ANIM_SEC 0.34

static Stack *cur_stack(void) { return &A.tabs[A.tab]; }
static Screen *top(void) { Stack *st = cur_stack(); return &st->s[st->depth - 1]; }

static Screen *push(int type) {
    Stack *st = cur_stack();
    if (st->depth >= STACK_MAX) return top();
    Screen *s = &st->s[st->depth++];
    SDL_zerop(s);
    s->type = type;
    A.anim = 1;
    A.anim_start = ui.now;
    return s;
}

static void pop(void) {
    Stack *st = cur_stack();
    if (st->depth <= 1) return;
    A.anim_from = st->s[st->depth - 1];
    st->depth--;
    A.anim = -1;
    A.anim_start = ui.now;
}

static void open_detail(int region, int days, int origin, uint32_t genres) {
    Screen *s = push(SCR_DETAIL);
    s->region = region;
    s->days = days;
    s->origin = origin;
    s->genres = genres;
    engine_plan(region, days, origin, genres, &s->plan);
}

static void blur_field(void) {
    if (A.focused) {
        A.focused = 0;
        A.composing[0] = 0;
        SDL_StopTextInput(A.win);
    }
}

static void run_search(void) {
    blur_field();
    Query q;
    SDL_zero(q);
    SDL_snprintf(q.text, sizeof q.text, "%s", A.query);
    q.genres = A.genres;
    q.days = A.days;
    q.origin = A.origin;
    q.month = A.month;
    q.day = A.day;
    engine_suggest(&q, &A.result);
    push(SCR_RESULTS);
}

static void refresh_featured(void) {
    int key = A.origin * 10 + A.days;
    if (key == A.featured_key) return;
    A.featured_key = key;
    Query q;
    SDL_zero(q);
    q.days = A.days;
    q.origin = A.origin;
    q.month = A.month;
    q.day = A.day;
    engine_suggest(&q, &A.featured);
}

/* ----------------------------------------------------------------------
 * 配色
 * ---------------------------------------------------------------------- */
static void design_theme(void) {
    Theme *t = &ui.th;
    if (!t->dark) {
        t->bg         = rgba(0xEE, 0xF4, 0xF0, 255); /* 生成りの白に、森の気配 */
        t->card       = rgba(0xFF, 0xFF, 0xFF, 255);
        t->card_press = rgba(0xE2, 0xEC, 0xE7, 255);
        t->fill       = rgba(0xE7, 0xEF, 0xEB, 255);
        t->label      = rgba(0x17, 0x33, 0x2C, 255); /* 白地で 13.8:1 */
        t->label2     = rgba(0x4F, 0x63, 0x5C, 255); /* 6.0:1 */
        t->label3     = rgba(0x60, 0x73, 0x6B, 255); /* 5.0:1（記号・補助） */
        t->sep        = rgba(0xCF, 0xDE, 0xD6, 255);
        t->blue       = rgba(0x13, 0x48, 0x3C, 255); /* 主ボタン（白抜き 8.9:1） */
        t->blue_text  = rgba(0x14, 0x5C, 0x4B, 255); /* 文字の強調（白地 7.3:1） */
        t->blue_soft  = rgba(0xE3, 0xEF, 0xE9, 255);
        t->on_blue    = rgba(0xFF, 0xFF, 0xFF, 255);
        t->green      = rgba(0x17, 0x64, 0x54, 255);
        t->orange     = rgba(0x8A, 0x4E, 0x12, 255);
        t->purple     = rgba(0x5B, 0x4B, 0x8A, 255);
        t->red        = rgba(0xA3, 0x2A, 0x22, 255);
        t->bar        = rgba(0xF7, 0xFB, 0xF8, 255);
    } else {
        t->bg         = rgba(0x0B, 0x15, 0x12, 255);
        t->card       = rgba(0x12, 0x20, 0x1C, 255);
        t->card_press = rgba(0x1B, 0x2C, 0x27, 255);
        t->fill       = rgba(0x17, 0x28, 0x23, 255);
        t->label      = rgba(0xEA, 0xF3, 0xEF, 255);
        t->label2     = rgba(0xA7, 0xBB, 0xB3, 255);
        t->label3     = rgba(0x7E, 0x93, 0x8B, 255);
        t->sep        = rgba(0x24, 0x38, 0x2F, 255);
        t->blue       = rgba(0x1E, 0x7A, 0x65, 255);
        t->blue_text  = rgba(0x7C, 0xC7, 0xB2, 255);
        t->blue_soft  = rgba(0x14, 0x33, 0x2B, 255);
        t->on_blue    = rgba(0xFF, 0xFF, 0xFF, 255);
        t->green      = rgba(0x5A, 0xC4, 0x9A, 255);
        t->orange     = rgba(0xE2, 0xA1, 0x5A, 255);
        t->purple     = rgba(0xB7, 0x9C, 0xE8, 255);
        t->red        = rgba(0xF1, 0x7A, 0x6E, 255);
        t->bar        = rgba(0x0E, 0x1A, 0x16, 255);
    }
}

static void apply_theme(void) {
    int dark = A.theme_mode == 2 || (A.theme_mode == 0 && SDL_GetSystemTheme() == SDL_SYSTEM_THEME_DARK);
    const char *force = SDL_getenv("TABISAKI_DARK");
    if (force) dark = SDL_atoi(force);
    ui_set_theme(dark);
    ui.text_zoom = A.text_large ? 1.15f : 1.0f;
    design_theme();
}

/* ------------------------------------------------------------------ */
/* 共通の部品                                                           */
/* ------------------------------------------------------------------ */

static float OX;                  /* 画面の左端（切り替えの動きでずらす） */
#define M 16.0f                   /* 左右の余白 */
#define NAV_H 44.0f
#define TAB_H 49.0f

static float left(void) { return OX + M + ui.safe_left; }
static float inner_w(void) { return ui.w - 2 * M - ui.safe_left - ui.safe_right; }
static float content_top(void) { return ui.safe_top + NAV_H; }
static float tabbar_top(void) { return ui.h - TAB_H - ui.safe_bottom; }

static Color pressed_card(int p) { return p ? ui.th.card_press : ui.th.card; }

/* 大きな見出し（iPhone の Large Title） */
static float large_title(float y, const char *title, const char *sub) {
    text_draw(FONT_BOLD, 32, left(), y, ui.th.label, title, -1);
    y += 46;
    if (sub && *sub) {
        float h = text_draw_wrapped(FONT_REGULAR, fs(15), left(), y, inner_w(), fs(15) * 1.5f, ui.th.label2, sub, 3, 1);
        y += h;
    }
    return y + 10;
}

/* 小さな見出し（カードの上） */
static float section(float y, const char *title) {
    y += 18;
    text_draw(FONT_BOLD, fs(13), left() + 4, y, ui.th.label2, title, -1);
    return y + fs(13) * 1.45f + 6;
}

/* 注意書き（カードの下） */
static float footnote(float y, const char *text) {
    y += 8;
    float h = text_draw_wrapped(FONT_REGULAR, fs(13), left() + 4, y, inner_w() - 8, fs(13) * 1.55f, ui.th.label2, text, 0, 1);
    return y + h + 4;
}

/* 一覧の1行。戻り値: 押した */
static int list_row(float x, float y, float w, float h, const char *title, const char *value, int chevron,
                    int checked, int first, int last) {
    int p = ui_pressed(x, y, w, h);
    float r = 12;
    Color bg = pressed_card(p);
    if (first && last) ui_rrect(x, y, w, h, r, bg);
    else if (first) { ui_rrect(x, y, w, h, r, bg); ui_rect(x, y + h - r, w, r, bg); }
    else if (last) { ui_rrect(x, y, w, h, r, bg); ui_rect(x, y, w, r, bg); }
    else ui_rect(x, y, w, h, bg);
    float ty = y + (h - text_line_height(fs(17))) / 2;
    text_draw(FONT_REGULAR, fs(17), x + 16, ty, ui.th.label, title, -1);
    float rx = x + w - 16;
    if (chevron) { ui_icon(ICON_CHEVRON_R, rx - 12, y + h / 2 - 7, 14, ui.th.label3); rx -= 22; }
    if (checked) { ui_icon(ICON_CHECK, rx - 18, y + h / 2 - 9, 18, ui.th.blue_text); rx -= 26; }
    if (value) text_draw_right(FONT_REGULAR, fs(17), rx, ty, ui.th.label2, value);
    if (!last) ui_hairline(x + 16, y + h - 1.0f / ui.scale, w - 16, ui.th.sep);
    return ui_hit(x, y, w, h);
}

/* 大きな青いボタン */
static int primary_button(float x, float y, float w, const char *label, int icon) {
    float h = 52;
    int p = ui_pressed(x, y, w, h);
    Color c = p ? color_mix(ui.th.blue, rgba(0, 0, 0, 255), 0.22f) : ui.th.blue;
    ui_rrect(x, y, w, h, 14, c);
    float tw = text_width(FONT_BOLD, fs(17), label, -1);
    float iw = icon >= 0 ? 26 : 0;
    float tx = x + (w - tw - iw) / 2;
    if (icon >= 0) ui_icon(icon, tx, y + h / 2 - 10, 20, ui.th.on_blue);
    text_draw(FONT_BOLD, fs(17), tx + iw, y + (h - text_line_height(fs(17))) / 2, ui.th.on_blue, label, -1);
    return ui_hit(x, y, w, h);
}

/* 白いボタン（2番目の操作） */
static int secondary_button(float x, float y, float w, const char *label, int icon, int active) {
    float h = 50;
    int p = ui_pressed(x, y, w, h);
    ui_rrect(x, y, w, h, 14, active ? ui.th.blue_soft : pressed_card(p));
    float tw = text_width(FONT_BOLD, fs(17), label, -1);
    float iw = icon >= 0 ? 26 : 0;
    float tx = x + (w - tw - iw) / 2;
    if (icon >= 0) ui_icon(icon, tx, y + h / 2 - 10, 20, ui.th.blue_text);
    text_draw(FONT_BOLD, fs(17), tx + iw, y + (h - text_line_height(fs(17))) / 2, ui.th.blue_text, label, -1);
    return ui_hit(x, y, w, h);
}

/* 小さな札（理由など。押せない） */
static float tag(float x, float y, const char *label, Color bg, Color fg) {
    float w = text_width(FONT_BOLD, fs(12), label, -1) + 18;
    float h = fs(12) * 1.45f + 8;
    ui_rrect(x, y, w, h, h / 2, bg);
    text_draw(FONT_BOLD, fs(12), x + 9, y + 4, fg, label, -1);
    return w;
}

static float tag_row(float x, float y, float max_w, const char *const *labels, int n, Color bg, Color fg) {
    float cx = x, h = fs(12) * 1.45f + 8;
    float rows = 1;
    for (int i = 0; i < n; i++) {
        float w = text_width(FONT_BOLD, fs(12), labels[i], -1) + 18;
        if (cx + w > x + max_w && cx > x) { cx = x; y += h + 6; rows++; }
        cx += tag(cx, y, labels[i], bg, fg) + 6;
    }
    return rows * h + (rows - 1) * 6;
}

static void days_label(int days, char *buf, size_t n) {
    SDL_snprintf(buf, n, "%s", days == 1 ? "日帰り" : days == 2 ? "1泊2日" : "2泊3日");
}

static void genres_label(uint32_t g, char *buf, size_t n) {
    buf[0] = 0;
    for (int i = 0; i < GENRE_COUNT; i++)
        if (g & GENRES[i].bit) {
            if (buf[0]) SDL_strlcat(buf, "・", n);
            SDL_strlcat(buf, GENRES[i].label, n);
        }
}

static void spot_names(const Region *rg, char *buf, size_t n, int max) {
    buf[0] = 0;
    for (int k = 0; k < rg->count && k < max; k++) {
        if (buf[0]) SDL_strlcat(buf, "、", n);
        SDL_strlcat(buf, SPOTS[rg->first + k].name, n);
    }
}

static void hhmm(int min, char *buf, size_t n) { SDL_snprintf(buf, n, "%d:%02d", min / 60, min % 60); }

/* ------------------------------------------------------------------ */
/* 動きの部品（波紋・登場・景色の時計）                                  */
/* ------------------------------------------------------------------ */

#define AMBIENT_IDLE 14.0         /* 触らずにこの秒数たったら、景色の動きを止める（電池のため） */
#define RIPPLE_SEC 0.55
#define REVEAL_SEC 0.55

static int motion_on(void) { return !A.reduce_motion; }
static float clamp01(float v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
static float ease3(float t) { t = clamp01(t); return 1 - (1 - t) * (1 - t) * (1 - t); }
static float smooth(float t) { t = clamp01(t); return t * t * (3 - 2 * t); }
static float fract(float v) { return v - SDL_floorf(v); }

/* この秒数のあいだは、画面を描き続ける */
static void fx_keep(double sec) {
    double u = ui.now + sec;
    if (u > A.fx_until) A.fx_until = u;
}

/* ホームが見えていて、少し前に触った → 景色を動かす */
static int ambient_active(void) {
    return motion_on() && A.tab == TAB_SEARCH && !A.anim && top()->type == SCR_HOME &&
           ui.now - A.last_input < AMBIENT_IDLE;
}

static unsigned fx_id(const char *s, int k) {
    unsigned h = 2166136261u ^ (unsigned)k;
    while (*s) { h ^= (unsigned char)*s++; h *= 16777619u; }
    return h ? h : 1;
}

/* 押した所から広がる波紋。lx, ly は部品の左上からの位置 */
static void ripple_start(unsigned id, float lx, float ly) {
    if (!motion_on()) return;
    int slot = 0;
    for (int i = 1; i < RIPPLE_MAX; i++)
        if (A.ripples[i].t0 < A.ripples[slot].t0) slot = i;
    A.ripples[slot].id = id;
    A.ripples[slot].t0 = ui.now;
    A.ripples[slot].lx = lx;
    A.ripples[slot].ly = ly;
    fx_keep(RIPPLE_SEC);
}

/* 部品の地を描いたあと・文字の前に呼ぶ。角は under（部品の下の色）で丸く切り抜く */
static void ripple_draw(unsigned id, float x, float y, float w, float h, float r, Color under, Color tint) {
    for (int i = 0; i < RIPPLE_MAX; i++) {
        Ripple *rp = &A.ripples[i];
        if (rp->id != id) continue;
        float t = (float)((ui.now - rp->t0) / RIPPLE_SEC);
        if (t < 0 || t >= 1) continue;
        float maxr = SDL_sqrtf(w * w + h * h);
        ui_clip(x, y, w, h);
        ui_circle(x + rp->lx, y + rp->ly, 8 + maxr * ease3(t), color_alpha(tint, 0.20f * (1 - t)));
        ui_clip_end();
        ui_round_mask(x, y, w, h, r, under);
    }
}

/* 押したか（押したら波紋も出す） */
static int hit_fx(unsigned id, float x, float y, float w, float h) {
    if (!ui_hit(x, y, w, h)) return 0;
    ripple_start(id, ui.tx - x, ui.ty - y);
    return 1;
}

/* 登場の動き: 0（まだ）→ 1（出そろった）。delay は秒 */
static float reveal(float delay) {
    if (!motion_on()) return 1;
    return ease3((float)((ui.now - A.home_enter - delay) / REVEAL_SEC));
}

/* 登場の途中なら、描いた範囲に地の色を薄くかぶせる（ふわっと出る） */
static void reveal_veil(float e, float x, float y, float w, float h) {
    if (e >= 1) return;
    ui_rect(x - 12, y - 12, w + 24, h + 24, color_alpha(ui.th.bg, 1 - e));
}

/* ------------------------------------------------------------------ */
/* 景色（ホームの上と、おすすめのカードの絵）                             */
/* ------------------------------------------------------------------ */

/* なめらかな乱数（値ノイズ）。同じ seed なら、いつも同じ形 */
static float hash1(unsigned n) {
    n = (n << 13) ^ n;
    n = n * (n * n * 15731u + 789221u) + 1376312589u;
    return 1.0f - (float)(n & 0x7fffffffu) / 1073741824.0f;   /* -1 .. 1 */
}

static float noise1(float x, unsigned seed) {
    float fl = SDL_floorf(x);
    int i = (int)fl;
    float f = x - fl, u = f * f * (3 - 2 * f);
    float a = hash1((unsigned)i * 7919u + seed * 131u), b = hash1((unsigned)(i + 1) * 7919u + seed * 131u);
    return a + (b - a) * u;
}

static float fbm(float x, unsigned seed) {
    return noise1(x, seed) * 0.58f + noise1(x * 2.13f, seed + 7) * 0.28f + noise1(x * 4.41f, seed + 13) * 0.14f;
}

/* 稜線を作って塗る。base は山すその高さ（y）、amp は山の高さ */
static void ridge_layer(float x0, float w, float base, float amp, float freq, unsigned seed, float limit, Color c) {
    enum { N = 64 };
    float ys[N];
    for (int i = 0; i < N; i++) {
        float u = (float)i / (N - 1);
        float yv = base - amp * (0.55f + 0.45f * fbm(u * freq, seed));
        ys[i] = yv > limit ? limit : yv;
    }
    ui_ridge(ys, N, x0, w, limit, c);
}

static Color hexc(unsigned v) { return rgba((Uint8)(v >> 16), (Uint8)(v >> 8), (Uint8)v, 255); }

/* カードの影（松葉色を帯びた、ぼかした影）。lift は浮かせる高さ */
static void card_shadow(float x, float y, float w, float h, float lift, float k) {
    Color c = ui.th.dark ? rgba(0, 0, 0, (Uint8)(150 * k)) : rgba(0x14, 0x3A, 0x31, (Uint8)(34 * k));
    ui_soft_shadow(x + 4, y + lift, w - 8, h - lift * 0.5f, 6 + lift * 1.6f, c);
}

enum { SEASON_WINTER, SEASON_SPRING, SEASON_SUMMER, SEASON_AUTUMN };

static int season_of(int month) {
    if (month == 12 || month <= 2) return SEASON_WINTER;
    if (month <= 5) return SEASON_SPRING;
    if (month <= 8) return SEASON_SUMMER;
    return SEASON_AUTUMN;
}

static const char *season_name(int s) {
    static const char *const n[] = {"冬", "春", "夏", "秋"};
    return n[s];
}

typedef struct { Color top, bot, ridge[3], p1, p2; } HeroPalette;

static HeroPalette hero_palette(int season, int dark) {
    HeroPalette p;
    if (dark) {
        p.top = hexc(0x030C0A);
        p.bot = hexc(0x123029);
        p.ridge[0] = hexc(0x1B3A33);
        p.ridge[1] = hexc(0x15302A);
        p.ridge[2] = hexc(0x102520);
        p.p1 = season == SEASON_SPRING ? hexc(0xF2A9BC) : season == SEASON_AUTUMN ? hexc(0xE2894A)
             : season == SEASON_SUMMER ? hexc(0xD8F27A) : hexc(0xF4FAFF);
        p.p2 = season == SEASON_AUTUMN ? hexc(0xC9503A) : p.p1;
        return p;
    }
    switch (season) {
    case SEASON_WINTER:
        p.top = hexc(0xBCD4DE); p.bot = hexc(0xF3EEE4);
        p.ridge[0] = hexc(0xA9C0C6); p.ridge[1] = hexc(0x7F9D97); p.ridge[2] = hexc(0x557A6F);
        p.p1 = hexc(0xFFFFFF); p.p2 = hexc(0xFFFFFF);
        break;
    case SEASON_SPRING:
        p.top = hexc(0xE2D8EA); p.bot = hexc(0xFBEDE7);
        p.ridge[0] = hexc(0xC6D3C0); p.ridge[1] = hexc(0x97B497); p.ridge[2] = hexc(0x66906F);
        p.p1 = hexc(0xF29DB2); p.p2 = hexc(0xF7C3CF);
        break;
    case SEASON_SUMMER:
        p.top = hexc(0xB5DCE3); p.bot = hexc(0xEFF3DF);
        p.ridge[0] = hexc(0xA0C9B8); p.ridge[1] = hexc(0x6BA48C); p.ridge[2] = hexc(0x427F69);
        p.p1 = hexc(0xFFF6C8); p.p2 = hexc(0xFFFFFF);
        break;
    default:
        p.top = hexc(0xE4D7C4); p.bot = hexc(0xF8E4C8);
        p.ridge[0] = hexc(0xCDB496); p.ridge[1] = hexc(0xA9825C); p.ridge[2] = hexc(0x6F6B4B);
        p.p1 = hexc(0xD4573C); p.p2 = hexc(0xE8923F);
        break;
    }
    return p;
}

/* 舞うもの（雪・花びら・葉・蛍）。時間 t から位置を決めるので、状態を持たない */
static void draw_particles(float x0, float y0, float w, float h, int season, int dark, float t, const HeroPalette *pal) {
    int n = season == SEASON_SUMMER ? 18 : 34;
    for (int i = 0; i < n; i++) {
        unsigned s = (unsigned)i * 2654435761u + 17u;
        float h1 = hash1(s) * 0.5f + 0.5f, h2 = hash1(s + 1) * 0.5f + 0.5f, h3 = hash1(s + 2) * 0.5f + 0.5f;
        float speed = 0.035f + h3 * 0.05f;
        float py = fract(h2 + t * speed);
        float px = fract(h1 + 0.04f * SDL_sinf(t * (0.6f + h3) + (float)i));
        float X = x0 + px * w, Y = y0 + py * h;
        float fade = smooth(py * 6) * smooth((1 - py) * 4);      /* 上下の端で消える */
        if (season == SEASON_WINTER) {
            float r = 1.1f + h3 * 1.6f;
            if (!dark) ui_glow(X, Y, r * 3.2f, rgba(0x30, 0x55, 0x60, (Uint8)(40 * fade)));
            ui_circle(X, Y, r, color_alpha(pal->p1, 0.92f * fade));
        } else if (season == SEASON_SUMMER) {
            /* 光の粒（明るい配色）・蛍（暗い配色）。ゆっくり明滅する */
            float tw = 0.5f + 0.5f * SDL_sinf(t * (1.3f + h3 * 2) + (float)i * 1.7f);
            float Ys = y0 + h * (0.35f + 0.55f * h2) + 6 * SDL_sinf(t * 0.8f + (float)i);
            ui_glow(X, Ys, 7 + 5 * tw, color_alpha(pal->p1, (dark ? 0.55f : 0.75f) * tw));
            ui_circle(X, Ys, 1.2f, color_alpha(pal->p2, 0.9f * tw));
        } else {
            /* 花びら・葉: 回りながら落ちる菱形 */
            float a = t * (1.2f + h3 * 1.6f) + (float)i;
            float r = 3.0f + h3 * 2.4f, k = 0.45f + 0.35f * SDL_sinf(a * 1.3f);
            float ca = SDL_cosf(a), sa = SDL_sinf(a);
            float pts[8] = {X + ca * r, Y + sa * r, X - sa * r * k, Y + ca * r * k,
                            X - ca * r, Y - sa * r, X + sa * r * k, Y - ca * r * k};
            ui_poly(pts, 4, color_alpha(i % 3 ? pal->p1 : pal->p2, 0.9f * fade));
        }
    }
}

/* ホームの上の景色。top〜bottom（画面の座標）に、空・太陽／月・山・道のり・舞うものを描く */
static void draw_hero(float top, float bottom, float scroll) {
    float x0 = OX, w = ui.w;
    int season = season_of(A.month), dark = ui.th.dark;
    HeroPalette pal = hero_palette(season, dark);
    float from = top < 0 ? top : 0;               /* 引っぱり下げたときも、上まで空で埋める */
    float t = (float)A.amb_t;
    float par = scroll > 0 ? scroll : 0;           /* 奥ほどゆっくり動く（奥行き） */

    ui_clip(x0, from, w, bottom - from);
    ui_vgradient(x0, from, w, bottom - from, pal.top, pal.bot);

    /* 太陽（明るい配色）・月と星（暗い配色） */
    if (dark) {
        for (int i = 0; i < 46; i++) {
            unsigned s = (unsigned)i * 40503u + 7u;
            float sx = x0 + (hash1(s) * 0.5f + 0.5f) * w;
            float sy = top + ui.safe_top + (hash1(s + 1) * 0.5f + 0.5f) * (bottom - top - ui.safe_top) * 0.62f + par * 0.55f;
            float tw = 0.55f + 0.45f * SDL_sinf(t * (0.8f + (float)(i % 5) * 0.35f) + (float)i);
            ui_circle(sx, sy, 0.6f + (float)(i % 3) * 0.35f, rgba(0xEA, 0xF3, 0xEF, (Uint8)(200 * tw)));
        }
        float mx = x0 + w * 0.80f, my = top + ui.safe_top + 92 + par * 0.6f;
        ui_glow(mx, my, 70, rgba(0xBF, 0xE6, 0xD8, 46));
        ui_circle(mx, my, 15, hexc(0xE8F1EC));
        ui_circle(mx + 6, my - 4, 13, color_alpha(pal.top, 0.92f));   /* 三日月の影 */
    } else {
        int hr = A.hour < 5 ? 5 : A.hour > 19 ? 19 : A.hour;
        float u = (float)(hr - 5) / 14.0f;                              /* 朝 0 → 夕 1 */
        float sx = x0 + w * (0.18f + 0.66f * u);
        float sy = top + ui.safe_top + 150 - SDL_sinf(u * 3.14159f) * 70 + par * 0.6f;
        Color warm = u < 0.2f || u > 0.8f ? hexc(0xFFC98A) : hexc(0xFFF1CF);
        ui_glow(sx, sy, 150, color_alpha(warm, 0.55f));
        ui_glow(sx, sy, 46, color_alpha(warm, 0.9f));
        ui_circle(sx, sy, 15, hexc(0xFFF8EA));
    }

    /* 山: 3 枚。奥ほど空に溶ける色で、ゆっくり動く */
    float base = bottom - 34;
    ridge_layer(x0, w, base - 26 + par * 0.45f, 92, 2.2f, 11u + (unsigned)season, bottom, pal.ridge[0]);
    ridge_layer(x0, w, base - 4 + par * 0.28f, 74, 3.1f, 29u + (unsigned)season, bottom, pal.ridge[1]);

    /* 道のり: 出発地から、まだ決まっていない行き先へ（点線と、進む光） */
    {
        float ax = x0 + w * 0.10f, ay = base - 30 + par * 0.2f;
        float bx = x0 + w * 0.86f, by = base - 70 + par * 0.2f;
        float cx = x0 + w * 0.46f, cy = base - 150 + par * 0.2f;
        Color dot = color_alpha(ui.th.blue_text, dark ? 0.85f : 0.75f);
        int steps = 34;
        for (int i = 1; i < steps; i++) {
            float s = (float)i / steps, q = 1 - s;
            ui_circle(q * q * ax + 2 * q * s * cx + s * s * bx, q * q * ay + 2 * q * s * cy + s * s * by, 1.3f, dot);
        }
        float s = fract(t * 0.11f), q = 1 - s;
        float mx = q * q * ax + 2 * q * s * cx + s * s * bx, my = q * q * ay + 2 * q * s * cy + s * s * by;
        if (motion_on()) {
            ui_glow(mx, my, 14, color_alpha(dark ? hexc(0x9EE6CC) : hexc(0xFFFFFF), 0.9f));
            ui_circle(mx, my, 2.6f, ui.th.blue_text);
        }
        ui_circle(ax, ay, 4.5f, ui.th.blue_text);
        ui_circle(ax, ay, 2.0f, pal.bot);
        ui_icon(ICON_PIN, bx - 9, by - 20, 18, ui.th.orange);
    }

    ridge_layer(x0, w, base + 18 + par * 0.12f, 52, 4.3f, 47u + (unsigned)season, bottom, pal.ridge[2]);
    draw_particles(x0, from, w, bottom - from, season, dark, t, &pal);
    /* 手前: 地の色の丘。下のカードと景色がつながる */
    ridge_layer(x0, w, bottom + 2, 30, 1.6f, 83u, bottom, ui.th.bg);
    /* 霞: 山のすそを地の色に溶かす */
    ui_vgradient(x0, bottom - 86, w, 86, color_alpha(ui.th.bg, 0), ui.th.bg);
    ui_clip_end();
}

/* おすすめのカードの絵（エリアの気分から、海・湯けむり・塔・街並み・山を描きわける） */
static void draw_postcard(float x, float y, float w, float h, int region) {
    const Region *rg = &REGIONS[region];
    unsigned seed = (unsigned)region * 977u + 3u;
    float r1 = hash1(seed) * 0.5f + 0.5f, r2 = hash1(seed + 1) * 0.5f + 0.5f;
    static const unsigned skies[3][2] = {{0xF6D7B8, 0xFBEFE0}, {0xBFDDE6, 0xEEF5EC}, {0xE7C9D2, 0xF8E7D7}};
    int k = (int)(r1 * 3) % 3;
    Color st = hexc(skies[k][0]), sb = hexc(skies[k][1]);
    Color inkf = hexc(0x6E9A8C), ink = hexc(0x2E5A4E);
    if (ui.th.dark) {
        st = color_mix(st, hexc(0x0B1512), 0.72f);
        sb = color_mix(sb, hexc(0x0B1512), 0.62f);
        inkf = color_mix(inkf, hexc(0x0B1512), 0.5f);
        ink = color_mix(ink, hexc(0x0B1512), 0.45f);
    }
    float t = (float)A.amb_t;
    ui_clip(x, y, w, h);
    ui_vgradient(x, y, w, h, st, sb);
    float sx = x + w * (0.2f + 0.6f * r2), sy = y + h * 0.36f;
    ui_glow(sx, sy, 60, rgba(0xFF, 0xF1, 0xD6, ui.th.dark ? 60 : 200));
    ui_circle(sx, sy, 9, rgba(0xFF, 0xF8, 0xEA, ui.th.dark ? 150 : 255));

    uint32_t g = rg->genres;
    float bottom = y + h;
    if (g & G_SEA) {
        float hz = y + h * 0.62f;
        {   /* 島: 両はしが水平線に沈む */
            enum { N = 40 };
            float ys[N], iw = w * (0.45f + 0.2f * r1), ix = x + (w - iw) * (r2 < 0.5f ? 0.05f : 0.6f);
            for (int i = 0; i < N; i++) {
                float u = (float)i / (N - 1), env = SDL_sinf(u * 3.14159f);
                ys[i] = hz - 28 * env * SDL_sqrtf(env) * (0.6f + 0.4f * fbm(u * 3, seed + 5));
            }
            ui_ridge(ys, N, ix, iw, hz, inkf);
        }
        Color sea1 = ui.th.dark ? hexc(0x1B4B57) : hexc(0x5C9DB0), sea2 = ui.th.dark ? hexc(0x10303A) : hexc(0x2F6F86);
        ui_vgradient(x, hz, w, bottom - hz, sea1, sea2);
        for (int i = 0; i < 9; i++) {                                    /* きらめく波 */
            float wy = hz + 5 + (float)i * (bottom - hz - 6) / 9.0f;
            float ox = SDL_sinf(t * 0.9f + (float)i) * 6;
            float len = 10 + 8 * (hash1(seed + (unsigned)i) * 0.5f + 0.5f);
            ui_line(sx - len / 2 + ox, wy, sx + len / 2 + ox, wy, 1.2f, rgba(0xFF, 0xF4, 0xDA, 150));
        }
    } else {
        ridge_layer(x, w, y + h * 0.70f, h * 0.38f, 2.4f, seed + 9, bottom, inkf);
        ridge_layer(x, w, y + h * 0.92f, h * 0.30f, 3.6f, seed + 21, bottom, ink);
        if (g & G_ONSEN) {                                               /* 湯けむり */
            for (int i = 0; i < 7; i++) {
                float ph = fract((float)i / 7.0f + t * 0.08f);
                float px = x + w * (0.25f + 0.07f * (float)(i % 3)) + SDL_sinf(ph * 6 + (float)i) * 5;
                float py = bottom - 8 - ph * h * 0.55f;
                ui_glow(px, py, 7 + ph * 13, rgba(0xFF, 0xFF, 0xFF, (Uint8)(120 * (1 - ph))));
            }
        }
        if (g & G_HISTORY) {                                             /* 五重塔の影 */
            float px = x + w * (0.62f + 0.2f * r2), pb = bottom - 6, ph = h * 0.62f;
            ui_rect(px - 1.5f, pb - ph - 8, 3, 10, ink);
            for (int i = 0; i < 5; i++) {
                float fw = 30 - (float)i * 4, fy = pb - (float)(i + 1) * ph / 5.2f;
                float roof[8] = {px - fw / 2 - 4, fy + 4, px + fw / 2 + 4, fy + 4, px + fw / 2 - 2, fy, px - fw / 2 + 2, fy};
                ui_poly(roof, 4, ink);
                ui_rect(px - fw / 2 + 4, fy + 4, fw - 8, ph / 5.2f - 4, ink);
            }
        } else if (g & G_CITY) {                                         /* 街並み */
            float cx = x + w * 0.45f;
            for (int i = 0; i < 9; i++) {
                float bw = 12 + 8 * (hash1(seed + 40u + (unsigned)i) * 0.5f + 0.5f);
                float bh = h * (0.25f + 0.35f * (hash1(seed + 60u + (unsigned)i) * 0.5f + 0.5f));
                ui_rect(cx, bottom - bh, bw - 2, bh, ink);
                for (int k2 = 0; k2 < (int)(bh / 9); k2++)
                    if (hash1(seed + (unsigned)(i * 17 + k2)) > 0.1f)
                        ui_rect(cx + 3, bottom - bh + 4 + (float)k2 * 9, 2.5f, 2.5f, rgba(0xFF, 0xE7, 0xA8, 200));
                cx += bw;
            }
        } else {                                                         /* 木立 */
            for (int i = 0; i < 6; i++) {
                float tx = x + w * (0.55f + 0.07f * (float)i), tb = bottom - 4 - 3 * (float)(i % 2);
                float th = 14 + 6 * (float)((i * 7) % 3);
                float tri[6] = {tx, tb - th, tx + 6, tb, tx - 6, tb};
                ui_poly(tri, 3, ink);
            }
        }
    }
    ui_clip_end();
}

/* ------------------------------------------------------------------ */
/* 画面: さがす（ホーム）                                               */
/* ------------------------------------------------------------------ */

/* 気分ごとの目印の色 */
static Color genre_color(uint32_t bit) {
    switch (bit) {
    case G_ONSEN: return ui.th.orange;
    case G_NATURE: return ui.th.green;
    case G_HISTORY: return ui.th.purple;
    case G_SEA: return ui.th.dark ? hexc(0x6FB8E0) : hexc(0x1F5F8B);
    case G_FOOD: return ui.th.red;
    case G_ART: return ui.th.purple;
    case G_VIEW: return ui.th.blue_text;
    case G_FAMILY: return ui.th.orange;
    default: return ui.th.label2;
    }
}

/* 季節の入力の例 */
static int season_examples(const char **out) {
    switch (season_of(A.month)) {
    case SEASON_WINTER: out[0] = "雪見の露天風呂"; out[1] = "冬の夜景と港町"; out[2] = "温泉でのんびり"; break;
    case SEASON_SPRING: out[0] = "桜と城下町"; out[1] = "花畑を歩く"; out[2] = "温泉でのんびり"; break;
    case SEASON_SUMMER: out[0] = "海と古い町並み"; out[1] = "涼しい高原へ"; out[2] = "子どもと水族館"; break;
    default: out[0] = "紅葉と寺社"; out[1] = "秋の味覚めぐり"; out[2] = "温泉でのんびり"; break;
    }
    return 3;
}

/* 入力欄。x, y, w を受け取る（呼び出しは scr_home だけ）。
 * 変換の候補の位置・押せる範囲は前と同じ扱い。何も書いていないときは、
 * 例の文が1文字ずつ打たれていく（書けることの示唆）。 */
static float search_field(float x, float y, float w) {
    float h = 58;
    int p = ui_pressed(x, y, w, h);
    if (A.focused) {
        /* 選んでいる入力欄: ふちがゆっくり光る */
        float br = motion_on() ? 0.55f + 0.45f * SDL_sinf((float)ui.now * 3.2f) : 1;
        ui_glow(x + w / 2, y + h / 2, w * 0.62f, color_alpha(ui.th.blue_text, 0.10f * br));
        ui_rrect(x - 2, y - 2, w + 4, h + 4, 15, ui.th.blue_text);
        ui_rrect(x, y, w, h, 13, ui.th.card);
    } else {
        ui_rrect(x, y, w, h, 13, p ? ui.th.card_press : ui.th.fill);
    }
    ui_icon(ICON_SEARCH, x + 13, y + h / 2 - 9, 18, A.focused ? ui.th.blue_text : ui.th.label2);
    float tx = x + 40, ty = y + (h - text_line_height(fs(16))) / 2;
    float maxw = w - 40 - 40;
    if (!A.query[0] && !A.composing[0]) {
        const char *ex[3];
        int n = season_examples(ex);
        char ph[160];
        if (!A.focused && ambient_active()) {
            /* 打ち込まれていく例。1つ 3.6 秒 */
            float cyc = 3.6f;
            int idx = (int)(A.amb_t / cyc) % n;
            float ph_t = (float)SDL_fmod(A.amb_t, cyc);
            int want = (int)(ph_t / 0.09f), chars = 0;
            char *o = ph;
            o += SDL_snprintf(ph, sizeof ph, "例：");
            for (const char *s = ex[idx]; *s && chars < want; chars++) {
                int len;
                utf8_next(s, &len);
                SDL_memcpy(o, s, (size_t)len);
                o += len;
                s += len;
            }
            *o = 0;
            /* 例の文は、入力欄の地で 4.5:1 を保つ label2 で書く */
            float ex_end = text_draw(FONT_REGULAR, fs(16), tx, ty, ui.th.label2, ph, -1);
            if (fmod(ui.now, 0.8) < 0.45) ui_rect(ex_end + 1, ty + 4, 1.5f, text_line_height(fs(16)) - 8, ui.th.label2);
        } else {
            SDL_snprintf(ph, sizeof ph, "例：%s", ex[0]);
            text_draw(FONT_REGULAR, fs(16), tx, ty, ui.th.label2, ph, -1);
        }
    } else {
        /* はみ出すときは後ろを見せる */
        char shown[700];
        SDL_snprintf(shown, sizeof shown, "%s%s", A.query, A.composing);
        const char *s = shown;
        while (text_width(FONT_REGULAR, fs(16), s, -1) > maxw && *s) {
            int len;
            utf8_next(s, &len);
            s += len;
        }
        float ex = text_draw(FONT_REGULAR, fs(16), tx, ty, ui.th.label, s, -1);
        if (A.composing[0]) {
            float cw = text_width(FONT_REGULAR, fs(16), A.composing, -1);
            ui_rect(ex - cw, ty + text_line_height(fs(16)) - 3, cw, 1.5f, ui.th.label);
        }
        if (A.focused && fmod(ui.now, 1.0) < 0.55)
            ui_rect(ex + 1, ty + 3, 2, text_line_height(fs(16)) - 6, ui.th.blue_text);
        if (A.query[0]) {
            ui_circle(x + w - 22, y + h / 2, 9, ui.th.label3);
            ui_icon(ICON_CLOSE, x + w - 28, y + h / 2 - 6, 12, ui.th.card);
            if (ui_hit(x + w - 42, y, 42, h)) { A.query[0] = 0; A.composing[0] = 0; }
        }
    }
    if (A.focused && !A.query[0] && fmod(ui.now, 1.0) < 0.55)
        ui_rect(tx, ty + 3, 2, text_line_height(fs(16)) - 6, ui.th.blue_text);
    if (ui_hit(x, y, w - (A.query[0] ? 42 : 0), h) && !A.focused) {
        A.focused = 1;
        SDL_StartTextInput(A.win);
    }
    A.field_x = x; A.field_y = y; A.field_w = w; A.field_h = h;
    if (A.focused) {
        /* 変換の候補を入力欄の下に出す（ウィンドウの座標で渡す） */
        int pw = 0, ph = 0, ww = 0, wh = 0;
        SDL_GetWindowSizeInPixels(A.win, &pw, &ph);
        SDL_GetWindowSize(A.win, &ww, &wh);
        float k = pw > 0 ? ui.scale * (float)ww / (float)pw : 1.0f;
        SDL_Rect area = {(int)(x * k), (int)(y * k), (int)(w * k), (int)(h * k)};
        SDL_SetTextInputArea(A.win, &area, 0);
    }
    return y + h;
}

/* 入力の例（押すと入力欄に入る） */
static float design_example(float x, float y, const char *label, float max_x) {
    float w = text_width(FONT_BOLD, fs(12), label, -1) + 22;
    float h = 28;
    if (x + w > max_x) return -1;
    unsigned id = fx_id(label, 1);
    int p = ui_pressed(x, y, w, h);
    ui_rrect(x, y, w, h, h / 2, p ? ui.th.card_press : ui.th.blue_soft);
    ripple_draw(id, x, y, w, h, h / 2, ui.th.card, ui.th.blue_text);
    text_draw_center(FONT_BOLD, fs(12), x + w / 2, y + (h - text_line_height(fs(12))) / 2, ui.th.blue_text, label);
    if (hit_fx(id, x, y, w, h)) {
        SDL_snprintf(A.query, sizeof A.query, "%s", label);
        A.composing[0] = 0;
        A.focused = 1;
        SDL_StartTextInput(A.win);
    }
    return w;
}

/* 切り替えの札。つまみが、選んだ所へすべって動く（anim は位置を覚える場所） */
static int segmented_anim(float x, float y, float w, const char *const *labels, int n, int *sel, float *anim, Color track) {
    float h = 34;
    ui_rrect(x, y, w, h, 9, track);
    float sw = (w - 4) / (float)n;
    float target = (float)*sel;
    if (anim) {
        if (!motion_on() || *anim < 0) *anim = target;
        float d = target - *anim;
        *anim += d * (1 - SDL_expf(-A.frame_dt * 16));
        if (SDL_fabsf(d) > 0.004f) fx_keep(0.05);
        else *anim = target;
    }
    float pos = anim ? *anim : target;
    float sx = x + 2 + sw * pos;
    ui_rrect(sx - 0.5f, y + 1.5f, sw + 1, h - 3, 8, rgba(0, 0, 0, ui.th.dark ? 0 : 20));
    ui_rrect(sx, y + 2, sw, h - 4, 7.5f, ui.th.dark ? rgba(0x2A, 0x45, 0x3D, 255) : ui.th.card);
    int changed = 0;
    for (int i = 0; i < n; i++) {
        float cx = x + 2 + sw * (float)i;
        float near_ = 1 - clamp01(SDL_fabsf(pos - (float)i));
        if (i > 0 && SDL_fabsf(pos - (float)i) > 0.9f && SDL_fabsf(pos - (float)(i - 1)) > 0.9f)
            ui_vhairline(cx, y + 9, h - 18, ui.th.sep);
        text_draw_center(near_ > 0.5f ? FONT_BOLD : FONT_REGULAR, fs(14), cx + sw / 2,
                         y + (h - text_line_height(fs(14))) / 2, near_ > 0.5f ? ui.th.label : ui.th.label2, labels[i]);
        if (ui_hit(cx, y - 4, sw, h + 8) && *sel != i) { *sel = i; changed = 1; }
    }
    return changed;
}

static int segmented(float x, float y, float w, const char *const *labels, int n, int *sel) {
    return segmented_anim(x, y, w, labels, n, sel, NULL, ui.th.fill);
}

/* 主な操作のボタン: 松葉色のグラデーションに、ときどき光がすべる */
static int hero_button(float x, float y, float w, const char *label, Color under) {
    float h = 56, r = 16;
    unsigned id = fx_id(label, 7);
    int p = ui_pressed(x, y, w, h);
    Color c1 = ui.th.blue, c2 = ui.th.dark ? hexc(0x1A6B58) : hexc(0x1B5E4D);
    if (p) { c1 = color_mix(c1, rgba(0, 0, 0, 255), 0.18f); c2 = color_mix(c2, rgba(0, 0, 0, 255), 0.18f); }
    float sink = p ? 1.5f : 0;
    if (!p) ui_soft_shadow(x + 16, y + 10, w - 32, h - 8, 10, color_alpha(ui.th.blue, ui.th.dark ? 0.45f : 0.28f));
    ui_rrect(x + sink, y + sink, w - 2 * sink, h - 2 * sink, r, c1);
    ui_clip(x + sink, y + sink, w - 2 * sink, h - 2 * sink);
    ui_hgradient(x, y, w, h, c1, c2);
    ui_vgradient(x, y, w, h * 0.5f, rgba(255, 255, 255, 26), rgba(255, 255, 255, 0));
    if (motion_on() && ambient_active()) {
        float cyc = 4.2f, ph = (float)SDL_fmod(A.amb_t + 1.0, cyc) / 1.1f;
        if (ph < 1) {
            float bx = x - 60 + (w + 120) * smooth(ph), sk = 24;
            float band[8] = {bx, y, bx + 34, y, bx + 34 - sk, y + h, bx - sk, y + h};
            ui_poly(band, 4, rgba(255, 255, 255, 34));
        }
    }
    ui_clip_end();
    ui_round_mask(x + sink, y + sink, w - 2 * sink, h - 2 * sink, r, under);
    ripple_draw(id, x, y, w, h, r, under, rgba(255, 255, 255, 255));
    float tw = text_width(FONT_BOLD, fs(17), label, -1), iw = 28;
    float tx = x + (w - tw - iw) / 2;
    ui_icon(ICON_SPARKLE, tx, y + h / 2 - 10, 20, ui.th.on_blue);
    text_draw(FONT_BOLD, fs(17), tx + iw, y + (h - text_line_height(fs(17))) / 2, ui.th.on_blue, label, -1);
    ui_icon(ICON_ARROW_R, x + w - 38, y + h / 2 - 9, 18, color_alpha(ui.th.on_blue, 0.85f));
    A.cta_x = x; A.cta_y = y; A.cta_w = w; A.cta_h = h;
    return hit_fx(id, x, y, w, h);
}

/* 気分の札。選ぶと、押した所から色が満ちていく */
static float genre_chips(float y) {
    float x = left(), cx = x, maxw = inner_w();
    float h = fs(14) * 1.45f + 18;
    for (int i = 0; i < GENRE_COUNT; i++) {
        uint32_t bit = GENRES[i].bit;
        int on = (A.genres & bit) != 0;
        float w = text_width(on ? FONT_BOLD : FONT_REGULAR, fs(14), GENRES[i].label, -1) + 44;
        if (cx + w > x + maxw && cx > x) { cx = x; y += h + 9; }
        int p = ui_pressed(cx, y, w, h);
        float t = A.chip_anim_bit == bit ? (float)((ui.now - A.chip_anim_t) / 0.42) : 1;
        float e = ease3(t);
        Color on_bg = ui.th.blue, off_bg = p ? ui.th.card_press : ui.th.card;
        if (!on) {
            ui_rrect(cx, y, w, h, h / 2, ui.th.sep);
            ui_rrect(cx + 1, y + 1, w - 2, h - 2, h / 2 - 1, off_bg);
        } else {
            ui_rrect(cx, y, w, h, h / 2, p ? color_mix(on_bg, rgba(0, 0, 0, 255), 0.18f) : on_bg);
        }
        if (t < 1) {
            /* 前の色の上に、新しい色の円が広がる */
            Color from = on ? off_bg : on_bg, to = on ? on_bg : off_bg;
            ui_rrect(cx, y, w, h, h / 2, from);
            ui_clip(cx, y, w, h);
            ui_circle(cx + A.chip_anim_lx, y + A.chip_anim_ly, 4 + (w + h) * e, to);
            ui_clip_end();
            ui_round_mask(cx, y, w, h, h / 2, ui.th.bg);
            if (!on) {   /* 外した札はふちを戻す */
                ui_rrect(cx, y, w, h, h / 2, color_alpha(ui.th.sep, e));
                ui_rrect(cx + 1, y + 1, w - 2, h - 2, h / 2 - 1, color_alpha(off_bg, e));
            }
        }
        int show_on = t < 1 ? (e > 0.3f ? on : !on) : on;
        Color fg = show_on ? ui.th.on_blue : ui.th.label;
        float ix = cx + 15, iy = y + h / 2;
        if (show_on) {
            float pop = t < 1 ? 1 + 0.35f * SDL_sinf(clamp01((e - 0.3f) / 0.7f) * 3.14159f) : 1;
            ui_icon(ICON_CHECK, ix - 6 * pop, iy - 6 * pop, 12 * pop, fg);
        } else {
            ui_circle(ix, iy, 4.5f, genre_color(bit));
        }
        text_draw(show_on ? FONT_BOLD : FONT_REGULAR, fs(14), cx + 28, y + (h - text_line_height(fs(14))) / 2, fg,
                  GENRES[i].label, -1);
        A.chip_x[i] = cx; A.chip_y[i] = y;
        if (ui_hit(cx, y, w, h)) {
            A.genres ^= bit;
            save_prefs();
            if (motion_on()) {
                A.chip_anim_bit = bit;
                A.chip_anim_t = ui.now;
                A.chip_anim_lx = ui.tx - cx;
                A.chip_anim_ly = ui.ty - y;
                fx_keep(0.45);
            }
        }
        cx += w + 8;
    }
    return y + h;
}

/* 見出し（左に題、右にただし書き） */
static float design_caption(float y, const char *title, const char *note) {
    y += 22;
    ui_rrect(left(), y + 3, 3, fs(13) * 1.1f, 1.5f, ui.th.blue_text);
    text_draw(FONT_BOLD, fs(15), left() + 10, y - 1, ui.th.label, title, -1);
    if (note && *note) text_draw_right(FONT_REGULAR, fs(12), left() + inner_w(), y + 2, ui.th.label2, note);
    return y + fs(15) * 1.5f + 8;
}

/* 出発地から行き先までの「点線の道のり」 */
static void design_route(float x, float y, float w, Color from, Color to) {
    for (int i = 1; i <= 5; i++) ui_circle(x + w * (float)i / 6.0f, y, 1.1f, ui.th.label3);
    ui_circle(x, y, 3.2f, from);
    ui_circle(x + w, y, 3.2f, to);
}

/* 切符: 出発地 → 行き先の候補（時間で入れかわる）。下の半券で日程を選ぶ */
static float ticket(float x, float y, float w, Color card) {
    float pad = 14, main_h = 70, stub_h = 34 + 20, h = main_h + stub_h;
    Color tbg = ui.th.dark ? hexc(0x172A25) : hexc(0xF1F6F3);
    ui_rrect(x, y, w, h, 14, ui.th.sep);
    ui_rrect(x + 1, y + 1, w - 2, h - 2, 13, tbg);

    /* 出発地（押すと変えられる） */
    float lw = w * 0.42f;
    unsigned oid = fx_id("origin", 0);
    int p = ui_pressed(x, y, lw, main_h);
    if (p) ui_rrect(x + 4, y + 4, lw - 8, main_h - 8, 10, color_alpha(ui.th.card_press, 0.9f));
    ripple_draw(oid, x + 1, y + 1, lw, main_h - 1, 13, tbg, ui.th.blue_text);
    text_draw(FONT_BOLD, fs(11), x + pad, y + 12, ui.th.label2, "出発", -1);
    float vx = text_draw(FONT_BOLD, fs(21), x + pad, y + 28, ui.th.label, ORIGINS[A.origin].name, -1);
    ui_icon(ICON_CHEVRON_R, vx + 3, y + 28 + text_line_height(fs(21)) / 2 - 7, 14, ui.th.blue_text);
    A.origin_x = x; A.origin_y = y; A.origin_w = lw; A.origin_h = main_h;
    if (hit_fx(oid, x, y, lw, main_h)) { blur_field(); push(SCR_ORIGIN); }

    /* 行き先の候補（おすすめの上位が、ゆっくり入れかわる）。長い名前は字を小さくして収める */
    float rx = x + w - pad;
    text_draw_right(FONT_BOLD, fs(11), rx, y + 12, ui.th.label2, "行き先の候補");
    float name_left = rx;
    {
        int n = A.featured.count < 3 ? A.featured.count : 3;
        float vy = y + 28, room = w - lw - pad - 8;
        char nm[96];
        float k = 1, dir = 1;
        if (n == 0) {
            SDL_snprintf(nm, sizeof nm, "おまかせ");
        } else {
            float cyc = 2.8f;
            int idx = ambient_active() ? (int)(A.amb_t / cyc) % n : 0;
            float ph = ambient_active() ? (float)SDL_fmod(A.amb_t, cyc) : 0;
            float out = smooth((ph - (cyc - 0.35f)) / 0.35f);          /* 消えていく */
            float in = smooth(ph / 0.35f);                               /* 出てくる */
            if (ambient_active()) { k = in * (1 - out); dir = out > 0 ? -1 : 1; }
            SDL_snprintf(nm, sizeof nm, "%s？", REGIONS[A.featured.items[idx].region].name);
        }
        float size = fs(21);
        while (size > fs(14) && text_width(FONT_BOLD, size, nm, -1) > room) size -= 1;
        float lh = text_line_height(size), nw = text_width(FONT_BOLD, size, nm, -1);
        float base = vy + (text_line_height(fs(21)) - lh) / 2;
        name_left = rx - nw;
        ui_clip(x + lw, vy - 2, w - lw - pad + 2, text_line_height(fs(21)) + 4);
        text_draw_right(FONT_BOLD, size, rx, base + (1 - k) * 14 * dir, color_alpha(n ? ui.th.label : ui.th.label2, k), nm);
        ui_clip_end();
    }
    /* 真ん中の道のり: 電車が出発地から行き先へ進む（名前とぶつかるなら描かない） */
    {
        float ax = x + lw + 4, bx = x + w * 0.60f, ry = y + main_h - 14;
        if (bx > name_left - 12) bx = name_left - 12;
        if (bx - ax >= 36) {
            design_route(ax, ry, bx - ax, ui.th.blue_text, ui.th.orange);
            float s = ambient_active() ? smooth(fract((float)A.amb_t * 0.16f)) : 0.5f;
            ui_icon(ICON_TRAIN, ax + (bx - ax) * s - 7, ry - 17, 14, ui.th.blue_text);
        }
    }

    /* ミシン目: 点線と、両側の半円の切り欠き */
    float py = y + main_h;
    for (float dx = x + 14; dx < x + w - 14; dx += 8) ui_rect(dx, py - 0.5f, 4, 1, ui.th.sep);
    ui_circle(x, py, 8, card);
    ui_circle(x + w, py, 8, card);

    /* 半券: 日程 */
    static const char *const day_labels[] = {"日帰り", "1泊2日", "2泊以上"};
    int sel = A.days - 1;
    if (segmented_anim(x + pad, py + 10, w - pad * 2, day_labels, 3, &sel, &A.days_thumb, ui.th.dark ? hexc(0x0F1F1B) : hexc(0xE1EBE6))) {
        A.days = sel + 1;
        save_prefs();
    }
    return y + h;
}

/* ホームのおすすめのカード: 絵・所要時間・道のり・ひとこと */
static float home_card(float y, const Suggestion *sg, int i) {
    const Region *rg = &REGIONS[sg->region];
    const Origin *o = &ORIGINS[A.origin];
    float x = left(), w = inner_w(), pad = 16, art = 104, r = 18;
    float tw = w - pad * 2 - 20;
    char tbuf[32], meta[160];
    engine_format_minutes(sg->minutes, tbuf, sizeof tbuf);
    double km = engine_km(o->lat, o->lng, rg->lat, rg->lng);
    SDL_snprintf(meta, sizeof meta, "%s ・ %sから%s", rg->pref, o->name, engine_travel_mode(km));
    const char *blurb = rg->tagline[0] ? rg->tagline : SPOTS[rg->first].desc;
    float h = art + pad + fs(20) * 1.4f + fs(12) * 1.5f + 14 +
              text_draw_wrapped(FONT_REGULAR, fs(14), 0, 0, tw, fs(14) * 1.6f, ui.th.label2, blurb, 2, 0) + pad;

    unsigned id = fx_id(rg->id, 3);
    int p = ui_pressed(x, y, w, h);
    float sink = p ? 2 : 0;
    card_shadow(x, y, w, h, p ? 2 : 8, 1);
    ui_rrect(x + sink, y + sink, w - 2 * sink, h - 2 * sink, r, pressed_card(p));
    draw_postcard(x + sink, y + sink, w - 2 * sink, art, sg->region);
    ui_round_mask(x + sink, y + sink, w - 2 * sink, h - 2 * sink, r, ui.th.bg);
    ripple_draw(id, x, y, w, h, r, ui.th.bg, ui.th.label);

    /* 絵の上の札: 何番目か・片道の時間 */
    {
        char num[16];
        SDL_snprintf(num, sizeof num, "%02d", i + 1);
        float pw = text_width(FONT_BOLD, fs(12), num, -1) + 18, ph = 24;
        ui_rrect(x + 12, y + 12, pw, ph, ph / 2, rgba(0xFF, 0xFF, 0xFF, 235));
        text_draw_center(FONT_BOLD, fs(12), x + 12 + pw / 2, y + 12 + (ph - text_line_height(fs(12))) / 2, hexc(0x17332C), num);
        float tw2 = text_width(FONT_BOLD, fs(12), tbuf, -1) + 36;
        float bx = x + w - 12 - tw2;
        ui_rrect(bx, y + 12, tw2, ph, ph / 2, rgba(0x10, 0x26, 0x20, 210));
        ui_icon(ICON_CLOCK, bx + 8, y + 12 + 5, 14, rgba(0xFF, 0xFF, 0xFF, 255));
        text_draw(FONT_BOLD, fs(12), bx + 26, y + 12 + (ph - text_line_height(fs(12))) / 2, rgba(0xFF, 0xFF, 0xFF, 255), tbuf, -1);
    }

    float cy = y + art + pad, cx = x + pad;
    text_draw(FONT_BOLD, fs(20), cx, cy, ui.th.label, rg->name, -1);
    ui_icon(ICON_CHEVRON_R, x + w - pad - 12, cy + 6, 14, ui.th.label3);
    cy += fs(20) * 1.4f;
    float mx = text_draw(FONT_REGULAR, fs(12), cx, cy, ui.th.label2, meta, -1);
    design_route(mx + 10, cy + text_line_height(fs(12)) / 2, 54, ui.th.blue_text, ui.th.orange);
    cy += fs(12) * 1.5f + 14;
    text_draw_wrapped(FONT_REGULAR, fs(14), cx, cy, tw, fs(14) * 1.6f, ui.th.label2, blurb, 2, 1);

    if (hit_fx(id, x, y, w, h)) open_detail(sg->region, A.days, A.origin, A.genres);
    return y + h;
}

/* エリアのカード（おすすめの一覧）。点線の道のりと、行き先の理由を添える。 */
static float region_card(float y, const Suggestion *sg, int rank, int compact) {
    const Region *rg = &REGIONS[sg->region];
    const Origin *o = &ORIGINS[(compact || !A.result.count) ? A.origin : A.result.origin];
    float x = left(), w = inner_w(), pad = 16;
    float tw = w - pad * 2 - 20; /* 右の矢印のぶんを空ける */
    char tbuf[32], meta[160], names[256];
    engine_format_minutes(sg->minutes, tbuf, sizeof tbuf);
    double km = engine_km(o->lat, o->lng, rg->lat, rg->lng);
    SDL_snprintf(meta, sizeof meta, "%s ・ %sから%s %s", rg->pref, o->name, engine_travel_mode(km), tbuf);
    spot_names(rg, names, sizeof names, 3);
    const char *blurb = rg->tagline[0] ? rg->tagline : SPOTS[rg->first].desc;

    /* 高さを測る */
    float h = pad;
    h += fs(20) * 1.4f + 4;
    h += text_draw_wrapped(FONT_REGULAR, fs(12), 0, 0, tw, fs(12) * 1.5f, ui.th.label2, meta, 1, 0);
    h += 14 + 12; /* 道のり */
    h += text_draw_wrapped(FONT_REGULAR, fs(14), 0, 0, tw, fs(14) * 1.6f, ui.th.label2, blurb, compact ? 2 : 3, 0);
    if (!compact) h += 8 + text_draw_wrapped(FONT_REGULAR, fs(12), 0, 0, tw, fs(12) * 1.5f, ui.th.label2, names, 1, 0);
    if (sg->reason_count) h += 12 + fs(12) * 1.45f + 10;
    h += pad;

    unsigned id = fx_id(rg->id, 5);
    int p = ui_pressed(x, y, w, h);
    card_shadow(x, y, w, h, p ? 1 : 5, 0.9f);
    ui_rrect(x, y, w, h, 16, pressed_card(p));
    ripple_draw(id, x, y, w, h, 16, ui.th.bg, ui.th.label);

    float cy = y + pad, cx = x + pad;
    if (rank > 0) {
        /* 1〜3 位は、松葉色の帯で目立たせる */
        if (rank <= 3) ui_rrect(x, y + 14, 4, fs(20) * 1.4f, 2, ui.th.blue_text);
        char num[8];
        SDL_snprintf(num, sizeof num, "%02d", rank);
        text_draw_right(FONT_BOLD, fs(12), x + w - pad, cy + 5, rank <= 3 ? ui.th.blue_text : ui.th.label2, num);
    } else {
        ui_icon(ICON_CHEVRON_R, x + w - pad - 12, cy + 6, 14, ui.th.label3);
    }
    text_draw(FONT_BOLD, fs(20), cx, cy, ui.th.label, rg->name, -1);
    cy += fs(20) * 1.4f + 4;

    cy += text_draw_wrapped(FONT_REGULAR, fs(12), cx, cy, tw, fs(12) * 1.5f, ui.th.label2, meta, 1, 1);
    cy += 14;
    design_route(cx, cy, compact ? w - pad * 2 - 24 : 120, ui.th.blue_text, ui.th.orange);
    cy += 12;

    cy += text_draw_wrapped(FONT_REGULAR, fs(14), cx, cy, tw, fs(14) * 1.6f, ui.th.label2, blurb, compact ? 2 : 3, 1);
    if (!compact) {
        cy += 8;
        cy += text_draw_wrapped(FONT_REGULAR, fs(12), cx, cy, tw, fs(12) * 1.5f, ui.th.label2, names, 1, 1);
    }
    if (sg->reason_count) {
        cy += 12;
        float tx = cx;
        for (int i = 0; i < sg->reason_count; i++) {
            float tw2 = text_width(FONT_BOLD, fs(12), sg->reasons[i], -1) + 18;
            if (tx + tw2 > x + w - pad) break; /* 入る分だけ（元と同じ扱い） */
            tx += tag(tx, cy, sg->reasons[i], ui.th.blue_soft, ui.th.blue_text) + 6;
        }
    }
    if (hit_fx(id, x, y, w, h))
        open_detail(sg->region, compact ? A.days : A.result.days,
                    compact ? A.origin : A.result.origin, compact ? A.genres : A.result.genres);
    return y + h;
}

static float scr_home(Screen *s, float y) {
    float x = left(), w = inner_w();
    float top = y - content_top();                 /* ページの上端（画面の座標） */
    char buf[96];
    refresh_featured();

    /* ---- 景色の上の文字（高さを先に決める） ---- */
    float by = top + ui.safe_top + 8;
    float ey = by + 30 + 26;
    float th = text_line_height(fs(31));
    float hy = ey + fs(12) * 1.6f + 4;
    float sy = hy + th * 2 + 6;
    float sub_h = text_draw_wrapped(FONT_REGULAR, fs(14), x, sy, w, fs(14) * 1.6f, ui.th.label2,
                                    "行きたいことを一文で。時間まで考えた旅程にします。", 2, 0);
    float card_top = sy + sub_h + 92;
    float hero_bottom = card_top + 58;

    draw_hero(top, hero_bottom, s->scroll);

    /* 屋号の行 */
    float e0 = reveal(0);
    Color ink = color_alpha(ui.th.label, e0), ink2 = color_alpha(ui.th.label2, e0);
    ui_rrect(x, by, 30, 30, 9, color_alpha(ui.th.blue, e0));
    text_draw_center(FONT_BOLD, fs(15), x + 15, by + (30 - text_line_height(fs(15))) / 2, color_alpha(ui.th.on_blue, e0), "旅");
    text_draw(FONT_BOLD, fs(16), x + 40, by + 4, ink, "旅さき", -1);
    SDL_snprintf(buf, sizeof buf, "オフラインで動く");
    {
        float pw = text_width(FONT_BOLD, fs(11), buf, -1) + 18;
        ui_rrect(x + w - pw, by + 4, pw, 22, 11, color_alpha(ui.th.card, 0.85f * e0));
        text_draw_center(FONT_BOLD, fs(11), x + w - pw / 2, by + 4 + (22 - text_line_height(fs(11))) / 2,
                         color_alpha(ui.th.blue_text, e0), buf);
    }

    /* 季節の一行と、大きな問いかけ */
    float e1 = reveal(0.06f), d1 = 12 * (1 - e1);
    SDL_snprintf(buf, sizeof buf, "%d月 ・ %sの旅を、ここから", A.month, season_name(season_of(A.month)));
    ui_icon(season_of(A.month) == SEASON_WINTER ? ICON_SNOW : ICON_SPARKLE, x, ey + d1 + 1, 14,
            color_alpha(ui.th.blue_text, e1));
    text_draw(FONT_BOLD, fs(12), x + 19, ey + d1, color_alpha(ui.th.blue_text, e1), buf, -1);
    text_draw(FONT_BOLD, fs(31), x, hy + d1, color_alpha(ui.th.label, e1), "どんな旅に", -1);
    text_draw(FONT_BOLD, fs(31), x, hy + th + d1, color_alpha(ui.th.label, e1), "出かけたい？", -1);
    /* 空の上の説明は、どの季節の空でも 4.5:1 を超えるよう、少し濃い色で */
    Color sub = ui.th.dark ? ui.th.label2 : color_mix(ui.th.label, ui.th.label2, 0.5f);
    text_draw_wrapped(FONT_REGULAR, fs(14), x, sy + d1, w, fs(14) * 1.6f, color_alpha(sub, e1),
                      "行きたいことを一文で。時間まで考えた旅程にします。", 2, 1);
    (void)ink2;

    /* ---- 浮かぶ入力のカード ---- */
    float e2 = reveal(0.14f), d2 = 18 * (1 - e2);
    y = card_top + d2;
    {
        float pad = 16;
        float card_h = pad + fs(12) * 1.5f + 8 + 58 + 12 + 28 + 18 + (70 + 54) + 16 + 56 + pad;
        Color card = ui.th.card;
        card_shadow(x, y, w, card_h, 14, 1.3f);
        ui_rrect(x, y, w, card_h, 22, card);
        float cy = y + pad;
        text_draw(FONT_BOLD, fs(12), x + pad, cy, ui.th.label, "やりたいこと", -1);
        text_draw_right(FONT_REGULAR, fs(11), x + w - pad, cy + 1, ui.th.label2, "自由に書けます");
        cy += fs(12) * 1.5f + 8;
        cy = search_field(x + pad, cy, w - pad * 2);
        cy += 12;
        const char *ex[3];
        int n = season_examples(ex);
        float exx = x + pad;
        for (int i = 0; i < n; i++) {
            float ew = design_example(exx, cy, ex[i], x + w - pad);
            if (ew < 0) break;
            exx += ew + 8;
        }
        cy += 28 + 18;
        cy = ticket(x + pad, cy, w - pad * 2, card);
        cy += 16;
        if (hero_button(x + pad, cy, w - pad * 2, "旅程をつくる", card)) run_search();
        y += card_h;
        reveal_veil(e2, x, card_top + d2, w, card_h);
    }

    /* ---- 気分 ---- */
    {
        float e3 = reveal(0.22f), d3 = 16 * (1 - e3);
        float y0 = y + d3;
        y = design_caption(y0 + 6, "気分", "いくつでも選べます");
        y = genre_chips(y);
        reveal_veil(e3, x, y0, w, y - y0);
    }

    /* ---- 今月のおすすめ ---- */
    char dl[16], note[64];
    days_label(A.days, dl, sizeof dl);
    SDL_snprintf(buf, sizeof buf, "%d月のおすすめ", A.month);
    SDL_snprintf(note, sizeof note, "%sから・%s", ORIGINS[A.origin].name, dl);
    y = design_caption(y + 14, buf, note);
    for (int i = 0; i < A.featured.count && i < 3; i++) {
        float e = reveal(0.30f + 0.07f * (float)i), d = 22 * (1 - e);
        float y0 = y + d;
        y = home_card(y0, &A.featured.items[i], i) - d;
        reveal_veil(e, x, y0, w, y + d - y0);
        y += 14;
    }
    y = footnote(y, "入れた内容は端末の中だけ。通信しないときも、同じように旅程をつくります。");
    return y + 10;
}

/* ------------------------------------------------------------------ */
/* 画面: おすすめの一覧                                                 */
/* ------------------------------------------------------------------ */

static float scr_results(Screen *s, float y) {
    (void)s;
    Result *r = &A.result;
    y = large_title(y, "おすすめの行き先", NULL);

    /* 読み取ったこと */
    float x = left(), w = inner_w();
    const char *labels[8];
    char lb[8][64];
    int n = 0;
    SDL_snprintf(lb[n], sizeof lb[n], "%sから", ORIGINS[r->origin].name); labels[n] = lb[n]; n++;
    days_label(r->days, lb[n], sizeof lb[n]); labels[n] = lb[n]; n++;
    if (r->genres) { genres_label(r->genres, lb[n], sizeof lb[n]); labels[n] = lb[n]; n++; }
    if (r->parsed.tags & T_AUTUMN) { labels[n++] = "紅葉"; }
    if (r->parsed.tags & T_SAKURA) { labels[n++] = "桜"; }
    if (r->parsed.tags & T_HERITAGE) { labels[n++] = "世界遺産"; }
    if (r->parsed.tags & T_NIGHT) { labels[n++] = "夜景"; }
    if (r->parsed.pref[0] && n < 8) { SDL_snprintf(lb[n], sizeof lb[n], "%s", r->parsed.pref); labels[n] = lb[n]; n++; }

    float pad = 16;
    float text_h = A.query[0] ? text_draw_wrapped(FONT_REGULAR, fs(15), 0, 0, w - pad * 2, fs(15) * 1.5f, ui.th.label, A.query, 3, 0) + 6 : 0;
    float tags_h = tag_row(0, -10000, w - pad * 2, labels, n, ui.th.fill, ui.th.label);
    float h = pad + fs(13) * 1.45f + 6 + text_h + tags_h + pad;
    ui_rrect(x, y, w, h, 16, ui.th.card);
    float cy = y + pad;
    ui_icon(ICON_SPARKLE, x + pad, cy + 1, 16, ui.th.blue_text);
    text_draw(FONT_BOLD, fs(13), x + pad + 22, cy, ui.th.blue_text, "希望から読み取ったこと", -1);
    cy += fs(13) * 1.45f + 6;
    if (A.query[0]) {
        char quoted[600];
        SDL_snprintf(quoted, sizeof quoted, "「%s」", A.query);
        cy += text_draw_wrapped(FONT_REGULAR, fs(15), x + pad, cy, w - pad * 2, fs(15) * 1.5f, ui.th.label, quoted, 3, 1) + 6;
    }
    tag_row(x + pad, cy, w - pad * 2, labels, n, ui.th.fill, ui.th.label);
    y += h;

    if (r->count == 0) {
        y = footnote(y + 8, "合う行き先が見つかりませんでした。気分の札を減らすか、県の名前を外してみてください。");
        return y;
    }
    char head[64];
    SDL_snprintf(head, sizeof head, "合いそうな順に %d か所", r->count);
    y = section(y + 6, head);
    for (int i = 0; i < r->count; i++) {
        y = region_card(y, &r->items[i], i + 1, 0);
        y += 12;
    }
    y = footnote(y, "移動の時間は距離から出した目安です。出かける前に、時刻表や乗り換えの案内で確かめてください。");
    return y;
}

/* ------------------------------------------------------------------ */
/* 画面: エリアと回りかた                                               */
/* ------------------------------------------------------------------ */

enum { TL_DEPART, TL_ARRIVE, TL_SPOT, TL_MOVE, TL_LUNCH, TL_STAY, TL_LEAVE, TL_HOME, TL_DAY };
typedef struct { int kind, time, stop; char text[160]; } TLItem;

static int build_timeline(const Screen *s, TLItem *it, int max) {
    const Plan *p = &s->plan;
    const Region *rg = &REGIONS[s->region];
    const Origin *o = &ORIGINS[s->origin];
    int n = 0;
    char t[32];
    double km = engine_km(o->lat, o->lng, rg->lat, rg->lng);
#define ADD(k, tm, st, ...) do { if (n < max) { it[n].kind = (k); it[n].time = (tm); it[n].stop = (st); SDL_snprintf(it[n].text, sizeof it[n].text, __VA_ARGS__); n++; } } while (0)
    for (int d = 1; d <= p->days; d++) {
        if (p->days > 1) ADD(TL_DAY, 0, -1, "%d日目", d);
        if (d == 1) {
            engine_format_minutes(p->travel_min, t, sizeof t);
            ADD(TL_DEPART, p->day_start[0] - p->travel_min, -1, "%sを出発（%s %s）", o->name, engine_travel_mode(km), t);
            ADD(TL_ARRIVE, p->day_start[0], -1, "%sに着く", rg->station);
        } else {
            ADD(TL_ARRIVE, p->day_start[d - 1], -1, "宿を出る");
        }
        for (int i = 0; i < p->count; i++) {
            const PlanStop *ps = &p->stops[i];
            if (ps->day != d) continue;
            engine_format_minutes(ps->move_min, t, sizeof t);
            ADD(TL_MOVE, 0, i, "%s %s", ps->walk ? "歩いて" : "バス・電車で", t);
            ADD(TL_SPOT, ps->arrive, i, "%s", SPOTS[ps->spot].name);
            if (ps->lunch_after) ADD(TL_LUNCH, ps->leave, -1, "お昼ごはん（50分）");
        }
        if (d < p->days) {
            ADD(TL_STAY, p->day_end[d - 1], -1, "%s周辺に泊まる", rg->name);
        } else {
            ADD(TL_LEAVE, p->day_end[d - 1], -1, "%sを出る", rg->station);
            ADD(TL_HOME, p->day_end[d - 1] + p->travel_min, -1, "%sに帰り着く", o->name);
        }
    }
#undef ADD
    return n;
}

static float spot_card_height(const Spot *sp, float w, char *meta, size_t mn) {
    char fee[32] = "", hours[32] = "";
    if (sp->fee == 0) SDL_snprintf(fee, sizeof fee, " ・ 無料");
    else if (sp->fee > 0) SDL_snprintf(fee, sizeof fee, " ・ %d円", sp->fee);
    if (sp->open == 0 && sp->close == 24) SDL_snprintf(hours, sizeof hours, " ・ いつでも");
    else if (sp->open >= 0 && sp->close > sp->open) SDL_snprintf(hours, sizeof hours, " ・ %d〜%d時", sp->open, sp->close);
    SDL_snprintf(meta, mn, "%s ・ %d分%s%s", sp->category, sp->dwell, fee, hours);
    float h = 14 + fs(17) * 1.4f + fs(13) * 1.45f + 6;
    h += text_draw_wrapped(FONT_REGULAR, fs(15), 0, 0, w - 28, fs(15) * 1.5f, ui.th.label, sp->desc, 3, 0);
    return h + 14;
}

static float scr_detail(Screen *s, float y) {
    const Region *rg = &REGIONS[s->region];
    char sub[160];
    SDL_snprintf(sub, sizeof sub, "%s ・ 玄関口は%s", rg->pref, rg->station);
    y = large_title(y, rg->name, sub);
    float x = left(), w = inner_w();

    /* 紹介 */
    const char *intro = rg->desc[0] ? rg->desc : NULL;
    if (rg->tagline[0] || intro) {
        float pad = 16, h = pad;
        if (rg->tagline[0]) h += fs(17) * 1.45f + 4;
        if (intro) h += text_draw_wrapped(FONT_REGULAR, fs(15), 0, 0, w - 2 * pad, fs(15) * 1.6f, ui.th.label, intro, 0, 0);
        h += pad;
        ui_rrect(x, y, w, h, 16, ui.th.card);
        float cy = y + pad;
        if (rg->tagline[0]) { text_draw(FONT_BOLD, fs(17), x + pad, cy, ui.th.label, rg->tagline, -1); cy += fs(17) * 1.45f + 4; }
        if (intro) text_draw_wrapped(FONT_REGULAR, fs(15), x + pad, cy, w - 2 * pad, fs(15) * 1.6f, ui.th.label, intro, 0, 1);
        y += h + 12;
    }

    /* 数字の欄 */
    {
        float h = 74;
        ui_rrect(x, y, w, h, 16, ui.th.card);
        char a[32], b[32], c[32];
        engine_format_minutes(s->plan.travel_min, a, sizeof a);
        SDL_snprintf(b, sizeof b, "%dか所", s->plan.count);
        days_label(s->days, c, sizeof c);
        const char *heads[3] = {"片道の目安", "回る所", "日程"};
        const char *vals[3] = {a, b, c};
        float cw = w / 3;
        for (int i = 0; i < 3; i++) {
            float cx = x + cw * (float)i + cw / 2;
            text_draw_center(FONT_REGULAR, fs(12), cx, y + 14, ui.th.label2, heads[i]);
            text_draw_center(FONT_BOLD, fs(19), cx, y + 14 + fs(12) * 1.45f + 2, ui.th.label, vals[i]);
            if (i) ui_vhairline(x + cw * (float)i, y + 16, h - 32, ui.th.sep);
        }
        y += h;
    }

    /* 保存 */
    int saved = saved_index(s->region, s->days, s->origin) >= 0;
    y += 12;
    if (secondary_button(x, y, w, saved ? "保存しました" : "この旅を保存", saved ? ICON_BOOKMARK_FILL : ICON_BOOKMARK, saved))
        toggle_saved(s);
    y += 50;

    /* 回りかた */
    y = section(y + 8, "回りかた");
    TLItem items[64];
    int n = build_timeline(s, items, 64);
    float tcol = x, dotx = x + 58, cardx = x + 74, cardw = w - 74;
    float prev_dot = -1;
    for (int i = 0; i < n; i++) {
        TLItem *it = &items[i];
        char tm[16];
        if (it->kind == TL_DAY) {
            y += i ? 14 : 0;
            text_draw(FONT_BOLD, fs(20), x, y, ui.th.label, it->text, -1);
            y += fs(20) * 1.45f + 8;
            prev_dot = -1;
            continue;
        }
        if (it->kind == TL_MOVE) {
            float h = fs(13) * 1.45f + 12;
            ui_icon(s->plan.stops[it->stop].walk ? ICON_WALK : ICON_TRAIN, cardx + 2, y + 6, 15, ui.th.label3);
            text_draw(FONT_REGULAR, fs(13), cardx + 24, y + 6, ui.th.label2, it->text, -1);
            y += h;
            continue;
        }
        float h, doty;
        Color dot = ui.th.label3;
        if (it->kind == TL_SPOT) {
            const PlanStop *ps = &s->plan.stops[it->stop];
            const Spot *sp = &SPOTS[ps->spot];
            char meta[128];
            h = spot_card_height(sp, cardw, meta, sizeof meta);
            doty = y + 14 + fs(17) * 0.7f;
            dot = ui.th.blue_text;
            if (prev_dot >= 0) ui_rect(dotx - 1, prev_dot, 2, doty - prev_dot, ui.th.sep);
            ui_rrect(cardx, y, cardw, h, 14, ui.th.card);
            float cy = y + 14;
            text_draw(FONT_BOLD, fs(17), cardx + 14, cy, ui.th.label, sp->name, -1);
            cy += fs(17) * 1.4f;
            text_draw(FONT_REGULAR, fs(13), cardx + 14, cy, ui.th.label2, meta, -1);
            cy += fs(13) * 1.45f + 6;
            text_draw_wrapped(FONT_REGULAR, fs(15), cardx + 14, cy, cardw - 28, fs(15) * 1.5f, ui.th.label, sp->desc, 3, 1);
            const char *lab = NULL;
            if (engine_in_season(sp, A.month, A.day, &lab)) {
                char b[48];
                SDL_snprintf(b, sizeof b, "%sの見頃", lab);
                float tw = text_width(FONT_BOLD, fs(12), b, -1) + 18;
                tag(cardx + cardw - tw - 12, y + 12, b, ui.th.blue_soft, ui.th.blue_text);
            }
            hhmm(it->time, tm, sizeof tm);
            text_draw(FONT_BOLD, fs(15), tcol, doty - text_line_height(fs(15)) / 2, ui.th.label, tm, -1);
            ui_circle(dotx, doty, 6, dot);
            ui_circle(dotx, doty, 2.5f, ui.th.bg);
        } else {
            h = fs(15) * 1.45f + 14;
            doty = y + h / 2;
            if (it->kind == TL_LUNCH) dot = ui.th.orange;
            if (it->kind == TL_STAY) dot = ui.th.purple;
            if (it->kind == TL_DEPART || it->kind == TL_HOME) dot = ui.th.green;
            if (prev_dot >= 0) ui_rect(dotx - 1, prev_dot, 2, doty - prev_dot, ui.th.sep);
            hhmm(it->time, tm, sizeof tm);
            text_draw(FONT_BOLD, fs(15), tcol, doty - text_line_height(fs(15)) / 2, ui.th.label2, tm, -1);
            ui_circle(dotx, doty, 5, dot);
            text_draw(it->kind == TL_STAY ? FONT_BOLD : FONT_REGULAR, fs(15), cardx + 2,
                      doty - text_line_height(fs(15)) / 2, ui.th.label, it->text, -1);
        }
        prev_dot = doty;
        y += h + 6;
    }
    y = footnote(y + 4,
                 "時刻と移動は、距離から出した目安です。電車・バスの時刻、開いている時間、料金は出かける前に確かめてください。");
    return y;
}

/* ------------------------------------------------------------------ */
/* 画面: 出発地・保存した旅・設定                                       */
/* ------------------------------------------------------------------ */

static float scr_origin(Screen *s, float y) {
    (void)s;
    y = large_title(y, "出発地", "行き先までの時間を、この街から考えます。");
    for (int i = 0; i < ORIGIN_COUNT; i++) {
        if (list_row(left(), y, inner_w(), 50, ORIGINS[i].name, NULL, 0, i == A.origin, i == 0, i == ORIGIN_COUNT - 1)) {
            A.origin = i;
            save_prefs();
            pop();
        }
        y += 50;
    }
    return y;
}

static float scr_saved(Screen *s, float y) {
    (void)s;
    y = large_title(y, "保存した旅", NULL);
    if (A.saved_count == 0) {
        float x = left(), w = inner_w(), h = 220;
        ui_rrect(x, y, w, h, 16, ui.th.card);
        ui_circle(x + w / 2, y + 62, 30, ui.th.blue_soft);
        ui_icon(ICON_BOOKMARK, x + w / 2 - 15, y + 47, 30, ui.th.blue_text);
        text_draw_center(FONT_BOLD, fs(17), x + w / 2, y + 110, ui.th.label, "保存した旅はまだありません");
        text_draw_wrapped(FONT_REGULAR, fs(15), x + 24, y + 142, w - 48, fs(15) * 1.5f, ui.th.label2,
                          "行き先を開いて「この旅を保存」を押すと、ここに並びます。圏外でも見られます。", 0, 1);
        return y + h;
    }
    for (int i = 0; i < A.saved_count; i++) {
        SavedTrip *t = &A.saved[i];
        int r = region_by_id(t->region_id);
        if (r < 0) continue;
        const Region *rg = &REGIONS[r];
        float x = left(), w = inner_w(), h = 16 + fs(17) * 1.45f + fs(14) * 1.45f + 16;
        int p = ui_pressed(x, y, w, h);
        int first = i == 0, last = i == A.saved_count - 1;
        Color bg = pressed_card(p);
        if (first && last) ui_rrect(x, y, w, h, 14, bg);
        else if (first) { ui_rrect(x, y, w, h, 14, bg); ui_rect(x, y + h - 14, w, 14, bg); }
        else if (last) { ui_rrect(x, y, w, h, 14, bg); ui_rect(x, y, w, 14, bg); }
        else ui_rect(x, y, w, h, bg);
        ui_rrect(x + 14, y + h / 2 - 18, 36, 36, 9, ui.th.blue_soft);
        ui_icon(ICON_PIN, x + 22, y + h / 2 - 10, 20, ui.th.blue_text);
        text_draw(FONT_BOLD, fs(17), x + 62, y + 16, ui.th.label, rg->name, -1);
        char line[160], dl[16];
        days_label(t->days, dl, sizeof dl);
        SDL_snprintf(line, sizeof line, "%s ・ %sから%s ・ %sに保存", rg->pref, ORIGINS[t->origin].name, dl, t->date);
        text_draw(FONT_REGULAR, fs(14), x + 62, y + 16 + fs(17) * 1.45f, ui.th.label2, line, -1);
        ui_icon(ICON_CHEVRON_R, x + w - 28, y + h / 2 - 7, 14, ui.th.label3);
        if (!last) ui_hairline(x + 62, y + h - 1.0f / ui.scale, w - 62, ui.th.sep);
        if (ui_hit(x, y, w, h)) open_detail(r, t->days, t->origin, t->genres);
        y += h;
    }
    y = footnote(y, "保存した旅は、この端末の中にだけ残ります。");
    return y;
}

static float scr_settings(Screen *s, float y) {
    (void)s;
    y = large_title(y, "設定", NULL);
    float x = left(), w = inner_w();

    y = section(y, "表示");
    {
        float h = 16 + (fs(15) * 1.45f + 8 + 34 + 16) * 3;
        ui_rrect(x, y, w, h, 14, ui.th.card);
        float cy = y + 16;
        text_draw(FONT_REGULAR, fs(15), x + 16, cy, ui.th.label, "配色", -1);
        cy += fs(15) * 1.45f + 8;
        static const char *const th[] = {"端末に合わせる", "明るい", "暗い"};
        if (segmented(x + 16, cy, w - 32, th, 3, &A.theme_mode)) { apply_theme(); save_prefs(); }
        cy += 34 + 16;
        text_draw(FONT_REGULAR, fs(15), x + 16, cy, ui.th.label, "文字の大きさ", -1);
        cy += fs(15) * 1.45f + 8;
        static const char *const ts[] = {"ふつう", "大きめ"};
        if (segmented(x + 16, cy, w - 32, ts, 2, &A.text_large)) { apply_theme(); save_prefs(); }
        cy += 34 + 16;
        text_draw(FONT_REGULAR, fs(15), x + 16, cy, ui.th.label, "動き", -1);
        cy += fs(15) * 1.45f + 8;
        static const char *const mo[] = {"あり", "へらす"};
        if (segmented(x + 16, cy, w - 32, mo, 2, &A.reduce_motion)) save_prefs();
        y += h;
    }

    y = section(y + 6, "旅の初期設定");
    if (list_row(x, y, w, 50, "出発する街", ORIGINS[A.origin].name, 1, 0, 1, 1)) push(SCR_ORIGIN);
    y += 50;

    y = section(y + 6, "このアプリについて");
    char data[64];
    SDL_snprintf(data, sizeof data, "%dエリア・%dか所", REGION_COUNT, SPOT_COUNT);
    list_row(x, y, w, 50, "収録", data, 0, 0, 1, 0);
    y += 50;
    if (list_row(x, y, w, 50, "行き先の選びかた", NULL, 1, 0, 0, 0)) push(SCR_ABOUT_AI);
    y += 50;
    if (list_row(x, y, w, 50, "データの出典", NULL, 1, 0, 0, 0)) push(SCR_CREDITS);
    y += 50;
    list_row(x, y, w, 50, "版", APP_VERSION, 0, 0, 0, 1);
    y += 50;
    y = footnote(y, "旅さきは通信をしません。位置情報も使わず、希望の文や保存した旅は端末の外に出ません。");
    return y;
}

static float text_card(float y, const char *title, const char *body) {
    float x = left(), w = inner_w(), pad = 16;
    float h = pad + (title ? fs(17) * 1.45f + 4 : 0) +
              text_draw_wrapped(FONT_REGULAR, fs(15), 0, 0, w - 2 * pad, fs(15) * 1.6f, ui.th.label, body, 0, 0) + pad;
    ui_rrect(x, y, w, h, 14, ui.th.card);
    float cy = y + pad;
    if (title) { text_draw(FONT_BOLD, fs(17), x + pad, cy, ui.th.label, title, -1); cy += fs(17) * 1.45f + 4; }
    text_draw_wrapped(FONT_REGULAR, fs(15), x + pad, cy, w - 2 * pad, fs(15) * 1.6f, ui.th.label, body, 0, 1);
    return y + h + 12;
}

static float scr_about_ai(Screen *s, float y) {
    (void)s;
    y = large_title(y, "行き先の選びかた", NULL);
    y = text_card(y, "1. 希望を読む",
                  "書いた文から、気分（温泉・歴史・海など）、季節のもの（紅葉・桜・夜景）、日程（日帰り・1泊）、出発地（「大阪から」）、"
                  "行きたい県や場所の名前を読み取ります。札で選んだ気分も足します。");
    y = text_card(y, "2. エリアに点数をつける",
                  "収録したエリアごとに、気分に合う見どころの数、名所の多さ、いまの季節に見頃のもの、出発地からの時間が日程に合うかを足し合わせます。"
                  "同じ県ばかりにならないように並べ替えます。");
    y = text_card(y, "3. 回りかたを組む",
                  "玄関口の駅から近い順に、好みに合う所を選び、滞在の目安・開いている時間・お昼をはさんで1日に入る分だけ並べます。");
    y = text_card(y, "端末の中だけで動きます",
                  "大きな言語モデルは使っていません。通信をしないので、圏外でも同じ答えが出ます。"
                  "移動の時間は距離からの目安なので、出かける前に時刻表で確かめてください。");
    return y;
}

static float scr_credits(Screen *s, float y) {
    (void)s;
    y = large_title(y, "データの出典", NULL);
    y = text_card(y, "スポットの説明文",
                  "ウィキペディア日本語版の記事をもとに、旅さきで短く書き直したものです。"
                  "© ウィキペディアの執筆者（CC BY-SA 4.0）。");
    y = text_card(y, "スポットの名前・位置・分類",
                  "Wikidata（CC0 1.0）、ウィキペディア、自治体のオープンデータ、旅さきプロジェクトで集めて確かめたもの。"
                  "OpenStreetMap 由来の項目は © OpenStreetMap contributors（ODbL 1.0）。");
    y = text_card(y, "書体",
                  "Noto Sans JP（SIL Open Font License 1.1）。");
    y = text_card(y, "部品",
                  "SDL 3（zlib License）、stb_truetype（パブリックドメイン / MIT）。");
    y = footnote(y, "収録はリポジトリの kb/ から app-c/tools/gen_data.py で作っています。位置を Yahoo! のサービスで求めたスポットは入れていません。");
    return y;
}

/* ------------------------------------------------------------------ */
/* 画面を描く                                                           */
/* ------------------------------------------------------------------ */

static const char *screen_title(const Screen *s) {
    switch (s->type) {
    case SCR_HOME: return "旅さき";
    case SCR_RESULTS: return "おすすめの行き先";
    case SCR_DETAIL: return REGIONS[s->region].name;
    case SCR_ORIGIN: return "出発地";
    case SCR_SAVED: return "保存した旅";
    case SCR_SETTINGS: return "設定";
    case SCR_CREDITS: return "データの出典";
    case SCR_ABOUT_AI: return "行き先の選びかた";
    }
    return "";
}

static void draw_screen(Screen *s, float x0, int depth) {
    OX = x0;
    /* 地 */
    ui_rect(x0, 0, ui.w, ui.h, ui.th.bg);
    float y0 = content_top() - s->scroll;
    float y = y0;
    ui.hit_min_y = content_top();
    ui.hit_max_y = tabbar_top();
    switch (s->type) {
    case SCR_HOME: y = scr_home(s, y); break;
    case SCR_RESULTS: y = scr_results(s, y); break;
    case SCR_DETAIL: y = scr_detail(s, y); break;
    case SCR_ORIGIN: y = scr_origin(s, y); break;
    case SCR_SAVED: y = scr_saved(s, y); break;
    case SCR_SETTINGS: y = scr_settings(s, y); break;
    case SCR_CREDITS: y = scr_credits(s, y); break;
    case SCR_ABOUT_AI: y = scr_about_ai(s, y); break;
    }
    s->content_h = y - y0 + 28;

    /* 上のバー: 大きな見出しが隠れたら、小さな見出しを出す */
    ui.hit_min_y = 0;
    ui.hit_max_y = content_top();
    float fade = (s->scroll - 24) / 24;
    if (fade < 0) fade = 0;
    if (fade > 1) fade = 1;
    float bar_h = content_top();
    if (fade > 0) {
        ui_rect(x0, 0, ui.w, bar_h, color_alpha(ui.th.bar, fade));
        ui_hairline(x0, bar_h - 1.0f / ui.scale, ui.w, color_alpha(ui.th.sep, fade));
        text_draw_center(FONT_BOLD, fs(17), x0 + ui.w / 2, ui.safe_top + (NAV_H - text_line_height(fs(17))) / 2,
                         color_alpha(ui.th.label, fade), screen_title(s));
    } else if (s->type != SCR_HOME) {
        ui_rect(x0, 0, ui.w, bar_h, ui.th.bg);
    }
    if (depth > 1) {
        float bx = x0 + 8 + ui.safe_left, by = ui.safe_top;
        int p = ui_pressed(bx, by, 96, NAV_H);
        Color c = p ? color_alpha(ui.th.blue_text, 0.5f) : ui.th.blue_text;
        ui_icon(ICON_CHEVRON_L, bx, by + NAV_H / 2 - 11, 22, c);
        text_draw(FONT_REGULAR, fs(17), bx + 22, by + (NAV_H - text_line_height(fs(17))) / 2, c, "戻る", -1);
        if (ui_hit(bx, by, 96, NAV_H)) { blur_field(); pop(); }
    }
    ui.hit_min_y = content_top();
    ui.hit_max_y = tabbar_top();
}

/* 下のタブ。選んだタブの下の丸い札が、すべって移る */
static void draw_tabbar(void) {
    float y = tabbar_top();
    ui.hit_min_y = y;
    ui.hit_max_y = ui.h;
    ui_rect(0, y, ui.w, ui.h - y, ui.th.bar);
    ui_hairline(0, y, ui.w, ui.th.sep);
    static const char *const names[TAB_COUNT] = {"つくる", "保存", "設定"};
    static const int icons[TAB_COUNT] = {ICON_SPARKLE, ICON_BOOKMARK, ICON_SETTINGS};
    float tw = (ui.w - ui.safe_left - ui.safe_right) / TAB_COUNT;
    float target = ui.safe_left + tw * ((float)A.tab + 0.5f);
    if (A.pill_x <= 0 || !motion_on()) A.pill_x = target;
    float d = target - A.pill_x;
    A.pill_x += d * (1 - SDL_expf(-A.frame_dt * 14));
    if (SDL_fabsf(d) > 0.3f) fx_keep(0.05);
    else A.pill_x = target;
    /* 動いている間は少し横に伸びる */
    float stretch = SDL_fabsf(d) * 0.25f;
    if (stretch > 22) stretch = 22;
    ui_rrect(A.pill_x - 28 - stretch / 2, y + 3, 56 + stretch, 30, 15, ui.th.blue_soft);
    for (int i = 0; i < TAB_COUNT; i++) {
        float x = ui.safe_left + tw * (float)i;
        int on = i == A.tab;
        Color c = on ? ui.th.blue_text : ui.th.label2;
        int icon = icons[i];
        if (icon == ICON_BOOKMARK && on) icon = ICON_BOOKMARK_FILL;
        /* 選んだ瞬間に、アイコンが小さく跳ねる */
        float bt = on && motion_on() ? (float)((ui.now - A.tab_t) / 0.32) : 1;
        float lift = bt < 1 ? SDL_sinf(clamp01(bt) * 3.14159f) * 4 : 0;
        ui_icon(icon, x + tw / 2 - 11, y + 7 - lift, 22, c);
        text_draw_center(on ? FONT_BOLD : FONT_REGULAR, 10.5f, x + tw / 2, y + 33, c, names[i]);
        if (ui_hit(x, y, tw, TAB_H)) {
            blur_field();
            A.tab_t = ui.now;
            fx_keep(0.35);
            if (A.tab == i) {
                /* 同じタブをもう一度: 一番上に戻る */
                Stack *st = cur_stack();
                if (st->depth > 1) {
                    A.anim_from = st->s[st->depth - 1];
                    st->depth = 1;
                    A.anim = -1;
                    A.anim_start = ui.now;
                } else {
                    st->s[0].vel = 0;
                    st->s[0].scroll = 0;
                }
            } else {
                A.tab = i;
                A.anim = 0;
                if (i == TAB_SEARCH && cur_stack()->depth == 1) { A.home_enter = ui.now; fx_keep(1.0); }
            }
        }
    }
}

static float ease_out(float t) { return 1 - powf(1 - t, 3); }

static void draw_frame(void) {
    Stack *st = cur_stack();
    float t = 1;
    if (A.anim) {
        t = (float)((ui.now - A.anim_start) / ANIM_SEC);
        if (t >= 1) { t = 1; A.anim = 0; }
    }
    ui.blocked = A.anim != 0;
    float e = ease_out(t);
    if (A.anim == 1 && st->depth >= 2) {
        /* 進む: 下の画面は少し左へ、新しい画面が右から */
        int tap = ui.tap; ui.tap = 0;
        draw_screen(&st->s[st->depth - 2], -ui.w * 0.3f * e, st->depth - 1);
        ui_rect(0, 0, ui.w, ui.h, rgba(0, 0, 0, (Uint8)(e * (ui.th.dark ? 90 : 40))));
        ui.tap = tap;
        float x = ui.w * (1 - e);
        ui_rect(x - 10, 0, 10, ui.h, rgba(0, 0, 0, (Uint8)(18 * e)));
        draw_screen(&st->s[st->depth - 1], x, st->depth);
    } else if (A.anim == -1) {
        draw_screen(&st->s[st->depth - 1], -ui.w * 0.3f * (1 - e), st->depth);
        ui_rect(0, 0, ui.w, ui.h, rgba(0, 0, 0, (Uint8)((1 - e) * (ui.th.dark ? 90 : 40))));
        float x = ui.w * e;
        ui_rect(x - 10, 0, 10, ui.h, rgba(0, 0, 0, (Uint8)(18 * (1 - e))));
        draw_screen(&A.anim_from, x, st->depth + 1);
    } else {
        draw_screen(top(), 0, st->depth);
    }
    ui.blocked = 0;
    draw_tabbar();
    ui.tap = 0;
}

/* ------------------------------------------------------------------ */
/* 指の動き（引っぱって動かす・はじく）                                 */
/* ------------------------------------------------------------------ */

static float max_scroll(const Screen *s) {
    float visible = tabbar_top() - content_top();
    float m = s->content_h - visible;
    return m > 0 ? m : 0;
}

static void update_scroll(float dt) {
    Screen *s = top();
    float mx = max_scroll(s);
    if (ui.down && ui.dragging && !A.anim) {
        float target = s->drag_scroll - (ui.my - ui.py);
        /* 端を超えたら重くする */
        if (target < 0) target = target / 3;
        else if (target > mx) target = mx + (target - mx) / 3;
        s->scroll = target;
        s->vel = 0;
        return;
    }
    if (s->vel != 0) {
        s->scroll += s->vel * dt;
        s->vel *= powf(0.135f, dt);         /* はじいたあと、だんだん止まる */
        if (fabsf(s->vel) < 8) s->vel = 0;
        if (s->scroll < 0 || s->scroll > mx) s->vel *= powf(0.0001f, dt);
    }
    if (s->vel == 0 || s->scroll < -80 || s->scroll > mx + 80) {
        if (s->scroll < 0) s->scroll += (0 - s->scroll) * (1 - powf(0.0005f, dt));
        if (s->scroll > mx) s->scroll += (mx - s->scroll) * (1 - powf(0.0005f, dt));
        if (fabsf(s->scroll) < 0.3f) s->scroll = 0;
        if (s->scroll > mx && s->scroll - mx < 0.3f) s->scroll = mx;
    }
}

static int is_animating(void) {
    Screen *s = top();
    float mx = max_scroll(s);
    return A.anim || s->vel != 0 || s->scroll < 0 || s->scroll > mx + 0.01f || ui.down || A.focused ||
           ui.now < A.fx_until || ambient_active();
}

/* ------------------------------------------------------------------ */
/* 試験用の自動操作（TABISAKI_SHOTS=出力先 のときだけ）                  */
/* ------------------------------------------------------------------ */

#ifdef TABISAKI_SHOTS
static const char *shots_dir;
static int shot_step;
static double shot_next;

static void save_shot(const char *name) {
    SDL_Surface *sf = SDL_RenderReadPixels(A.ren, NULL);
    if (!sf) return;
    char path[600];
    SDL_snprintf(path, sizeof path, "%s/%s.bmp", shots_dir, name);
    SDL_SaveBMP(sf, path);
    SDL_DestroySurface(sf);
    SDL_Log("撮った: %s", path);
}

/* 本物の入力と同じ道を通すため、SDL のイベントとして押して離す */
static void fake_tap(float x, float y) {
    SDL_Event e;
    SDL_zero(e);
    e.type = SDL_EVENT_MOUSE_BUTTON_DOWN;
    e.button.button = SDL_BUTTON_LEFT;
    e.button.windowID = SDL_GetWindowID(A.win);
    e.button.x = x * ui.scale;
    e.button.y = y * ui.scale;
    SDL_PushEvent(&e);
    e.type = SDL_EVENT_MOUSE_BUTTON_UP;
    SDL_PushEvent(&e);
}

static void fake_scroll(float dy) { top()->scroll += dy; }

/* 戻り値: 0 = 続ける、1 = 終わり */
static int shots_tick(void) {
    if (ui.now < shot_next) return 0;
    shot_next = ui.now + 0.6;
    switch (shot_step++) {
    case 0: break;
    case 1: save_shot("01-home"); break;
    case 2: fake_tap(A.field_x + 60, A.field_y + 20); break;                 /* 入力欄 */
    case 3: SDL_snprintf(A.query, sizeof A.query, "紅葉がきれいな温泉に1泊したい"); break;
    case 4: save_shot("02-typing"); break;
    case 5: fake_scroll(360); break;
    case 6: fake_tap(A.chip_x[0] + 12, A.chip_y[0] + 12); shot_next = ui.now + 0.16; break;   /* 「温泉」 */
    case 7: save_shot("03-chip-filling"); break;
    case 8: fake_tap(A.chip_x[1] + 12, A.chip_y[1] + 12); break;             /* 「自然」 */
    case 9: save_shot("04-home-scrolled"); break;
    case 10: fake_scroll(560); break;
    case 11: save_shot("05-home-featured"); break;
    case 12: top()->scroll = 0; break;
    case 13: fake_tap(A.cta_x + A.cta_w * 0.7f, A.cta_y + 20); shot_next = ui.now + 0.14; break;   /* 旅程をつくる */
    case 14: save_shot("06-push"); break;
    case 15: save_shot("07-results"); break;
    case 16: fake_scroll(420); break;
    case 17: save_shot("08-results-scrolled"); break;
    case 18: open_detail(A.result.items[0].region, A.result.days, A.result.origin, A.result.genres); break;
    case 19: save_shot("09-detail"); break;
    case 20: toggle_saved(top()); A.tab = TAB_SAVED; A.tab_t = ui.now; shot_next = ui.now + 0.12; break;
    case 21: save_shot("10-tab-moving"); break;
    case 22: save_shot("11-saved"); break;
    case 23: A.tab = TAB_SETTINGS; break;
    case 24: save_shot("12-settings"); break;
    default: return 1;
    }
    return 0;
}
#endif

/* ------------------------------------------------------------------ */
/* SDL の入口                                                           */
/* ------------------------------------------------------------------ */

SDL_AppResult SDL_AppInit(void **appstate, int argc, char **argv) {
    (void)appstate; (void)argc; (void)argv;
    SDL_SetAppMetadata("旅さき", APP_VERSION, "jp.tabisaki.app.c");
    SDL_SetHint(SDL_HINT_ORIENTATIONS, "Portrait PortraitUpsideDown");
    if (!SDL_Init(SDL_INIT_VIDEO)) {
        SDL_Log("SDL_Init: %s", SDL_GetError());
        return SDL_APP_FAILURE;
    }
    /* 携帯ではウィンドウが画面いっぱいになります。全画面（SDL_WINDOW_FULLSCREEN）に
     * しないのは、時刻や電池の表示（ステータスバー）を残すためです。 */
    SDL_WindowFlags flags = SDL_WINDOW_HIGH_PIXEL_DENSITY | SDL_WINDOW_RESIZABLE;
    int ww = 390, wh = 844;
    const char *sz = SDL_getenv("TABISAKI_SIZE");     /* 例 "390x844"（pt） */
    if (sz) sscanf(sz, "%dx%d", &ww, &wh);
    const char *sc = SDL_getenv("TABISAKI_SCALE");
    if (sc) { ww = (int)(ww * SDL_atof(sc)); wh = (int)(wh * SDL_atof(sc)); }
    if (!SDL_CreateWindowAndRenderer("旅さき", ww, wh, flags, &A.win, &A.ren)) {
        SDL_Log("ウィンドウを作れません: %s", SDL_GetError());
        return SDL_APP_FAILURE;
    }
    SDL_SetRenderVSync(A.ren, 1);

    char *pp = SDL_GetPrefPath("tabisaki", "tabisaki-c");
    if (pp) { SDL_snprintf(A.pref_path, sizeof A.pref_path, "%s", pp); SDL_free(pp); }
    A.days = DAYS_DAYTRIP;
    A.origin = 2;
    A.featured_key = -1;
    load_prefs();

    SDL_Time now;
    SDL_DateTime dt;
    SDL_GetCurrentTime(&now);
    SDL_TimeToDateTime(now, &dt, true);
    A.month = dt.month;
    A.day = dt.day;
    A.hour = dt.hour;
    const char *fake_hour = SDL_getenv("TABISAKI_HOUR");   /* 試験用 "16" */
    if (fake_hour) A.hour = SDL_atoi(fake_hour);
    const char *fake_date = SDL_getenv("TABISAKI_DATE");   /* 試験用 "11-20" */
    if (fake_date) sscanf(fake_date, "%d-%d", &A.month, &A.day);

    ui_init(A.win, A.ren);
    if (!text_init(A.ren, "fonts/NotoSansJP-Regular.ttf", "fonts/NotoSansJP-Bold.ttf")) {
        SDL_ShowSimpleMessageBox(SDL_MESSAGEBOX_ERROR, "旅さき", "書体（fonts/）が見つかりません。", A.win);
        return SDL_APP_FAILURE;
    }
    ui_update_metrics();
    apply_theme();

    for (int t = 0; t < TAB_COUNT; t++) {
        A.tabs[t].depth = 1;
        A.tabs[t].s[0].type = t == TAB_SEARCH ? SCR_HOME : t == TAB_SAVED ? SCR_SAVED : SCR_SETTINGS;
    }
    A.last_frame = (double)SDL_GetTicksNS() / 1e9;
    A.days_thumb = -1;
    A.last_input = A.home_enter = ui.now = A.last_frame;
    A.fx_until = A.home_enter + 1.2;
#ifdef TABISAKI_SHOTS
    shots_dir = SDL_getenv("TABISAKI_SHOTS");
#endif
    return SDL_APP_CONTINUE;
}

static void delete_last_char(void) {
    int n = (int)SDL_strlen(A.query);
    if (n > 0) A.query[n - utf8_prev_len(A.query, n)] = 0;
}

SDL_AppResult SDL_AppEvent(void *appstate, SDL_Event *ev) {
    (void)appstate;
    SDL_ConvertEventToRenderCoordinates(A.ren, ev);
    if (ev->type == SDL_EVENT_MOUSE_BUTTON_DOWN || ev->type == SDL_EVENT_MOUSE_MOTION || ev->type == SDL_EVENT_MOUSE_WHEEL ||
        ev->type == SDL_EVENT_KEY_DOWN || ev->type == SDL_EVENT_TEXT_INPUT || ev->type == SDL_EVENT_TEXT_EDITING ||
        ev->type == SDL_EVENT_WILL_ENTER_FOREGROUND || ev->type == SDL_EVENT_DID_ENTER_FOREGROUND)
        A.last_input = (double)SDL_GetTicksNS() / 1e9;
    switch (ev->type) {
    case SDL_EVENT_QUIT:
        save_prefs();
        return SDL_APP_SUCCESS;
    case SDL_EVENT_WILL_ENTER_BACKGROUND:
    case SDL_EVENT_TERMINATING:
        save_prefs();
        break;
    case SDL_EVENT_WINDOW_PIXEL_SIZE_CHANGED:
    case SDL_EVENT_WINDOW_RESIZED:
    case SDL_EVENT_WINDOW_DISPLAY_SCALE_CHANGED:
    case SDL_EVENT_WINDOW_SAFE_AREA_CHANGED:
        ui_update_metrics();
        break;
    case SDL_EVENT_SYSTEM_THEME_CHANGED:
        apply_theme();
        break;
    case SDL_EVENT_MOUSE_BUTTON_DOWN:
        if (ev->button.button != SDL_BUTTON_LEFT) break;
        ui.down = 1;
        ui.dragging = 0;
        ui.px = ui.mx = ev->button.x / ui.scale;
        ui.py = ui.my = ev->button.y / ui.scale;
        top()->drag_scroll = top()->scroll;
        top()->vel = 0;
        A.vel_y = 0;
        A.last_move_t = ui.now;
        A.last_move_y = ui.my;
        break;
    case SDL_EVENT_MOUSE_MOTION:
        ui.mx = ev->motion.x / ui.scale;
        ui.my = ev->motion.y / ui.scale;
        if (ui.down) {
            if (!ui.dragging && fabsf(ui.my - ui.py) + fabsf(ui.mx - ui.px) > 8) {
                ui.dragging = 1;
                /* 動かし始めの 8pt で跳ねないように */
                top()->drag_scroll = top()->scroll + (ui.my - ui.py);
            }
            double t = (double)SDL_GetTicksNS() / 1e9;
            double dtm = t - A.last_move_t;
            if (dtm > 0.004) {
                float v = (float)((ui.my - A.last_move_y) / dtm);
                A.vel_y = A.vel_y * 0.3f + v * 0.7f;
                A.last_move_t = t;
                A.last_move_y = ui.my;
            }
        }
        break;
    case SDL_EVENT_MOUSE_BUTTON_UP:
        if (ev->button.button != SDL_BUTTON_LEFT) break;
        ui.mx = ev->button.x / ui.scale;
        ui.my = ev->button.y / ui.scale;
        if (!ui.dragging) {
            ui.tap = 1;
            ui.tx = ui.px;
            ui.ty = ui.py;
            /* 入力欄の外を押したら、キーボードを閉じる（入力欄は描くときに開き直す） */
            if (A.focused && ui.py > content_top() &&
                !(top()->type == SCR_HOME && ui.px >= A.field_x && ui.px < A.field_x + A.field_w &&
                  ui.py >= A.field_y && ui.py < A.field_y + A.field_h))
                blur_field();
        } else {
            double since = (double)SDL_GetTicksNS() / 1e9 - A.last_move_t;
            top()->vel = since < 0.08 ? -A.vel_y : 0;
            if (top()->vel > 4000) top()->vel = 4000;
            if (top()->vel < -4000) top()->vel = -4000;
        }
        ui.down = 0;
        ui.dragging = 0;
        break;
    case SDL_EVENT_MOUSE_WHEEL:
        top()->scroll -= ev->wheel.y * 48;
        {
            float mx = max_scroll(top());
            if (top()->scroll < 0) top()->scroll = 0;
            if (top()->scroll > mx) top()->scroll = mx;
        }
        break;
    case SDL_EVENT_TEXT_INPUT:
        if (A.focused && SDL_strlen(A.query) + SDL_strlen(ev->text.text) < sizeof A.query - 1) {
            SDL_strlcat(A.query, ev->text.text, sizeof A.query);
            A.composing[0] = 0;
        }
        break;
    case SDL_EVENT_TEXT_EDITING:
        if (A.focused) SDL_snprintf(A.composing, sizeof A.composing, "%s", ev->edit.text ? ev->edit.text : "");
        break;
    case SDL_EVENT_KEY_DOWN:
        if (ev->key.key == SDLK_AC_BACK || ev->key.key == SDLK_ESCAPE) {
            if (A.focused) blur_field();
            else if (cur_stack()->depth > 1) pop();
            else if (A.tab != TAB_SEARCH) A.tab = TAB_SEARCH;
            else if (ev->key.key == SDLK_AC_BACK) return SDL_APP_SUCCESS;
        } else if (A.focused && !A.composing[0]) {
            if (ev->key.key == SDLK_BACKSPACE) delete_last_char();
            else if (ev->key.key == SDLK_RETURN || ev->key.key == SDLK_KP_ENTER) run_search();
        }
        break;
    default:
        break;
    }
    A.dirty = 1;
    return SDL_APP_CONTINUE;
}

SDL_AppResult SDL_AppIterate(void *appstate) {
    (void)appstate;
    double now = (double)SDL_GetTicksNS() / 1e9;
    float dt = (float)(now - A.last_frame);
    if (dt > 0.05f) dt = 0.05f;
    A.last_frame = now;
    ui.now = now;
    A.frame_dt = dt;
    if (ambient_active()) A.amb_t += dt;

#ifdef TABISAKI_SHOTS
    if (shots_dir && shots_tick()) return SDL_APP_SUCCESS;
#endif
    update_scroll(dt);
    SDL_SetRenderDrawColor(A.ren, ui.th.bg.r, ui.th.bg.g, ui.th.bg.b, 255);
    SDL_RenderClear(A.ren);
    draw_frame();
    SDL_RenderPresent(A.ren);
    A.frames++;
    A.dirty = 0;
    /* 動きが無いときは、次の入力まで眠る（電池のため） */
#ifdef TABISAKI_SHOTS
    if (shots_dir) return SDL_APP_CONTINUE;
#endif
    SDL_SetHint(SDL_HINT_MAIN_CALLBACK_RATE, is_animating() ? "0" : "waitevent");
    return SDL_APP_CONTINUE;
}

void SDL_AppQuit(void *appstate, SDL_AppResult result) {
    (void)appstate; (void)result;
    save_prefs();
    text_quit();
}
