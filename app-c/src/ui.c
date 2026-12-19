/* 画面の部品。説明は ui.h。 */
#include "ui.h"

#include <math.h>
#include <string.h>

UI ui;

static SDL_Texture *circle_tex;   /* ふちをなめらかにした白い円（角・丸に使う） */
#define CIRCLE_PX 256

static SDL_FColor fcol(Color c) {
    SDL_FColor f = {c.r / 255.0f, c.g / 255.0f, c.b / 255.0f, c.a / 255.0f};
    return f;
}

static void make_circle(void) {
    static Uint32 px[CIRCLE_PX * CIRCLE_PX];
    const float r = CIRCLE_PX / 2.0f;
    for (int y = 0; y < CIRCLE_PX; y++)
        for (int x = 0; x < CIRCLE_PX; x++) {
            /* 4x4 の小さな点で覆う割合を数える */
            int in = 0;
            for (int sy = 0; sy < 4; sy++)
                for (int sx = 0; sx < 4; sx++) {
                    float fx = (float)x + (sx + 0.5f) / 4.0f - r, fy = (float)y + (sy + 0.5f) / 4.0f - r;
                    if (fx * fx + fy * fy <= r * r) in++;
                }
            Uint32 a = (Uint32)(in * 255 / 16);
            px[y * CIRCLE_PX + x] = 0x00FFFFFFu | (a << 24);
        }
    circle_tex = SDL_CreateTexture(ui.r, SDL_PIXELFORMAT_ABGR8888, SDL_TEXTUREACCESS_STATIC, CIRCLE_PX, CIRCLE_PX);
    SDL_UpdateTexture(circle_tex, NULL, px, CIRCLE_PX * 4);
    SDL_SetTextureBlendMode(circle_tex, SDL_BLENDMODE_BLEND);
    SDL_SetTextureScaleMode(circle_tex, SDL_SCALEMODE_LINEAR);
}

void ui_init(SDL_Window *w, SDL_Renderer *r) {
    memset(&ui, 0, sizeof ui);
    ui.win = w;
    ui.r = r;
    ui.text_zoom = 1.0f;
    ui.hit_max_y = 1e9f;
    make_circle();
    ui_update_metrics();
    ui_set_theme(0);
}

void ui_update_metrics(void) {
    int pw = 0, ph = 0;
    SDL_GetWindowSizeInPixels(ui.win, &pw, &ph);
    float scale = SDL_GetWindowDisplayScale(ui.win);
    const char *force = SDL_getenv("TABISAKI_SCALE");
    if (force) scale = (float)SDL_atof(force);
    if (scale < 1.0f) scale = 1.0f;
    ui.scale = scale;
    ui.w = (float)pw / scale;
    ui.h = (float)ph / scale;
    /* 切り欠き・ホームバーを避ける余白 */
    SDL_Rect safe;
    int ww = 0, wh = 0;
    SDL_GetWindowSize(ui.win, &ww, &wh);
    float density = ww > 0 ? (float)pw / (float)ww : 1.0f;
    ui.safe_top = ui.safe_bottom = ui.safe_left = ui.safe_right = 0;
    if (SDL_GetWindowSafeArea(ui.win, &safe) && ww > 0) {
        ui.safe_top = (float)safe.y * density / scale;
        ui.safe_left = (float)safe.x * density / scale;
        ui.safe_right = (float)(ww - safe.x - safe.w) * density / scale;
        ui.safe_bottom = (float)(wh - safe.y - safe.h) * density / scale;
    }
    const char *st = SDL_getenv("TABISAKI_SAFE_TOP");      /* 試験用: iPhone の切り欠きを真似る */
    if (st) ui.safe_top = (float)SDL_atof(st);
    const char *sb = SDL_getenv("TABISAKI_SAFE_BOTTOM");
    if (sb) ui.safe_bottom = (float)SDL_atof(sb);
    text_set_scale(scale);
}

