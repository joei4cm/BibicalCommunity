package app.logoshome.shell;

import android.app.job.*;
import android.content.*;
import android.os.*;
import android.util.AtomicFile;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import okhttp3.*;
import org.json.JSONObject;

/** A signed, single-message courier. No login token, media keys or plaintext. */
public final class OutboxJob extends JobService {
    private static final int JOB = 0x474c31;
    private static final ExecutorService transfers = Executors.newSingleThreadExecutor();
    private static final OkHttpClient client = new OkHttpClient.Builder()
            .followRedirects(false).followSslRedirects(false).callTimeout(50, TimeUnit.SECONDS).build();
    private static volatile Call active;
    private static volatile File sending;
    private volatile JobParameters current;

    static File directory(Context context) {
        return new File(context.getNoBackupFilesDir(), "outbox");
    }

    static synchronized void enqueue(Context context, JSONObject job) throws Exception {
        String id = UUID.fromString(job.getString("id")).toString();
        String room = job.getString("room");
        HttpUrl url = HttpUrl.get(job.getString("url"));
        if (!url.isHttps() || !url.encodedPath().endsWith("/v1/chat/outbox")
                || !room.matches("[a-f0-9]{64}") || !job.getString("proof").matches("[a-f0-9]{64}"))
            throw new IOException("Invalid delivery");
        File dir = directory(context);
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Outbox unavailable");
        File file = new File(dir, room + "." + System.currentTimeMillis() + "." + id);
        AtomicFile dest = new AtomicFile(file);
        FileOutputStream out = dest.startWrite();
        try {
            out.write(job.toString().getBytes(StandardCharsets.UTF_8));
            dest.finishWrite(out);
        } catch (Exception e) { dest.failWrite(out); throw e; }
        JobInfo info = new JobInfo.Builder(JOB, new ComponentName(context, OutboxJob.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPersisted(true)
                .setBackoffCriteria(30000, JobInfo.BACKOFF_POLICY_EXPONENTIAL).build();
        try {
            if (context.getSystemService(JobScheduler.class).schedule(info) != JobScheduler.RESULT_SUCCESS)
                throw new IOException("Cannot schedule");
        } catch (RuntimeException | IOException e) { dest.delete(); throw e; }
    }

    static synchronized void cancel(Context context, String id) {
        File[] files = directory(context).listFiles();
        if (files == null) return;
        for (File file : files) {
            if (id != null && !file.getName().endsWith("." + id)) continue;
            Call task = active;
            if (task != null && file.equals(sending)) task.cancel();
            new AtomicFile(file).delete();
        }
        if (id == null) context.getSystemService(JobScheduler.class).cancel(JOB);
    }

    @Override public boolean onStartJob(JobParameters job) {
        current = job;
        transfers.execute(() -> {
            boolean retry = drain(job);
            new Handler(Looper.getMainLooper()).post(() -> {
                if (current == job) {
                    current = null;
                    jobFinished(job, retry);
                }
            });
        });
        return true;
    }

    @Override public boolean onStopJob(JobParameters job) {
        if (current == job) {
            current = null;
            Call task = active;
            if (task != null) task.cancel();
        }
        return true;
    }

    private boolean drain(JobParameters job) {
        File[] files = directory(this).listFiles((dir, name) -> name.matches("[a-f0-9]{64}\\.[0-9]+\\.[a-f0-9-]{36}"));
        if (files == null) return false;
        Arrays.sort(files);
        Set<String> blocked = new HashSet<>();
        boolean retry = false;
        for (File file : files) {
            String room = file.getName().substring(0, 64);
            if (blocked.contains(room)) continue;
            try {
                JSONObject data = new JSONObject(new String(new AtomicFile(file).readFully(), StandardCharsets.UTF_8));
                String body = data.getString("body");
                if (new JSONObject(body).getLong("deadline") <= System.currentTimeMillis()) {
                    file.delete();
                    blocked.add(room);
                    continue;
                }
                Request request = new Request.Builder().url(data.getString("url"))
                        .header("X-Outbox-Session", data.getString("session"))
                        .header("X-Outbox-Proof", data.getString("proof"))
                        .post(RequestBody.create(body, MediaType.get("application/json"))).build();
                Call task = client.newCall(request);
                synchronized (OutboxJob.class) {
                    if (current != job) return true;
                    if (!file.exists()) continue;
                    sending = file;
                    active = task;
                }
                try (Response response = task.execute()) {
                    if (response.isSuccessful()) file.delete();
                    else {
                        blocked.add(room);
                        if (response.code() == 408 || response.code() == 429 || response.code() >= 500) retry = true;
                    }
                }
            } catch (Exception e) {
                if (file.exists()) { retry = true; blocked.add(room); }
            } finally { active = null; sending = null; }
        }
        return retry;
    }
}
