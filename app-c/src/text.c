/* 文字の描画。説明は text.h。 */
#include "text.h"

#include <math.h>
#include <string.h>

#define STB_TRUETYPE_IMPLEMENTATION
#define STBTT_STATIC
#include "stb_truetype.h"

#define ATLAS_SIZE 1024
#define ATLAS_PAGES 6
#define GLYPH_SLOTS 8192            /* 2 のべき */

typedef struct {
    Uint32 key_cp;                  /* 0 = 空き */
    Uint32 key_meta;                /* font << 16 | size_px */
    Sint16 page, x, y, w, h;        /* 置き場 */
    Sint16 ox, oy;                  /* 基準線からのずれ（px） */
    float advance;                  /* 送り（px） */
} Glyph;

static struct {
    SDL_Renderer *r;
    void *font_data[FONT_COUNT];
    stbtt_fontinfo info[FONT_COUNT];
    float ascent_em[FONT_COUNT], descent_em[FONT_COUNT];   /* em に対する割合 */
    SDL_Texture *pages[ATLAS_PAGES];
    int page_count;
    int pen_x, pen_y, row_h;        /* いまのページの詰め込み位置 */
    Glyph slots[GLYPH_SLOTS];
    int used;
    float scale;                    /* px / pt */
    Uint8 *tmp;                     /* 1文字ぶんの作業場所 */
    Uint32 *rgba;
} T;

int utf8_next(const char *s, int *len) {
    const unsigned char *u = (const unsigned char *)s;
    if (u[0] < 0x80) { *len = 1; return u[0]; }
    if ((u[0] & 0xE0) == 0xC0 && u[1]) { *len = 2; return ((u[0] & 0x1F) << 6) | (u[1] & 0x3F); }
    if ((u[0] & 0xF0) == 0xE0 && u[1] && u[2]) {
        *len = 3; return ((u[0] & 0x0F) << 12) | ((u[1] & 0x3F) << 6) | (u[2] & 0x3F);
    }
    if ((u[0] & 0xF8) == 0xF0 && u[1] && u[2] && u[3]) {
        *len = 4; return ((u[0] & 0x07) << 18) | ((u[1] & 0x3F) << 12) | ((u[2] & 0x3F) << 6) | (u[3] & 0x3F);
    }
    *len = 1;
    return 0xFFFD;
}

int utf8_prev_len(const char *s, int pos) {
    int i = pos - 1;
    while (i > 0 && ((unsigned char)s[i] & 0xC0) == 0x80) i--;
    return pos - i;
}

static void reset_atlas(void) {
    memset(T.slots, 0, sizeof T.slots);
    T.used = 0;
    T.page_count = 0;
    T.pen_x = T.pen_y = T.row_h = 0;
}

static SDL_Texture *new_page(void) {
    SDL_Texture *t = SDL_CreateTexture(T.r, SDL_PIXELFORMAT_ABGR8888, SDL_TEXTUREACCESS_STATIC, ATLAS_SIZE, ATLAS_SIZE);
    if (!t) return NULL;
    SDL_SetTextureBlendMode(t, SDL_BLENDMODE_BLEND);
    SDL_SetTextureScaleMode(t, SDL_SCALEMODE_LINEAR);
    /* 透明で埋めておく */
    static Uint32 zero[ATLAS_SIZE * 16];
    for (int y = 0; y < ATLAS_SIZE; y += 16) {
        SDL_Rect rc = {0, y, ATLAS_SIZE, 16};
        SDL_UpdateTexture(t, &rc, zero, ATLAS_SIZE * 4);
    }
    return t;
}

static void *load_file(const char *path, size_t *size) {
    void *data = SDL_LoadFile(path, size);
    if (data) return data;
    /* 机の上で試すとき: 実行ファイルの場所から */
    const char *base = SDL_GetBasePath();
    if (base) {
        char full[1024];
        SDL_snprintf(full, sizeof full, "%s%s", base, path);
        data = SDL_LoadFile(full, size);
    }
    return data;
}

int text_init(SDL_Renderer *r, const char *regular_path, const char *bold_path) {
    memset(&T, 0, sizeof T);
    T.r = r;
    T.scale = 1;
    const char *paths[FONT_COUNT] = {regular_path, bold_path};
    for (int i = 0; i < FONT_COUNT; i++) {
        size_t size = 0;
        T.font_data[i] = load_file(paths[i], &size);
        if (!T.font_data[i]) {
            SDL_Log("書体を読めません: %s (%s)", paths[i], SDL_GetError());
            return 0;
        }
        if (!stbtt_InitFont(&T.info[i], T.font_data[i], stbtt_GetFontOffsetForIndex(T.font_data[i], 0))) {
            SDL_Log("書体の形式が読めません: %s", paths[i]);
            return 0;
        }
        int asc, desc, gap;
        stbtt_GetFontVMetrics(&T.info[i], &asc, &desc, &gap);
        float em = stbtt_ScaleForMappingEmToPixels(&T.info[i], 1.0f);
        T.ascent_em[i] = (float)asc * em;
        T.descent_em[i] = (float)-desc * em;
    }
    T.tmp = SDL_malloc(256 * 256);
    T.rgba = SDL_malloc(256 * 256 * 4);
    reset_atlas();
    return T.tmp && T.rgba;
}

