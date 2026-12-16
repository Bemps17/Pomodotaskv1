package fr.bemps.zenith;

import android.content.res.Configuration;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Couleurs dynamiques (Material You) : sur Android 12 et plus, renvoie les couleurs tirées
 * du fond d'écran par le système. L'interface web en fait sa couleur d'accent.
 * Renvoie { supported: false } sur les versions plus anciennes.
 */
@CapacitorPlugin(name = "ZenithTheme")
public class ZenithThemePlugin extends Plugin {

    @PluginMethod
    public void getColors(PluginCall call) {
        JSObject ret = new JSObject();
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            ret.put("supported", false);
            call.resolve(ret);
            return;
        }
        ret.put("supported", true);
        ret.put("accent", hex(android.R.color.system_accent1_500));
        ret.put("accentLight", hex(android.R.color.system_accent1_600));
        ret.put("accentDark", hex(android.R.color.system_accent1_200));
        ret.put("secondary", hex(android.R.color.system_accent2_500));
        ret.put("tertiary", hex(android.R.color.system_accent3_500));
        int night = getContext().getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        ret.put("dark", night == Configuration.UI_MODE_NIGHT_YES);
        call.resolve(ret);
    }

    private String hex(int resId) {
        int color = getContext().getColor(resId);
        return String.format("#%06X", 0xFFFFFF & color);
    }
}