void ui_set_theme(int dark) {
    Theme *t = &ui.th;
    t->dark = dark;
    if (!dark) {
        t->bg = rgba(0xF2, 0xF2, 0xF7, 255);
        t->card = rgba(0xFF, 0xFF, 0xFF, 255);
        t->card_press = rgba(0xE5, 0xE5, 0xEA, 255);
        t->fill = rgba(0xE9, 0xE9, 0xEE, 255);
        t->label = rgba(0x00, 0x00, 0x00, 255);
        t->label2 = rgba(0x4C, 0x4C, 0x52, 255);      /* 紙の上で 8:1 */
        t->label3 = rgba(0x8E, 0x8E, 0x93, 255);
        t->sep = rgba(0xC6, 0xC6, 0xC8, 255);
        t->blue = rgba(0x00, 0x5E, 0xC4, 255);        /* 白抜きで 6.1:1 */
        t->blue_text = rgba(0x00, 0x5E, 0xC4, 255);
        t->blue_soft = rgba(0xE3, 0xEE, 0xFB, 255);
        t->on_blue = rgba(0xFF, 0xFF, 0xFF, 255);
        t->green = rgba(0x0F, 0x6B, 0x34, 255);
        t->orange = rgba(0x8A, 0x52, 0x00, 255);
        t->purple = rgba(0x7A, 0x3B, 0xB8, 255);
        t->red = rgba(0xB3, 0x26, 0x1E, 255);
        t->bar = rgba(0xF9, 0xF9, 0xFB, 255);
    } else {
        t->bg = rgba(0x00, 0x00, 0x00, 255);
        t->card = rgba(0x1C, 0x1C, 0x1E, 255);
        t->card_press = rgba(0x3A, 0x3A, 0x3C, 255);
        t->fill = rgba(0x2C, 0x2C, 0x2E, 255);
        t->label = rgba(0xFF, 0xFF, 0xFF, 255);
        t->label2 = rgba(0xAE, 0xAE, 0xB4, 255);
        t->label3 = rgba(0x8E, 0x8E, 0x93, 255);
        t->sep = rgba(0x38, 0x38, 0x3A, 255);
        t->blue = rgba(0x0A, 0x6C, 0xE0, 255);
        t->blue_text = rgba(0x4D, 0xA3, 0xFF, 255);
        t->blue_soft = rgba(0x10, 0x2A, 0x4A, 255);
        t->on_blue = rgba(0xFF, 0xFF, 0xFF, 255);
        t->green = rgba(0x30, 0xD1, 0x58, 255);
        t->orange = rgba(0xFF, 0x9F, 0x0A, 255);
        t->purple = rgba(0xBF, 0x5A, 0xF2, 255);
        t->red = rgba(0xFF, 0x45, 0x3A, 255);
        t->bar = rgba(0x16, 0x16, 0x18, 255);
    }
}

Color color_alpha(Color c, float a) { c.a = (Uint8)(c.a * a); return c; }

Color color_mix(Color a, Color b, float t) {
    Color c = {(Uint8)(a.r + (b.r - a.r) * t), (Uint8)(a.g + (b.g - a.g) * t),
               (Uint8)(a.b + (b.b - a.b) * t), (Uint8)(a.a + (b.a - a.a) * t)};
    return c;
}

float fs(float size) { return size * ui.text_zoom; }

/* ---- 描く ---- */

static void set_color(Color c) {
    SDL_SetRenderDrawBlendMode(ui.r, SDL_BLENDMODE_BLEND);
    SDL_SetRenderDrawColor(ui.r, c.r, c.g, c.b, c.a);
}

static float px(float v) { return v * ui.scale; }

void ui_rect(float x, float y, float w, float h, Color c) {
    if (w <= 0 || h <= 0) return;
    set_color(c);
    SDL_FRect rc = {SDL_roundf(px(x)), SDL_roundf(px(y)), SDL_roundf(px(x + w)) - SDL_roundf(px(x)),
                    SDL_roundf(px(y + h)) - SDL_roundf(px(y))};
    SDL_RenderFillRect(ui.r, &rc);
}

