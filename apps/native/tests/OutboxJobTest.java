package app.logoshome.shell;

import static org.junit.Assert.*;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.Context;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.*;
import java.util.UUID;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
@GraphicsMode(GraphicsMode.Mode.LEGACY)
@SQLiteMode(SQLiteMode.Mode.LEGACY)
public class OutboxJobTest {
    @Test public void encryptedWorkRequiresNetworkAndSurvivesIndividualCancellation() throws Exception {
        Context context = RuntimeEnvironment.getApplication();
        JobScheduler scheduler = context.getSystemService(JobScheduler.class);
        String id = UUID.randomUUID().toString();
        JSONObject data = new JSONObject().put("room", "b".repeat(64))
            .put("url", "https://example.invalid/v1/chat/outbox")
            .put("session", "sid").put("proof", "a".repeat(64))
            .put("id", id).put("body", "{\"ciphertext\":\"opaque\"}");
        OutboxJob.enqueue(context, data);
        OutboxJob.enqueue(context, data.put("id", UUID.randomUUID().toString()));
        assertEquals(2, OutboxJob.directory(context).listFiles().length);
        JobInfo job = scheduler.getAllPendingJobs().stream()
            .filter(j -> j.getService().getClassName().endsWith("OutboxJob")).findFirst().get();
        assertNotNull(job.getRequiredNetwork());
        assertTrue(job.isPersisted());
        OutboxJob.cancel(context, id);
        assertEquals(1, OutboxJob.directory(context).listFiles().length);
        OutboxJob.cancel(context, null);
        assertEquals(0, OutboxJob.directory(context).listFiles().length);
        assertNull(scheduler.getPendingJob(job.getId()));
        data.put("url","http://example.invalid/v1/chat/outbox");
        assertThrows(java.io.IOException.class, () -> OutboxJob.enqueue(context, data));
    }
}
