package fr.bemps.zenith;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Boîte de réception native de Zenith.
 *
 * Tout ce qui arrive de l'extérieur de l'app (partage d'un texte, sélection de texte
 * « Ajouter à Zenith », raccourcis de l'icône, liens zenith://add?title=…) est mis en file
 * dans les SharedPreferences, puis l'interface web la vide avec drain() et crée les tâches
 * dans IndexedDB. La même file servira aux AppFunctions (Gemini) quand elles seront branchées :
 * il suffira d'appeler ZenithInboxPlugin.enqueue(context, item).
 *
 * Format d'un élément : { "type": "task", "title", "notes", "date": "AAAA-MM-JJ", "time": "HH:MM",
 * "priority": "high|med|low", "source" } ou { "type": "open", "tab": "agenda" } ou { "type": "new" }.
 */
@CapacitorPlugin(name = "ZenithInbox")
public class ZenithInboxPlugin extends Plugin {

    private static final String PREFS = "zenith_inbox";
    private static final String KEY = "items";
    private static final String HANDLED = "zenith_inbox_handled";
    private static ZenithInboxPlugin instance;

    @Override
    public void load() {
        instance = this;
        handleIntent(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        handleIntent(intent);
    }

    @Override
    protected void handleOnDestroy() {
        if (instance == this) instance = null;
    }

    /** Renvoie les éléments en attente et vide la file. */
    @PluginMethod
    public void drain(PluginCall call) {
        JSONArray items;
        synchronized (ZenithInboxPlugin.class) {
            items = read(getContext());
            prefs(getContext()).edit().remove(KEY).apply();
        }
        JSObject ret = new JSObject();
        try {
            ret.put("items", new JSArray(items.toString()));
        } catch (JSONException e) {
            ret.put("items", new JSArray());
        }
        call.resolve(ret);
    }

    /** Ajoute un élément à la file (utilisable depuis n'importe quel code natif). */
    public static void enqueue(Context context, JSONObject item) {
        synchronized (ZenithInboxPlugin.class) {
            JSONArray items = read(context);
            items.put(item);
            prefs(context).edit().putString(KEY, items.toString()).apply();
        }
        ZenithInboxPlugin p = instance;
        if (p != null) p.notifyListeners("inbox", new JSObject(), true);
    }

    private void handleIntent(Intent intent) {
        if (intent == null || intent.getBooleanExtra(HANDLED, false)) return;
        JSONObject item = null;
        try {
            item = parseIntent(intent);
        } catch (JSONException ignored) {}
        if (item == null) return;
        intent.putExtra(HANDLED, true); // évite de rejouer l'intent si l'activité est recréée
        enqueue(getContext(), item);
    }

    static JSONObject parseIntent(Intent intent) throws JSONException {
        String action = intent.getAction();
        if (Intent.ACTION_SEND.equals(action) && "text/plain".equals(intent.getType())) {
            String text = intent.getStringExtra(Intent.EXTRA_TEXT);
            String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
            return textToTask(subject, text, "share");
        }
        if (Intent.ACTION_PROCESS_TEXT.equals(action)) {
            CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT);
            return textToTask(null, text == null ? null : text.toString(), "selection");
        }
        Uri uri = intent.getData();
        if (Intent.ACTION_VIEW.equals(action) && uri != null && "zenith".equals(uri.getScheme())) {
            String host = uri.getHost() == null ? "" : uri.getHost();
            JSONObject item = new JSONObject();
            switch (host) {
                case "add": {
                    String title = uri.getQueryParameter("title");
                    if (title == null || title.trim().isEmpty()) return new JSONObject().put("type", "new");
                    item.put("type", "task").put("title", title.trim()).put("source", "link");
                    putIfPresent(item, "notes", uri.getQueryParameter("notes"));
                    putIfPresent(item, "date", uri.getQueryParameter("date"));
                    putIfPresent(item, "time", uri.getQueryParameter("time"));
                    putIfPresent(item, "priority", uri.getQueryParameter("priority"));
                    putIfPresent(item, "category", uri.getQueryParameter("category"));
                    return item;
                }
                case "new":
                    return item.put("type", "new");
                case "open":
                    return item.put("type", "open").put("tab", uri.getQueryParameter("tab"));
                default:
                    return null;
            }
        }
        return null;
    }

    private static JSONObject textToTask(String subject, String text, String source) throws JSONException {
        String body = text == null ? "" : text.trim();
        String title = subject == null ? "" : subject.trim();
        if (title.isEmpty() && body.isEmpty()) return null;
        if (title.isEmpty()) {
            int nl = body.indexOf('\n');
            title = nl < 0 ? body : body.substring(0, nl).trim();
            body = nl < 0 ? "" : body.substring(nl + 1).trim();
        }
        if (title.length() > 140) {
            body = (title + "\n" + body).trim();
            title = title.substring(0, 137) + "…";
        }
        JSONObject item = new JSONObject().put("type", "task").put("title", title).put("source", source);
        if (!body.isEmpty()) item.put("notes", body);
        return item;
    }

    private static void putIfPresent(JSONObject o, String key, String value) throws JSONException {
        if (value != null && !value.trim().isEmpty()) o.put(key, value.trim());
    }

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static JSONArray read(Context c) {
        try {
            return new JSONArray(prefs(c).getString(KEY, "[]"));
        } catch (JSONException e) {
            return new JSONArray();
        }
    }
}