void ui_rrect(float x, float y, float w, float h, float r, Color c) {
    if (w <= 0 || h <= 0) return;
    if (r > w / 2) r = w / 2;
    if (r > h / 2) r = h / 2;
    if (r <= 0.5f) { ui_rect(x, y, w, h, c); return; }
    /* 画素にそろえる */
    float X0 = SDL_roundf(px(x)), Y0 = SDL_roundf(px(y));
    float X1 = SDL_roundf(px(x + w)), Y1 = SDL_roundf(px(y + h));
    float R = SDL_roundf(px(r));
    SDL_SetTextureColorMod(circle_tex, c.r, c.g, c.b);
    SDL_SetTextureAlphaMod(circle_tex, c.a);
    const float H = CIRCLE_PX / 2.0f;
    SDL_FRect src[4] = {{0, 0, H, H}, {H, 0, H, H}, {0, H, H, H}, {H, H, H, H}};
    SDL_FRect dst[4] = {{X0, Y0, R, R}, {X1 - R, Y0, R, R}, {X0, Y1 - R, R, R}, {X1 - R, Y1 - R, R, R}};
    for (int i = 0; i < 4; i++) SDL_RenderTexture(ui.r, circle_tex, &src[i], &dst[i]);
    set_color(c);
    SDL_FRect mid = {X0 + R, Y0, X1 - X0 - 2 * R, Y1 - Y0};
    SDL_FRect left = {X0, Y0 + R, R, Y1 - Y0 - 2 * R};
    SDL_FRect right = {X1 - R, Y0 + R, R, Y1 - Y0 - 2 * R};
    if (mid.w > 0) SDL_RenderFillRect(ui.r, &mid);
    if (left.h > 0) { SDL_RenderFillRect(ui.r, &left); SDL_RenderFillRect(ui.r, &right); }
}

void ui_circle(float cx, float cy, float r, Color c) {
    SDL_SetTextureColorMod(circle_tex, c.r, c.g, c.b);
    SDL_SetTextureAlphaMod(circle_tex, c.a);
    SDL_FRect dst = {px(cx - r), px(cy - r), px(2 * r), px(2 * r)};
    SDL_RenderTexture(ui.r, circle_tex, NULL, &dst);
}

void ui_line(float x1, float y1, float x2, float y2, float thick, Color c) {
    float dx = x2 - x1, dy = y2 - y1, len = sqrtf(dx * dx + dy * dy);
    if (len < 0.001f) return;
    float nx = -dy / len * thick / 2, ny = dx / len * thick / 2;
    SDL_FColor fc = fcol(c);
    SDL_Vertex v[4] = {
        {{px(x1 + nx), px(y1 + ny)}, fc, {0, 0}}, {{px(x2 + nx), px(y2 + ny)}, fc, {0, 0}},
        {{px(x2 - nx), px(y2 - ny)}, fc, {0, 0}}, {{px(x1 - nx), px(y1 - ny)}, fc, {0, 0}},
    };
    int idx[6] = {0, 1, 2, 0, 2, 3};
    SDL_RenderGeometry(ui.r, NULL, v, 4, idx, 6);
    /* 丸い端 */
    ui_circle(x1, y1, thick / 2, c);
    ui_circle(x2, y2, thick / 2, c);
}

static void ui_ring(float cx, float cy, float r, float thick, Color c) {
    enum { SEG = 48 };
    SDL_Vertex v[(SEG + 1) * 2];
    int idx[SEG * 6];
    SDL_FColor fc = fcol(c);
    float ro = r + thick / 2, ri = r - thick / 2;
    for (int i = 0; i <= SEG; i++) {
        float a = (float)i / SEG * 6.2831853f;
        float ca = cosf(a), sa = sinf(a);
        v[i * 2] = (SDL_Vertex){{px(cx + ca * ro), px(cy + sa * ro)}, fc, {0, 0}};
        v[i * 2 + 1] = (SDL_Vertex){{px(cx + ca * ri), px(cy + sa * ri)}, fc, {0, 0}};
    }
    for (int i = 0; i < SEG; i++) {
        int a = i * 2;
        int *p = &idx[i * 6];
        p[0] = a; p[1] = a + 1; p[2] = a + 2; p[3] = a + 1; p[4] = a + 3; p[5] = a + 2;
    }
    SDL_RenderGeometry(ui.r, NULL, v, (SEG + 1) * 2, idx, SEG * 6);
}

