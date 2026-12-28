package com.abhishek.jarvis;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.widget.RemoteViews;
import org.json.JSONArray;
import org.json.JSONObject;

public class TaskWidget extends AppWidgetProvider {
    @Override
    public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
        for (int id : ids) m.updateAppWidget(id, build(c));
    }

    static void refresh(Context c) {
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        int[] ids = m.getAppWidgetIds(new ComponentName(c, TaskWidget.class));
        for (int id : ids) m.updateAppWidget(id, build(c));
    }

    private static RemoteViews build(Context c) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget);
        String raw = c.getSharedPreferences("jarvis", Context.MODE_PRIVATE).getString("state", null);
        int active = 0;
        StringBuilder list = new StringBuilder();
        if (raw != null) {
            try {
                JSONArray tasks = new JSONObject(raw).getJSONArray("tasks");
                for (int i = 0; i < tasks.length(); i++) {
                    JSONObject t = tasks.getJSONObject(i);
                    if ("done".equals(t.optString("status"))) continue;
                    if (++active <= 3) {
                        if (list.length() > 0) list.append('\n');
                        list.append("• ").append(t.optString("title"));
                    }
                }
            } catch (Exception ignored) { }
        }
        v.setTextViewText(R.id.count, raw == null ? "" : active + " active");
        v.setTextViewText(R.id.tasks, raw == null ? "Tap to set up your tasks"
                : active == 0 ? "No active tasks" : list.toString());
        v.setOnClickPendingIntent(R.id.tasks, open(c, 0, "tab=tasks"));
        v.setOnClickPendingIntent(R.id.speak, open(c, 1, "mode=widget&listen=1"));
        v.setOnClickPendingIntent(R.id.assign, open(c, 2, "tab=assign"));
        v.setOnClickPendingIntent(R.id.status, open(c, 3, "tab=updates&checkin=1"));
        return v;
    }

    private static PendingIntent open(Context c, int code, String query) {
        Intent i = new Intent(c, MainActivity.class)
                .setData(Uri.parse("jarvis://widget/" + code))
                .putExtra("query", query)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(c, code, i,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
