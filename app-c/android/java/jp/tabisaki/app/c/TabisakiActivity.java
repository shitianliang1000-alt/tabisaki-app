package jp.tabisaki.app.c;

import org.libsdl.app.SDLActivity;

/**
 * Android の入口。アプリの中身はすべて C（src/）にあり、ここは SDL3 の
 * SDLActivity に「libmain.so を読む」と伝えるだけです（SDL3 は libmain.so に
 * 静的につないであります）。
 */
public class TabisakiActivity extends SDLActivity {
    @Override
    protected String[] getLibraries() {
        return new String[] { "main" };
    }
}