static void ui_fan(const float *pts, int n, float cx, float cy, Color c) {
    SDL_Vertex v[33];
    int idx[96];
    SDL_FColor fc = fcol(c);
    if (n > 32) n = 32;
    v[0] = (SDL_Vertex){{px(cx), px(cy)}, fc, {0, 0}};
    for (int i = 0; i < n; i++) v[i + 1] = (SDL_Vertex){{px(pts[i * 2]), px(pts[i * 2 + 1])}, fc, {0, 0}};
    for (int i = 0; i < n; i++) { idx[i * 3] = 0; idx[i * 3 + 1] = i + 1; idx[i * 3 + 2] = (i + 1) % n + 1; }
    SDL_RenderGeometry(ui.r, NULL, v, n + 1, idx, n * 3);
}

void ui_hairline(float x, float y, float w, Color c) {
    set_color(c);
    float t = ui.scale >= 2.5f ? 1.0f : 1.0f;
    SDL_FRect rc = {SDL_roundf(px(x)), SDL_roundf(px(y)), SDL_roundf(px(w)), t};
    SDL_RenderFillRect(ui.r, &rc);
}

void ui_vhairline(float x, float y, float h, Color c) {
    set_color(c);
    SDL_FRect rc = {SDL_roundf(px(x)), SDL_roundf(px(y)), 1.0f, SDL_roundf(px(h))};
    SDL_RenderFillRect(ui.r, &rc);
}

void ui_shadow(float x, float y, float w, float h, float r, float strength) {
    /* やわらかい影: 少しずつ広げた薄い四角を重ねる */
    for (int i = 6; i >= 1; i--) {
        float g = (float)i * 1.6f;
        ui_rrect(x - g, y - g + 2, w + 2 * g, h + 2 * g, r + g, rgba(0, 0, 0, (Uint8)(strength * 255.0f / 14.0f)));
    }
}