void text_quit(void) {
    for (int i = 0; i < ATLAS_PAGES; i++) if (T.pages[i]) SDL_DestroyTexture(T.pages[i]);
    for (int i = 0; i < FONT_COUNT; i++) SDL_free(T.font_data[i]);
    SDL_free(T.tmp);
    SDL_free(T.rgba);
    memset(&T, 0, sizeof T);
}

void text_set_scale(float s) {
    if (fabsf(s - T.scale) < 0.001f) return;
    T.scale = s;
    reset_atlas();
}

static Glyph *glyph(int font, int size_px, int cp) {
    Uint32 meta = ((Uint32)font << 16) | (Uint32)size_px;
    Uint32 h = ((Uint32)cp * 2654435761u) ^ (meta * 40503u);
    for (int probe = 0; probe < GLYPH_SLOTS; probe++) {
        Glyph *g = &T.slots[(h + (Uint32)probe) & (GLYPH_SLOTS - 1)];
        if (g->key_cp == (Uint32)cp && g->key_meta == meta) return g;
        if (g->key_cp != 0) continue;

        /* 新しく作る */
        if (T.used > GLYPH_SLOTS * 3 / 4) { reset_atlas(); return glyph(font, size_px, cp); }
        stbtt_fontinfo *fi = &T.info[font];
        float sc = stbtt_ScaleForMappingEmToPixels(fi, (float)size_px);
        int adv, lsb;
        stbtt_GetCodepointHMetrics(fi, cp, &adv, &lsb);
        int x0, y0, x1, y1;
        stbtt_GetCodepointBitmapBox(fi, cp, sc, sc, &x0, &y0, &x1, &y1);
        int w = x1 - x0, hh = y1 - y0;
        if (w > 254) w = 254;
        if (hh > 254) hh = 254;
        g->key_cp = (Uint32)cp;
        g->key_meta = meta;
        g->advance = (float)adv * sc;
        g->ox = (Sint16)x0;
        g->oy = (Sint16)y0;
        g->w = (Sint16)w;
        g->h = (Sint16)hh;
        g->page = -1;
        T.used++;
        if (w <= 0 || hh <= 0) return g;

        /* 置き場を探す（1px のすき間をあける） */
        if (T.page_count == 0 || T.pen_x + w + 1 > ATLAS_SIZE) {
            T.pen_x = 0;
            T.pen_y += T.row_h + 1;
            T.row_h = 0;
        }
        if (T.page_count == 0 || T.pen_y + hh + 1 > ATLAS_SIZE) {
            if (T.page_count >= ATLAS_PAGES) { reset_atlas(); return glyph(font, size_px, cp); }
            if (!T.pages[T.page_count]) T.pages[T.page_count] = new_page();
            else {
                static Uint32 zero[ATLAS_SIZE * 16];
                for (int y = 0; y < ATLAS_SIZE; y += 16) {
                    SDL_Rect rc = {0, y, ATLAS_SIZE, 16};
                    SDL_UpdateTexture(T.pages[T.page_count], &rc, zero, ATLAS_SIZE * 4);
                }
            }
            T.page_count++;
            T.pen_x = 0;
            T.pen_y = 0;
            T.row_h = 0;
        }
        memset(T.tmp, 0, (size_t)(w * hh));
        stbtt_MakeCodepointBitmap(fi, T.tmp, w, hh, w, sc, sc, cp);
        for (int i = 0; i < w * hh; i++) T.rgba[i] = 0x00FFFFFFu | ((Uint32)T.tmp[i] << 24);
        SDL_Rect rc = {T.pen_x, T.pen_y, w, hh};
        SDL_UpdateTexture(T.pages[T.page_count - 1], &rc, T.rgba, w * 4);
        g->page = (Sint16)(T.page_count - 1);
        g->x = (Sint16)T.pen_x;
        g->y = (Sint16)T.pen_y;
        T.pen_x += w + 1;
        if (hh > T.row_h) T.row_h = hh;
        return g;
    }
    return NULL;
}

static int size_px(float size) {
    int px = (int)(size * T.scale + 0.5f);
    return px < 4 ? 4 : px > 250 ? 250 : px;
}

float text_line_height(float size) { return size * 1.45f; }

float text_width(int font, float size, const char *s, int n) {
    if (!s) return 0;
    int px = size_px(size);
    float w = 0;
    int i = 0;
    while (s[i] && (n < 0 || i < n)) {
        int len, cp = utf8_next(s + i, &len);
        Glyph *g = glyph(font, px, cp);
        if (g) w += g->advance;
        i += len;
    }
    return w / T.scale;
}

