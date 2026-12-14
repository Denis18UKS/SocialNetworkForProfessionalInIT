package io.itbird.socialbird;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;
import com.google.firebase.messaging.FirebaseMessaging;
import org.json.JSONObject;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;

/** Account-bound Android push registration. Official SDKs provide background delivery. */
public final class NativePushRegistrar {
    private static final String API_ORIGIN = "https://api.socialbird.ru";
    private static final String PREF_PUSH_AUTH = "native_push_auth";
    private static final String PREF_DEVICE_TOKEN = "native_push_device_token";
    private static final MediaType JSON = MediaType.get("application/json; charset=utf-8");
    // Ordered requests prevent a previous login's registration from racing its logout.
    private static final ExecutorService IO = Executors.newSingleThreadExecutor();
    private static final OkHttpClient HTTP = new OkHttpClient.Builder()
        .callTimeout(15, TimeUnit.SECONDS).retryOnConnectionFailure(true).build();

    private NativePushRegistrar() {}

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(BackgroundMessagingService.PREFS, Context.MODE_PRIVATE);
    }

    public static boolean hasPushTransport(Context context) {
        return SocialBirdApplication.hasFirebaseConfig();
    }

    public static void syncAuth(Context context, String token) {
        Context app = context.getApplicationContext();
        SharedPreferences p = prefs(app);
        String auth = token == null ? "" : token.trim();
        String previousAuth = p.getString(PREF_PUSH_AUTH, "");
        String oldFcm = p.getString(PREF_DEVICE_TOKEN, "");
        // A logout clears the local binding before any asynchronous SDK callbacks.
        p.edit().putString(PREF_PUSH_AUTH, auth).apply();
        if (auth.isBlank() || !auth.equals(previousAuth)) {
            LiveKitNotificationActionReceiver.dismissAll(app);
            if (!previousAuth.isBlank()) {
                if (!oldFcm.isBlank()) unregister(previousAuth, oldFcm);
            }
        }
        if (auth.isBlank()) return;
        if (SocialBirdApplication.hasFirebaseConfig()) {
            try {
                FirebaseMessaging.getInstance().getToken()
                    .addOnSuccessListener(value -> updateDeviceToken(app, value))
                    .addOnFailureListener(error -> Log.w("SocialBirdPush", "FCM token unavailable"));
            } catch (Exception ignored) {
                Log.w("SocialBirdPush", "FCM initialization unavailable");
            }
        }
    }

    public static void updateDeviceToken(Context context, String token) {

        Context app = context.getApplicationContext();
        SharedPreferences p = prefs(app);
        String value = token == null ? "" : token.trim();
        String auth = p.getString(PREF_PUSH_AUTH, "");
        if (value.isBlank() || auth.isBlank()) return;
        String key = PREF_DEVICE_TOKEN;
        String previous = p.getString(key, "");
        p.edit().putString(key, value).apply();
        if (!previous.isBlank() && !previous.equals(value)) unregister(auth, previous);
        IO.execute(() -> {
            if (!auth.equals(p.getString(PREF_PUSH_AUTH, "")) || !value.equals(p.getString(key, ""))) return;
            send(auth, value, false);
        });
    }

    private static void unregister(String auth, String value) {
        IO.execute(() -> send(auth, value, true));
    }

    private static void send(String auth, String token, boolean remove) {
        try {
            JSONObject data = new JSONObject();
            data.put("deviceToken", token);
            data.put("appVersion", BuildConfig.VERSION_NAME);
            String route = "/native-push/register";
            Request.Builder req = new Request.Builder().url(API_ORIGIN + route)
                .header("Authorization", "Bearer " + auth);
            RequestBody body = RequestBody.create(data.toString(), JSON);
            if (remove) req.delete(body); else req.post(body);
            try (Response response = HTTP.newCall(req.build()).execute()) {
                if (!response.isSuccessful()) Log.w("SocialBirdPush",  "FCM registration HTTP " + response.code());
            }
        } catch (Exception ignored) {
            Log.w("SocialBirdPush", "FCM registration unavailable");
        }
    }
}
