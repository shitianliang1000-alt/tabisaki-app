/* 画面の部品（配色・角の丸い四角・アイコン・押したかの判定）。
 *
 * 毎フレーム、画面を頭から描き直す作り（immediate mode）です。部品の関数は
 * 描くと同時に「いまのフレームでその場所が押されたか」を返します。
 * 位置と大きさは pt（iPhone の「点」と同じ）。 */
#ifndef TABISAKI_UI_H
#define TABISAKI_UI_H

#include <SDL3/SDL.h>
#include "text.h"

/* 配色。値は Apple のシステムカラー（css/hig-tokens.css と同じ考えかた） */
typedef struct {
    Color bg;          /* 画面の地（薄いグレー） */
    Color card;        /* 地の上の白いカード */
    Color card_press;  /* 押している間のカード */
    Color fill;        /* 入力欄・札の塗り */
    Color label;       /* 本文 */
    Color label2;      /* 補助の文字 */
    Color label3;      /* 矢印・目印 */
    Color sep;         /* 区切り線 */
    Color blue;        /* 主な色（ボタン） */
    Color blue_text;   /* 青い文字 */
    Color blue_soft;   /* 青のうすい塗り */
    Color on_blue;     /* 青の上の文字 */
    Color green, orange, purple, red;
    Color bar;         /* 上下のバー（半透明） */
    int dark;
} Theme;

typedef struct {
    SDL_Renderer *r;
    SDL_Window *win;
    float scale;               /* px / pt */
    float w, h;                /* 画面の大きさ（pt） */
    float safe_top, safe_bottom, safe_left, safe_right;
    float text_zoom;           /* 文字の大きさ（1.0 か 1.15） */
    Theme th;
    double now;                /* 秒 */

    /* 指（マウス） */
    int down;                  /* 押している */
    float mx, my;              /* いまの位置 */
    float px, py;              /* 押し始めた位置 */
    int dragging;              /* 動かした（押した扱いにしない） */
    int tap;                   /* このフレームで離した = 押した */
    float tx, ty;
    float hit_min_y, hit_max_y;/* 押したかを調べる範囲（バーの下を除く） */
    int blocked;               /* 画面の切り替え中など */
} UI;

extern UI ui;

void ui_init(SDL_Window *w, SDL_Renderer *r);
void ui_set_theme(int dark);
/* 画面の大きさ・余白を読み直す */
void ui_update_metrics(void);

static inline Color rgba(Uint8 r, Uint8 g, Uint8 b, Uint8 a) { Color c = {r, g, b, a}; return c; }
Color color_alpha(Color c, float a);
Color color_mix(Color a, Color b, float t);

/* 文字の大きさ（文字の大きさの設定を掛ける） */
float fs(float size);

/* 描く */
void ui_rect(float x, float y, float w, float h, Color c);
void ui_rrect(float x, float y, float w, float h, float r, Color c);
void ui_circle(float cx, float cy, float r, Color c);
void ui_line(float x1, float y1, float x2, float y2, float thick, Color c);
void ui_hairline(float x, float y, float w, Color c);
void ui_vhairline(float x, float y, float h, Color c);
void ui_shadow(float x, float y, float w, float h, float r, float strength);

/* 表現のための部品（ホームの景色・押したときの波紋など） */
/* 上下のなめらかな色の変化 */
void ui_vgradient(float x, float y, float w, float h, Color top, Color bottom);
/* 左右のなめらかな色の変化（角丸なし） */
void ui_hgradient(float x, float y, float w, float h, Color left, Color right);
/* 稜線: xs[i] = x0 + w * i / (n-1) の高さ ys[i] から bottom までを塗る */
void ui_ridge(const float *ys, int n, float x0, float w, float bottom, Color c);
/* 凸な多角形（pts は x, y の並び。最大 32 点） */
void ui_poly(const float *pts, int n, Color c);
/* ぼかした影（四角の外へなめらかに消える。blur はぼかしの幅） */
void ui_soft_shadow(float x, float y, float w, float h, float blur, Color c);
/* やわらかい光（中心が濃く外へ消える円） */
void ui_glow(float cx, float cy, float r, Color c);
/* 角丸の外側を、下の色 under で塗りつぶす（切り抜いた絵の角を丸める） */
void ui_round_mask(float x, float y, float w, float h, float r, Color under);
/* 四角に切り抜いて描く（入れ子不可）。ui_clip_end で戻す */
void ui_clip(float x, float y, float w, float h);
void ui_clip_end(void);

/* アイコン（size は一辺 pt） */
enum { ICON_SEARCH, ICON_BOOKMARK, ICON_BOOKMARK_FILL, ICON_SETTINGS, ICON_CHEVRON_R, ICON_CHEVRON_L,
       ICON_CLOSE, ICON_PIN, ICON_TRAIN, ICON_WALK, ICON_CHECK, ICON_SPARKLE, ICON_CLOCK, ICON_SNOW,
       ICON_ARROW_R, ICON_SWAP };
void ui_icon(int icon, float x, float y, float size, Color c);

/* 押したか */
int ui_hit(float x, float y, float w, float h);
int ui_pressed(float x, float y, float w, float h);

#endif