void ui_icon(int icon, float x, float y, float s, Color c) {
    float t = s * 0.09f;   /* 線の太さ */
    if (t < 1.4f) t = 1.4f;
#define P(a, b) (x + (a) * s), (y + (b) * s)
    switch (icon) {
    case ICON_SEARCH:
        ui_ring(P(0.42f, 0.42f), s * 0.28f, t * 1.15f, c);
        ui_line(P(0.63f, 0.63f), P(0.86f, 0.86f), t * 1.3f, c);
        break;
    case ICON_BOOKMARK_FILL: {
        float pts[] = {P(0.24f, 0.10f), P(0.76f, 0.10f), P(0.76f, 0.90f), P(0.50f, 0.68f), P(0.24f, 0.90f)};
        ui_rrect(x + 0.24f * s, y + 0.10f * s, 0.52f * s, 0.2f * s, s * 0.06f, c);
        ui_fan(pts, 5, P(0.5f, 0.45f), c);
        break;
    }
    case ICON_BOOKMARK: {
        float p[] = {0.26f, 0.12f, 0.74f, 0.12f, 0.74f, 0.88f, 0.50f, 0.68f, 0.26f, 0.88f};
        for (int i = 0; i < 5; i++) {
            int j = (i + 1) % 5;
            ui_line(P(p[i * 2], p[i * 2 + 1]), P(p[j * 2], p[j * 2 + 1]), t * 1.1f, c);
        }
        break;
    }
    case ICON_SETTINGS:
        /* 歯車: 輪と8つの歯 */
        for (int i = 0; i < 8; i++) {
            float a = (float)i * 0.785398f;
            ui_line(P(0.5f + cosf(a) * 0.27f, 0.5f + sinf(a) * 0.27f), P(0.5f + cosf(a) * 0.40f, 0.5f + sinf(a) * 0.40f),
                    s * 0.13f, c);
        }
        ui_ring(P(0.5f, 0.5f), s * 0.24f, s * 0.12f, c);
        ui_ring(P(0.5f, 0.5f), s * 0.09f, t, c);
        break;
    case ICON_CHEVRON_R:
        ui_line(P(0.36f, 0.18f), P(0.66f, 0.50f), t * 1.25f, c);
        ui_line(P(0.66f, 0.50f), P(0.36f, 0.82f), t * 1.25f, c);
        break;
    case ICON_CHEVRON_L:
        ui_line(P(0.64f, 0.14f), P(0.30f, 0.50f), t * 1.4f, c);
        ui_line(P(0.30f, 0.50f), P(0.64f, 0.86f), t * 1.4f, c);
        break;
    case ICON_CLOSE:
        ui_line(P(0.28f, 0.28f), P(0.72f, 0.72f), t * 1.2f, c);
        ui_line(P(0.72f, 0.28f), P(0.28f, 0.72f), t * 1.2f, c);
        break;
    case ICON_CHECK:
        ui_line(P(0.18f, 0.52f), P(0.40f, 0.74f), t * 1.4f, c);
        ui_line(P(0.40f, 0.74f), P(0.82f, 0.26f), t * 1.4f, c);
        break;
    case ICON_PIN: {
        ui_circle(P(0.5f, 0.38f), s * 0.28f, c);
        float pts[] = {P(0.26f, 0.48f), P(0.74f, 0.48f), P(0.5f, 0.92f)};
        ui_fan(pts, 3, P(0.5f, 0.6f), c);
        break;
    }
    case ICON_TRAIN:
        ui_rrect(x + 0.22f * s, y + 0.08f * s, 0.56f * s, 0.66f * s, s * 0.14f, c);
        ui_rrect(x + 0.32f * s, y + 0.20f * s, 0.36f * s, 0.20f * s, s * 0.04f, rgba(255, 255, 255, 230));
        ui_circle(P(0.36f, 0.58f), s * 0.05f, rgba(255, 255, 255, 230));
        ui_circle(P(0.64f, 0.58f), s * 0.05f, rgba(255, 255, 255, 230));
        ui_line(P(0.32f, 0.80f), P(0.22f, 0.94f), t, c);
        ui_line(P(0.68f, 0.80f), P(0.78f, 0.94f), t, c);
        break;
    case ICON_WALK:
        ui_circle(P(0.55f, 0.14f), s * 0.10f, c);
        ui_line(P(0.52f, 0.32f), P(0.44f, 0.60f), t * 1.5f, c);
        ui_line(P(0.44f, 0.60f), P(0.30f, 0.90f), t * 1.3f, c);
        ui_line(P(0.44f, 0.60f), P(0.62f, 0.90f), t * 1.3f, c);
        ui_line(P(0.50f, 0.38f), P(0.30f, 0.50f), t * 1.2f, c);
        ui_line(P(0.50f, 0.38f), P(0.70f, 0.50f), t * 1.2f, c);
        break;
    case ICON_SPARKLE: {
        float pts[16];
        for (int i = 0; i < 8; i++) {
            float a = (float)i * 0.785398f - 1.570796f, rr = (i % 2) ? 0.13f : 0.46f;
            pts[i * 2] = x + (0.5f + cosf(a) * rr) * s;
            pts[i * 2 + 1] = y + (0.5f + sinf(a) * rr) * s;
        }
        ui_fan(pts, 8, P(0.5f, 0.5f), c);
        break;
    }
    case ICON_CLOCK:
        ui_ring(P(0.5f, 0.5f), s * 0.38f, t, c);
        ui_line(P(0.5f, 0.5f), P(0.5f, 0.26f), t, c);
        ui_line(P(0.5f, 0.5f), P(0.68f, 0.58f), t, c);
        break;
    }
#undef P
}

/* ---- 押したか ---- */

static int inside(float x, float y, float w, float h, float qx, float qy) {
    return qx >= x && qx < x + w && qy >= y && qy < y + h && qy >= ui.hit_min_y && qy < ui.hit_max_y;
}

int ui_hit(float x, float y, float w, float h) {
    if (!ui.tap || ui.blocked) return 0;
    if (inside(x, y, w, h, ui.tx, ui.ty)) { ui.tap = 0; return 1; }
    return 0;
}

int ui_pressed(float x, float y, float w, float h) {
    if (!ui.down || ui.dragging || ui.blocked) return 0;
    return inside(x, y, w, h, ui.px, ui.py) && inside(x, y, w, h, ui.mx, ui.my);
}
