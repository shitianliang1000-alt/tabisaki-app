/* 文字の描画（stb_truetype ＋ 文字の置き場の画像）。
 * 大きさ・位置はすべて pt（画面の点）で受け取り、ui_scale を掛けて画素にします。 */
#ifndef TABISAKI_TEXT_H
#define TABISAKI_TEXT_H

#include <SDL3/SDL.h>

enum { FONT_REGULAR = 0, FONT_BOLD = 1, FONT_COUNT };

typedef struct { Uint8 r, g, b, a; } Color;

/* 書体を読み込む（assets/ の .ttf）。失敗すると 0。 */
int text_init(SDL_Renderer *r, const char *regular_path, const char *bold_path);
void text_quit(void);
/* 画面の細かさが変わったとき（回転・画面の移動）に、置き場を作り直す */
void text_set_scale(float px_per_pt);

/* 1行の幅（pt）。n < 0 なら終わりまで。 */
float text_width(int font, float size, const char *s, int n);
/* 行の高さの目安（pt） */
float text_line_height(float size);
/* y は行の上端。戻り値は書き終えた x。 */
float text_draw(int font, float size, float x, float y, Color c, const char *s, int n);
/* 中央・右寄せ */
void text_draw_center(int font, float size, float cx, float y, Color c, const char *s);
void text_draw_right(int font, float size, float rx, float y, Color c, const char *s);

/* 折り返して書く。max_lines を超えたら最後の行を「…」で切る（0 なら無制限）。
 * draw = 0 なら測るだけ。戻り値は高さ（pt）。 */
float text_draw_wrapped(int font, float size, float x, float y, float max_w, float line_h,
                        Color c, const char *s, int max_lines, int draw);

/* UTF-8 */
int utf8_next(const char *s, int *len);        /* 1文字を読んで codepoint、len に長さ */
int utf8_prev_len(const char *s, int pos);     /* pos の直前の1文字の長さ */

#endif
