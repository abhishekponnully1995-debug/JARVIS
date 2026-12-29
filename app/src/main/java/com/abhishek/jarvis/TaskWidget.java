package com.abhishek.jarvis;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.view.View;
import android.widget.RemoteViews;
import org.json.JSONArray;
import org.json.JSONObject;

public class TaskWidget extends AppWidgetProvider {
    private static final String DONE = "com.abhishek.jarvis.DONE";
    private static final int[] ROWS = {R.id.task1, R.id.task2, R.id.task3, R.id.task4};

    @Override
    public void onReceive(Context c, Intent intent) {
        if (!DONE.equals(intent.getAction())) {
            super.onReceive(c, intent);
            return;
        }
        long id = intent.getLongExtra("id", -1);
        try {
            JSONObject state = new JSONObject(c.getSharedPreferences("jarvis", Context.MODE_PRIVATE).getString("state", "{}"));
            JSONArray tasks = state.getJSONArray("tasks");
            for (int i = 0; i < tasks.length(); i++) {
                if (tasks.getJSONObject(i).optLong("id") == id) tasks.getJSONObject(i).put("done", true);
            }
            c.getSharedPreferences("jarvis", Context.MODE_PRIVATE).edit().putString("state", state.toString()).commit();
        } catch (Exception ignored) { }
        refresh(c);
    }

    @Override
    public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
        for (int id : ids) m.updateAppWidget(id, build(c));
    }

    static void refresh(Context c) {
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        for (int id : m.getAppWidgetIds(new ComponentName(c, TaskWidget.class))) m.updateAppWidget(id, build(c));
    }

    private static RemoteViews build(Context c) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget);
        int open = 0;
        for (int row : ROWS) v.setViewVisibility(row, View.GONE);
        try {
            JSONArray tasks = new JSONObject(c.getSharedPreferences("jarvis", Context.MODE_PRIVATE)
                    .getString("state", "{}")).getJSONArray("tasks");
            for (int i = 0; i < tasks.length(); i++) {
                JSONObject t = tasks.getJSONObject(i);
                if (t.optBoolean("done")) continue;
                if (open < ROWS.length) {
                    long id = t.optLong("id");
                    v.setViewVisibility(ROWS[open], View.VISIBLE);
                    v.setTextViewText(ROWS[open], "○   " + t.optString("text"));
                    Intent done = new Intent(c, TaskWidget.class).setAction(DONE)
                            .setData(Uri.parse("jarvis://done/" + id)).putExtra("id", id);
                    v.setOnClickPendingIntent(ROWS[open], PendingIntent.getBroadcast(c, 0, done,
                            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
                }
                open++;
            }
        } catch (Exception ignored) { }
        String summary = open == 0 ? "All clear" : open + " open";
        try {
            JSONArray meetings = new JSONObject(c.getSharedPreferences("jarvis", Context.MODE_PRIVATE)
                    .getString("state", "{}")).getJSONArray("meetings");
            JSONObject next = null;
            for (int i = 0; i < meetings.length(); i++) {
                JSONObject x = meetings.getJSONObject(i);
                if (x.optLong("at") > System.currentTimeMillis() && (next == null || x.optLong("at") < next.optLong("at"))) next = x;
            }
            if (next != null) summary += " · " + next.optString("title") + " "
                    + new java.text.SimpleDateFormat("EEE h:mm a", java.util.Locale.UK).format(new java.util.Date(next.optLong("at")));
        } catch (Exception ignored) { }
        v.setTextViewText(R.id.count, summary);
        v.setViewVisibility(R.id.empty, open == 0 ? View.VISIBLE : View.GONE);
        v.setOnClickPendingIntent(R.id.title, launch(c, 0, null));
        v.setOnClickPendingIntent(R.id.empty, launch(c, 1, "add"));
        v.setOnClickPendingIntent(R.id.speak, launch(c, 2, "listen"));
        v.setOnClickPendingIntent(R.id.add, launch(c, 3, "add"));
        v.setOnClickPendingIntent(R.id.brief, launch(c, 4, "briefing"));
        return v;
    }

    private static PendingIntent launch(Context c, int code, String action) {
        Intent i = new Intent(c, MainActivity.class)
                .setData(Uri.parse("jarvis://open/" + code))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        if (action != null) i.putExtra("action", action);
        return PendingIntent.getActivity(c, code, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