float text_draw(int font, float size, float x, float y, Color c, const char *s, int n) {
    if (!s) return x;
    int px = size_px(size);
    /* 行の上端から基準線まで: 行の高さの余白を上下に半分ずつ */
    float lh = text_line_height(size) * T.scale;
    float asc = T.ascent_em[font] * (float)px, desc = T.descent_em[font] * (float)px;
    float base = SDL_roundf(y * T.scale + (lh - (asc + desc)) / 2 + asc);
    float pen = x * T.scale;
    int i = 0;
    while (s[i] && (n < 0 || i < n)) {
        int len, cp = utf8_next(s + i, &len);
        i += len;
        Glyph *g = glyph(font, px, cp);
        if (!g) continue;
        if (g->page >= 0 && g->w > 0) {
            SDL_Texture *tex = T.pages[g->page];
            SDL_SetTextureColorMod(tex, c.r, c.g, c.b);
            SDL_SetTextureAlphaMod(tex, c.a);
            SDL_FRect src = {(float)g->x, (float)g->y, (float)g->w, (float)g->h};
            SDL_FRect dst = {SDL_roundf(pen) + (float)g->ox, base + (float)g->oy, (float)g->w, (float)g->h};
            SDL_RenderTexture(T.r, tex, &src, &dst);
        }
        pen += g->advance;
    }
    return pen / T.scale;
}

void text_draw_center(int font, float size, float cx, float y, Color c, const char *s) {
    text_draw(font, size, cx - text_width(font, size, s, -1) / 2, y, c, s, -1);
}

void text_draw_right(int font, float size, float rx, float y, Color c, const char *s) {
    text_draw(font, size, rx - text_width(font, size, s, -1), y, c, s, -1);
}

/* 行頭に来てはいけない文字（句読点・閉じかっこ・小さい仮名・長音） */
static int no_line_start(int cp) {
    static const int list[] = {0x3001, 0x3002, 0xFF0C, 0xFF0E, 0x30FB, 0xFF1A, 0xFF1B, 0xFF1F, 0xFF01,
                               0x300D, 0x300F, 0xFF09, 0x3011, 0x3015, 0x30FC, 0x3041, 0x3043, 0x3045,
                               0x3047, 0x3049, 0x3063, 0x3083, 0x3085, 0x3087, 0x30A1, 0x30A3, 0x30A5,
                               0x30A7, 0x30A9, 0x30C3, 0x30E3, 0x30E5, 0x30E7, 0x309D, 0x309E, 0x3005,
                               ',', '.', ')', '!', '?', ':', ';'};
    for (size_t i = 0; i < sizeof list / sizeof list[0]; i++) if (list[i] == cp) return 1;
    return 0;
}

static int is_word_char(int cp) {
    return (cp >= '0' && cp <= '9') || (cp >= 'A' && cp <= 'Z') || (cp >= 'a' && cp <= 'z') || cp == '-' || cp == '\'';
}

float text_draw_wrapped(int font, float size, float x, float y, float max_w, float line_h,
                        Color c, const char *s, int max_lines, int draw) {
    if (!s || !*s) return 0;
    int lines = 0;
    int i = 0, n = (int)strlen(s);
    float total = 0;
    while (i < n) {
        /* この行に入る分を探す */
        float w = 0;
        int j = i, last_break = -1;
        while (j < n) {
            if (s[j] == '\n') break;
            int len, cp = utf8_next(s + j, &len);
            float cw = text_width(font, size, s + j, len);
            if (w + cw > max_w && j > i) break;
            w += cw;
            j += len;
            /* 英数字の途中では切らない */
            int nlen, ncp = j < n ? utf8_next(s + j, &nlen) : 0;
            if (!(is_word_char(cp) && is_word_char(ncp)) && !no_line_start(ncp)) last_break = j;
        }
        int end = j;
        if (j < n && s[j] != '\n' && last_break > i) end = last_break;
        lines++;
        int last = max_lines > 0 && lines == max_lines && end < n;
        if (draw) {
            if (last) {
                /* 「…」が入るまで縮める */
                const char *ell = "…";
                float ew = text_width(font, size, ell, -1);
                int k = end;
                while (k > i && text_width(font, size, s + i, k - i) + ew > max_w) k -= utf8_prev_len(s, k);
                float ex = text_draw(font, size, x, y + total, c, s + i, k - i);
                text_draw(font, size, ex, y + total, c, ell, -1);
            } else {
                text_draw(font, size, x, y + total, c, s + i, end - i);
            }
        }
        total += line_h;
        if (last) break;
        i = end;
        if (i < n && s[i] == '\n') i++;
        while (i < n && s[i] == ' ') i++;
    }
    return total;
}
