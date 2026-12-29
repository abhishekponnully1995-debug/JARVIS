package com.abhishek.jarvis;

import android.Manifest;
import android.app.Activity;
import android.content.*;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.provider.CalendarContract;
import android.provider.ContactsContract.CommonDataKinds.Phone;
import android.database.Cursor;
import android.view.WindowManager;
import android.provider.AlarmClock;
import android.speech.tts.Voice;
import android.os.Bundle;
import android.speech.*;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.webkit.*;
import java.util.ArrayList;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

public class MainActivity extends Activity {
    private static final String PAGE = "file:///android_asset/www/index.html";
    private static final int MIC = 1, PHONE = 2;
    private WebView web;
    private SpeechRecognizer recognizer;
    private TextToSpeech tts;
    private String pendingLang;
    private volatile boolean voiceReady;
    private String[] pendingSpeech;
    private float pendingRate, pendingPitch;
    /** Google speech voices for British English that sound male. */
    private static final String[] BRITISH_MALE = {"en-gb-x-rjs", "en-gb-x-gbb", "en-gb-x-gbd"};

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        web.setFitsSystemWindows(true);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        web.addJavascriptInterface(new Bridge(), "Android");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (u.toString().startsWith(PAGE)) return false;
                if ("https".equals(u.getScheme())) startActivity(new Intent(Intent.ACTION_VIEW, u));
                return true;
            }
        });
        tts = new TextToSpeech(this, status -> runOnUiThread(() -> {
            if (status != TextToSpeech.SUCCESS) return;
            voiceReady = true;
            call("onVoices");
            if (pendingSpeech != null) say(pendingSpeech[0], pendingSpeech[1], pendingRate, pendingPitch);
            pendingSpeech = null;
        }));
        tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override public void onStart(String id) { call("onSpeaking", "true"); }
            @Override public void onDone(String id) { call("onSpeaking", "false"); }
            @Override public void onError(String id) { call("onSpeaking", "false"); }
        });
        setContentView(web);
        load(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        load(intent);
    }

    /** The widget passes an action: listen, add or briefing. */
    private void load(Intent intent) {
        String action = intent.getStringExtra("action");
        // Opened as the phone's assistant or by a headset button
        if (Intent.ACTION_ASSIST.equals(intent.getAction()) || Intent.ACTION_VOICE_COMMAND.equals(intent.getAction())) action = "listen";
        intent.removeExtra("action");
        web.loadUrl(PAGE + (action == null ? "" : "?action=" + action));
    }

    @Override
    protected void onResume() {
        super.onResume();
        call("onRefresh");   // pick up tasks ticked off on the widget
        call("onPaused", "false");
    }

    @Override
    protected void onPause() {
        call("onPaused", "true");   // never listen in the background
        if (recognizer != null) recognizer.cancel();
        super.onPause();
    }

    /** Calls a page function; arguments must already be valid JavaScript. */
    private void call(String fn, String... args) {
        String code = "window." + fn + "&&window." + fn + "(" + String.join(",", args) + ")";
        runOnUiThread(() -> { if (web != null) web.evaluateJavascript(code, null); });
    }

    private void speech(String type, String text) {
        call("onSpeech", JSONObject.quote(type), JSONObject.quote(text == null ? "" : text));
    }

    private void say(String text, String name, float rate, float pitch) {
        Voice chosen = null;
        try {
            for (Voice v : tts.getVoices()) if (v.getName().equals(name)) chosen = v;
            for (String id : BRITISH_MALE) {
                if (chosen != null) break;
                for (Voice v : tts.getVoices()) {
                    if (v.getName().startsWith(id) && !v.isNetworkConnectionRequired()) chosen = v;
                }
            }
        } catch (Exception ignored) { }
        if (chosen != null) tts.setVoice(chosen);
        else tts.setLanguage(Locale.UK);
        tts.setSpeechRate(rate);
        tts.setPitch(pitch);
        tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "jarvis");
    }

    private void listen(String lang) {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            pendingLang = lang;
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, MIC);
            return;
        }
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            fail("service-not-allowed");
            return;
        }
        if (recognizer != null) recognizer.destroy();
        recognizer = SpeechRecognizer.createSpeechRecognizer(this);
        recognizer.setRecognitionListener(new RecognitionListener() {
            @Override public void onReadyForSpeech(Bundle b) { speech("start", ""); }
            @Override public void onPartialResults(Bundle b) { send("partial", b); }
            @Override public void onResults(Bundle b) { send("final", b); }
            @Override public void onError(int code) {
                fail(code == SpeechRecognizer.ERROR_NO_MATCH || code == SpeechRecognizer.ERROR_SPEECH_TIMEOUT
                        ? "no-speech" : "recognizer error " + code);
            }
            @Override public void onBeginningOfSpeech() { }
            @Override public void onRmsChanged(float v) { }
            @Override public void onBufferReceived(byte[] b) { }
            @Override public void onEndOfSpeech() { }
            @Override public void onEvent(int type, Bundle b) { }
        });
        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang)
                .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
        recognizer.startListening(i);
    }

    private void send(String type, Bundle b) {
        ArrayList<String> list = b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        if (list != null && !list.isEmpty()) speech(type, list.get(0));
        else if (type.equals("final")) fail("no-speech");
    }

    private void fail(String error) {
        speech("error", error);
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        if (code == PHONE) {
            if (checkSelfPermission(Manifest.permission.READ_CONTACTS) == PackageManager.PERMISSION_GRANTED) call("onPermission");
            return;
        }
        if (code != MIC) return;
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) listen(pendingLang);
        else fail("not-allowed");
    }

    @Override
    protected void onDestroy() {
        if (recognizer != null) recognizer.destroy();
        if (tts != null) tts.shutdown();
        web.destroy();
        web = null;
        super.onDestroy();
    }

    private class Bridge {
        @JavascriptInterface public String load() {
            return getSharedPreferences("jarvis", MODE_PRIVATE).getString("state", "");
        }
        @JavascriptInterface public void save(String json) {
            getSharedPreferences("jarvis", MODE_PRIVATE).edit().putString("state", json).commit();
            TaskWidget.refresh(MainActivity.this);
        }
        @JavascriptInterface public void listen(String lang) { runOnUiThread(() -> MainActivity.this.listen(lang)); }
        @JavascriptInterface public void stopListening() {
            runOnUiThread(() -> { if (recognizer != null) recognizer.stopListening(); });
        }
        @JavascriptInterface public void speak(String text, String voice, float rate, float pitch) {
            runOnUiThread(() -> {
                if (voiceReady) { say(text, voice, rate, pitch); return; }
                pendingSpeech = new String[]{text, voice};
                pendingRate = rate;
                pendingPitch = pitch;
            });
        }
        @JavascriptInterface public void stopSpeaking() { runOnUiThread(() -> tts.stop()); }
        @JavascriptInterface public String voices() {
            JSONArray out = new JSONArray();
            if (!voiceReady) return "[]";
            try {
                for (Voice v : tts.getVoices()) {
                    if (!v.getLocale().getLanguage().equals("en")) continue;
                    out.put(new JSONObject().put("name", v.getName()).put("lang", v.getLocale().toLanguageTag()));
                }
            } catch (Exception ignored) { }
            return out.toString();
        }
        @JavascriptInterface public void getVoices() { open(new Intent(TextToSpeech.Engine.ACTION_INSTALL_TTS_DATA)); }
        @JavascriptInterface public String contacts(String name) {
            if (checkSelfPermission(Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) {
                runOnUiThread(() -> requestPermissions(new String[]{
                        Manifest.permission.READ_CONTACTS, Manifest.permission.CALL_PHONE}, PHONE));
                return "permission";
            }
            JSONArray out = new JSONArray();
            java.util.HashSet<String> seen = new java.util.HashSet<>();
            Uri uri = Uri.withAppendedPath(Phone.CONTENT_FILTER_URI, Uri.encode(name));
            try (Cursor c = getContentResolver().query(uri, new String[]{Phone.DISPLAY_NAME, Phone.NUMBER}, null, null, null)) {
                while (c != null && c.moveToNext() && out.length() < 3) {
                    String digits = c.getString(1).replaceAll("[^0-9]", "");
                    if (seen.add(digits.substring(Math.max(0, digits.length() - 10)))) {
                        out.put(new JSONObject().put("name", c.getString(0)).put("number", c.getString(1)));
                    }
                }
            } catch (Exception ignored) { }
            return out.toString();
        }
        @JavascriptInterface public void call(String number) {
            boolean direct = checkSelfPermission(Manifest.permission.CALL_PHONE) == PackageManager.PERMISSION_GRANTED;
            open(new Intent(direct ? Intent.ACTION_CALL : Intent.ACTION_DIAL, Uri.fromParts("tel", number, null)));
        }
        @JavascriptInterface public void meeting(String title, String begin) {
            long start = Long.parseLong(begin);
            open(new Intent(Intent.ACTION_INSERT, CalendarContract.Events.CONTENT_URI)
                    .putExtra(CalendarContract.Events.TITLE, title)
                    .putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, start)
                    .putExtra(CalendarContract.EXTRA_EVENT_END_TIME, start + 3600000L));
        }
        @JavascriptInterface public void share(String text) {
            open(Intent.createChooser(new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), "Send task"));
        }
        @JavascriptInterface public void keepAwake(boolean on) {
            runOnUiThread(() -> {
                if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
        }
        @JavascriptInterface public void timer(int seconds) {
            open(new Intent(AlarmClock.ACTION_SET_TIMER)
                    .putExtra(AlarmClock.EXTRA_LENGTH, seconds)
                    .putExtra(AlarmClock.EXTRA_MESSAGE, "JARVIS")
                    .putExtra(AlarmClock.EXTRA_SKIP_UI, true));
        }
    }

    private void open(Intent intent) {
        try { startActivity(intent); } catch (ActivityNotFoundException ignored) { }
    }
}
