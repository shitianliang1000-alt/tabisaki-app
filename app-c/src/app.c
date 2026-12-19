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
    SDL_IOprintf(io, "theme=%d\ntext=%d\norigin=%d\ndays=%d\ngenres=%u\n", A.theme_mode, A.text_large, A.origin,
                 A.days, (unsigned)A.genres);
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

static void apply_theme(void) {
    int dark = A.theme_mode == 2 || (A.theme_mode == 0 && SDL_GetSystemTheme() == SDL_SYSTEM_THEME_DARK);
    const char *force = SDL_getenv("TABISAKI_DARK");
    if (force) dark = SDL_atoi(force);
    ui_set_theme(dark);
    ui.text_zoom = A.text_large ? 1.15f : 1.0f;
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

/* 切り替えの札（Segmented Control） */
static int segmented(float x, float y, float w, const char *const *labels, int n, int *sel) {
    float h = 34;
    ui_rrect(x, y, w, h, 9, ui.th.fill);
    float sw = (w - 4) / (float)n;
    int changed = 0;
    for (int i = 0; i < n; i++) {
        float sx = x + 2 + sw * (float)i;
        if (i == *sel) {
            ui_rrect(sx - 0.5f, y + 1.5f, sw + 1, h - 3, 8, rgba(0, 0, 0, ui.th.dark ? 0 : 18));
            ui_rrect(sx, y + 2, sw, h - 4, 7.5f, ui.th.dark ? rgba(0x63, 0x63, 0x66, 255) : ui.th.card);
        } else if (i > 0 && i - 1 != *sel) {
            ui_vhairline(sx, y + 9, h - 18, ui.th.sep);
        }
        Color c = ui.th.label;
        text_draw_center(i == *sel ? FONT_BOLD : FONT_REGULAR, fs(14), sx + sw / 2,
                         y + (h - text_line_height(fs(14))) / 2, c, labels[i]);
        if (ui_hit(sx, y - 4, sw, h + 8) && *sel != i) { *sel = i; changed = 1; }
    }
    return changed;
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
/* 画面: さがす（ホーム）                                               */
/* ------------------------------------------------------------------ */

static float search_field(float y) {
    float x = left(), w = inner_w(), h = 52;
    int p = ui_pressed(x, y, w, h);
    ui_rrect(x, y, w, h, 14, A.focused ? ui.th.card : (p ? ui.th.card_press : ui.th.card));
    if (A.focused) {
        /* 選んでいる入力欄は青いふち */
        ui_rrect(x - 2, y - 2, w + 4, h + 4, 16, color_alpha(ui.th.blue_text, 0.9f));
        ui_rrect(x, y, w, h, 14, ui.th.card);
    }
    ui_icon(ICON_SEARCH, x + 14, y + h / 2 - 10, 20, ui.th.label3);
    float tx = x + 44, ty = y + (h - text_line_height(fs(17))) / 2;
    float maxw = w - 44 - 40;
    if (!A.query[0] && !A.composing[0]) {
        text_draw(FONT_REGULAR, fs(17), tx, ty, ui.th.label3, "例：紅葉がきれいな温泉へ1泊", -1);
    } else {
        /* はみ出すときは後ろを見せる */
        char shown[700];
        SDL_snprintf(shown, sizeof shown, "%s%s", A.query, A.composing);
        const char *s = shown;
        while (text_width(FONT_REGULAR, fs(17), s, -1) > maxw && *s) {
            int len;
            utf8_next(s, &len);
            s += len;
        }
        float ex = text_draw(FONT_REGULAR, fs(17), tx, ty, ui.th.label, s, -1);
        if (A.composing[0]) {
            float cw = text_width(FONT_REGULAR, fs(17), A.composing, -1);
            ui_rect(ex - cw, ty + text_line_height(fs(17)) - 3, cw, 1.5f, ui.th.label);
        }
        if (A.focused && fmod(ui.now, 1.0) < 0.55) ui_rect(ex + 1, ty + 3, 2, text_line_height(fs(17)) - 6, ui.th.blue_text);
        if (A.query[0]) {
            ui_circle(x + w - 24, y + h / 2, 10, ui.th.label3);
            ui_icon(ICON_CLOSE, x + w - 31, y + h / 2 - 7, 14, ui.th.card);
            if (ui_hit(x + w - 44, y, 44, h)) { A.query[0] = 0; A.composing[0] = 0; }
        }
    }
    if (A.focused && !A.query[0] && fmod(ui.now, 1.0) < 0.55)
        ui_rect(tx, ty + 3, 2, text_line_height(fs(17)) - 6, ui.th.blue_text);
    if (ui_hit(x, y, w - (A.query[0] ? 44 : 0), h) && !A.focused) {
        A.focused = 1;
        SDL_StartTextInput(A.win);
    }
    A.field_x = x; A.field_y = y; A.field_w = w; A.field_h = h;
    if (A.focused) {
        /* 変換の候補を入力欄の下に出してもらう（ウィンドウの座標で渡す） */
        int pw = 0, ww = 0, wh = 0, ph = 0;
        SDL_GetWindowSizeInPixels(A.win, &pw, &ph);
        SDL_GetWindowSize(A.win, &ww, &wh);
        float k = pw > 0 ? ui.scale * (float)ww / (float)pw : 1.0f;
        SDL_Rect area = {(int)(x * k), (int)(y * k), (int)(w * k), (int)(h * k)};
        SDL_SetTextInputArea(A.win, &area, 0);
    }
    return y + h;
}

static float genre_chips(float y) {
    float x = left(), cx = x, maxw = inner_w(), h = fs(15) * 1.45f + 14;
    for (int i = 0; i < GENRE_COUNT; i++) {
        int on = (A.genres & GENRES[i].bit) != 0;
        float w = text_width(FONT_BOLD, fs(15), GENRES[i].label, -1) + 30;
        if (on) w += 16;
        if (cx + w > x + maxw && cx > x) { cx = x; y += h + 8; }
        int p = ui_pressed(cx, y, w, h);
        Color bg = on ? ui.th.blue : (p ? ui.th.card_press : ui.th.card);
        ui_rrect(cx, y, w, h, h / 2, bg);
        float tx = cx + 15;
        if (on) { ui_icon(ICON_CHECK, tx - 2, y + h / 2 - 8, 16, ui.th.on_blue); tx += 16; }
        text_draw(on ? FONT_BOLD : FONT_REGULAR, fs(15), tx, y + 7, on ? ui.th.on_blue : ui.th.label,
                  GENRES[i].label, -1);
        if (ui_hit(cx, y, w, h)) { A.genres ^= GENRES[i].bit; save_prefs(); }
        cx += w + 8;
    }
    return y + h;
}

/* エリアのカード（おすすめの一覧とホームで使う） */
static float region_card(float y, const Suggestion *sg, int rank, int compact) {
    const Region *rg = &REGIONS[sg->region];
    float x = left(), w = inner_w(), pad = 16;
    float tw = w - pad * 2 - 20;
    /* まず高さを測る */
    char line2[160], tbuf[32];
    engine_format_minutes(sg->minutes, tbuf, sizeof tbuf);
    const Origin *o = &ORIGINS[A.result.count && !compact ? A.result.origin : A.origin];
    double km = engine_km(o->lat, o->lng, rg->lat, rg->lng);
    SDL_snprintf(line2, sizeof line2, "%s ・ %sから%s %s", rg->pref, o->name, engine_travel_mode(km), tbuf);
    char names[256];
    spot_names(rg, names, sizeof names, 4);
    const char *blurb = rg->tagline[0] ? rg->tagline : SPOTS[rg->first].desc;
    float lh = fs(15) * 1.5f;
    float h = pad + fs(20) * 1.45f + 2 + fs(14) * 1.45f + 8;
    h += text_draw_wrapped(FONT_REGULAR, fs(15), 0, 0, tw, lh, ui.th.label, blurb, 2, 0);
    if (!compact) {
        h += 6 + text_draw_wrapped(FONT_REGULAR, fs(13), 0, 0, tw, fs(13) * 1.5f, ui.th.label2, names, 1, 0);
        if (sg->reason_count) h += 12 + fs(12) * 1.45f + 8;
    }
    h += pad;

    int p = ui_pressed(x, y, w, h);
    ui_rrect(x, y, w, h, 16, pressed_card(p));
    float cy = y + pad, cx = x + pad;
    if (rank > 0) {
        char num[8];
        SDL_snprintf(num, sizeof num, "%d", rank);
        float r = 13;
        ui_circle(cx + r, cy + fs(20) * 0.72f, r, ui.th.blue_soft);
        text_draw_center(FONT_BOLD, fs(13), cx + r, cy + fs(20) * 0.72f - text_line_height(fs(13)) / 2, ui.th.blue_text, num);
        cx += 2 * r + 10;
    }
    text_draw(FONT_BOLD, fs(20), cx, cy, ui.th.label, rg->name, -1);
    cy += fs(20) * 1.45f + 2;
    text_draw(FONT_REGULAR, fs(14), x + pad, cy, ui.th.label2, line2, -1);
    cy += fs(14) * 1.45f + 8;
    cy += text_draw_wrapped(FONT_REGULAR, fs(15), x + pad, cy, tw, lh, ui.th.label, blurb, 2, 1);
    if (!compact) {
        cy += 6;
        cy += text_draw_wrapped(FONT_REGULAR, fs(13), x + pad, cy, tw, fs(13) * 1.5f, ui.th.label2, names, 1, 1);
        if (sg->reason_count) {
            cy += 12;
            const char *labels[REASON_MAX];
            for (int i = 0; i < sg->reason_count; i++) labels[i] = sg->reasons[i];
            /* 1行に入る分だけ */
            float tx = x + pad;
            for (int i = 0; i < sg->reason_count; i++) {
                float tw2 = text_width(FONT_BOLD, fs(12), labels[i], -1) + 18;
                if (tx + tw2 > x + w - pad) break;
                tx += tag(tx, cy, labels[i], ui.th.blue_soft, ui.th.blue_text) + 6;
            }
        }
    }
    ui_icon(ICON_CHEVRON_R, x + w - pad - 12, y + h / 2 - 8, 16, ui.th.label3);
    if (ui_hit(x, y, w, h)) open_detail(sg->region, compact ? A.days : A.result.days,
                                        compact ? A.origin : A.result.origin, compact ? A.genres : A.result.genres);
    return y + h;
}

static float scr_home(Screen *s, float y) {
    (void)s;
    y += 6;
    /* 屋号 */
    text_draw(FONT_BOLD, 34, left(), y, ui.th.label, "旅さき", -1);
    y += 50;
    text_draw(FONT_BOLD, fs(22), left(), y, ui.th.label, "どんな旅にしますか？", -1);
    y += fs(22) * 1.45f + 2;
    y += text_draw_wrapped(FONT_REGULAR, fs(15), left(), y, inner_w(), fs(15) * 1.5f, ui.th.label2,
                           "したいことを書くか、下から選んでください。行き先と1日の回りかたを考えます。", 0, 1);
    y += 16;
    y = search_field(y);

    y = section(y + 6, "気分");
    y = genre_chips(y);

    y = section(y + 4, "日程");
    static const char *const day_labels[] = {"日帰り", "1泊2日", "2泊以上"};
    int sel = A.days - 1;
    if (segmented(left(), y, inner_w(), day_labels, 3, &sel)) { A.days = sel + 1; save_prefs(); }
    y += 34;

    y = section(y + 4, "出発地");
    if (list_row(left(), y, inner_w(), 50, "出発する街", ORIGINS[A.origin].name, 1, 0, 1, 1)) {
        blur_field();
        push(SCR_ORIGIN);
    }
    y += 50 + 24;

    if (primary_button(left(), y, inner_w(), "行き先を提案してもらう", ICON_SPARKLE)) run_search();
    y += 52;

    refresh_featured();
    char head[96];
    char dl[16];
    days_label(A.days, dl, sizeof dl);
    SDL_snprintf(head, sizeof head, "%d月のおすすめ（%sから%s）", A.month, ORIGINS[A.origin].name, dl);
    y = section(y + 18, head);
    for (int i = 0; i < A.featured.count && i < 3; i++) {
        y = region_card(y, &A.featured.items[i], 0, 1);
        y += 12;
    }
    return y + 8;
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
        float h = 16 + fs(15) * 1.45f + 8 + 34 + 16 + fs(15) * 1.45f + 8 + 34 + 16;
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
    } else {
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

static void draw_tabbar(void) {
    float y = tabbar_top();
    ui.hit_min_y = y;
    ui.hit_max_y = ui.h;
    ui_rect(0, y, ui.w, ui.h - y, ui.th.bar);
    ui_hairline(0, y, ui.w, ui.th.sep);
    static const char *const names[TAB_COUNT] = {"さがす", "保存した旅", "設定"};
    static const int icons[TAB_COUNT] = {ICON_SEARCH, ICON_BOOKMARK, ICON_SETTINGS};
    float tw = (ui.w - ui.safe_left - ui.safe_right) / TAB_COUNT;
    for (int i = 0; i < TAB_COUNT; i++) {
        float x = ui.safe_left + tw * (float)i;
        int on = i == A.tab;
        Color c = on ? ui.th.blue_text : ui.th.label2;
        int icon = icons[i];
        if (icon == ICON_BOOKMARK && on) icon = ICON_BOOKMARK_FILL;
        ui_icon(icon, x + tw / 2 - 13, y + 5, 26, c);
        text_draw_center(on ? FONT_BOLD : FONT_REGULAR, 10.5f, x + tw / 2, y + 31, c, names[i]);
        if (ui_hit(x, y, tw, TAB_H)) {
            blur_field();
            if (A.tab == i) {
                /* 同じタブをもう一度: 一番上に戻る */
                Stack *st = cur_stack();
                if (st->depth > 1) { A.anim_from = st->s[st->depth - 1]; st->depth = 1; A.anim = -1; A.anim_start = ui.now; }
                else st->s[0].vel = 0, st->s[0].scroll = 0;
            } else {
                A.tab = i;
                A.anim = 0;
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
    return A.anim || s->vel != 0 || s->scroll < 0 || s->scroll > mx + 0.01f || ui.down || A.focused;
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
    case 2: fake_tap(ui.w / 2, content_top() + 190); break;          /* 入力欄 */
    case 3: SDL_snprintf(A.query, sizeof A.query, "紅葉がきれいな温泉に1泊したい"); break;
    case 4: save_shot("02-typing"); break;
    case 5: fake_tap(left() + 30, content_top() + 268); break;            /* 気分「温泉」の札 */
    case 6: fake_tap(left() + 100, content_top() + 268); break;  /* 「自然」 */
    case 7: fake_scroll(380); break;
    case 8: save_shot("03-home-scrolled"); break;
    case 9: run_search(); break;
    case 10: save_shot("04-results"); break;
    case 11: fake_scroll(420); break;
    case 12: save_shot("05-results-scrolled"); break;
    case 13: open_detail(A.result.items[0].region, A.result.days, A.result.origin, A.result.genres); break;
    case 14: save_shot("06-detail"); break;
    case 15: fake_scroll(520); break;
    case 16: save_shot("07-detail-plan"); break;
    case 17: fake_scroll(700); break;
    case 18: save_shot("08-detail-plan2"); break;
    case 19: toggle_saved(top()); A.tab = TAB_SAVED; break;
    case 20: save_shot("09-saved"); break;
    case 21: A.tab = TAB_SETTINGS; break;
    case 22: save_shot("10-settings"); break;
    case 23: push(SCR_ABOUT_AI); break;
    case 24: save_shot("11-about"); break;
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
