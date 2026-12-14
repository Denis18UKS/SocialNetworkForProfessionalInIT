package io.itbird.socialbird;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.app.NotificationManager;
import android.util.Base64;
import org.json.JSONObject;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.MediaType;
import okhttp3.Response;
import java.util.concurrent.TimeUnit;

/** Decline uses the authenticated LiveKit HTTP API, not a legacy WebSocket. */
public final class LiveKitNotificationActionReceiver extends BroadcastReceiver {
    static final String ACTION_DECLINE = "io.itbird.socialbird.LIVEKIT_DECLINE";
    static final String EXTRA_ID = "livekit_call_id";
    static final String EXTRA_USER = "livekit_recipient";
    static final String EXTRA_EXPIRES = "livekit_expires";
    private static final OkHttpClient HTTP = new OkHttpClient.Builder()
        .callTimeout(8, TimeUnit.SECONDS).build();

    static boolean validId(String id) { return id != null && id.matches("[a-fA-F0-9-]{36}"); }
    static String auth(Context c) {
        return c.getSharedPreferences(BackgroundMessagingService.PREFS, Context.MODE_PRIVATE)
            .getString(BackgroundMessagingService.PREF_AUTH_TOKEN, "");
    }
    static boolean matchesAccount(String jwt, long uid) {
        if (jwt == null || uid <= 0) return false;
        try {
            String[] parts = jwt.split("\\.");
            if (parts.length != 3) return false;
            JSONObject payload = new JSONObject(new String(Base64.decode(parts[1],
                Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP), java.nio.charset.StandardCharsets.UTF_8));
            return payload.optLong("id", -1) == uid
                && payload.optLong("exp", 0) * 1000L > System.currentTimeMillis()
                && !"platform-guest".equals(payload.optString("scope"))
                && !"admin-desktop".equals(payload.optString("scope"));
        } catch (Exception ignored) { return false; }
    }
    static void dismissAll(Context c) {
        NotificationManager m = c.getSystemService(NotificationManager.class);
        if (m == null) return;
        for (android.service.notification.StatusBarNotification n : m.getActiveNotifications()) {
            if (n.getTag() != null && n.getTag().startsWith("livekit-")) {
                cancel(c, n.getTag().substring("livekit-".length()));
            } else if (n.getId() == 4102) {
                m.cancel(n.getTag(), n.getId());
            }
        }
    }
    static void cancel(Context c, String id) {
        if (!validId(id)) return;
        NotificationManager m = c.getSystemService(NotificationManager.class);
        if (m != null) m.cancel("livekit-" + id, 4102);
        // Keep only unexpired tombstones so a delayed invite cannot ring after cancellation.
        android.content.SharedPreferences prefs = c.getSharedPreferences("sb_livekit_ended", Context.MODE_PRIVATE);
        android.content.SharedPreferences.Editor e = prefs.edit();
        long now = System.currentTimeMillis();
        for (java.util.Map.Entry<String, ?> entry : prefs.getAll().entrySet()) {
            if (!(entry.getValue() instanceof Long) || (Long) entry.getValue() < now) e.remove(entry.getKey());
        }
        e.putLong(id, now + 120000L).apply();
    }
    static boolean ended(Context c, String id) {
        return c.getSharedPreferences("sb_livekit_ended", Context.MODE_PRIVATE)
            .getLong(id, 0) > System.currentTimeMillis();
    }
    @Override public void onReceive(Context context, Intent intent) {
        if (intent == null || !ACTION_DECLINE.equals(intent.getAction())) return;
        String id = intent.getStringExtra(EXTRA_ID), token = auth(context);
        long uid = intent.getLongExtra(EXTRA_USER, -1), expires = intent.getLongExtra(EXTRA_EXPIRES, 0);
        if (!validId(id) || !matchesAccount(token, uid)) return;
        cancel(context, id);
        if (expires <= System.currentTimeMillis()) return;
        PendingResult result = goAsync();
        new Thread(() -> {
            try {
                Request request = new Request.Builder()
                    .url("https://api.socialbird.ru/livekit/push/native-decline")
                    .header("Authorization", "Bearer " + token)
                    .post(RequestBody.create("{\"callId\":\""+id+"\"}", MediaType.get("application/json")))
                    .build();
                try (Response response = HTTP.newCall(request).execute()) { }
            } catch (Exception ignored) {
                // The server expires unanswered invites independently of push delivery.
            } finally { result.finish(); }
        }, "sb-livekit-decline").start();
    }
}
