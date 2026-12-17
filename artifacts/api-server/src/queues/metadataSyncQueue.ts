import { Queue, Worker, type Job } from "bullmq";
import { syncWorkspace } from "../services/syncRunner.js";

export interface SyncJobData {
  workspaceId: string;
  platforms: string[];
  requestedBy: string | null;
}

export interface SyncJobResult {
  success: boolean;
  platformsSynced: string[];
  errors: Record<string, string>;
}

const QUEUE_NAME = "metadata-sync";
const REDIS_URL = process.env["REDIS_URL"];

let queue: Queue<SyncJobData, SyncJobResult> | null = null;
let workerStarted = false;

export function getMetadataSyncQueue(): Queue<SyncJobData, SyncJobResult> | null {
  if (queue) return queue;
  if (!REDIS_URL) return null;
  try {
    queue = new Queue<SyncJobData, SyncJobResult>(QUEUE_NAME, {
      connection: { url: REDIS_URL },
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: "exponential", delay: 5000 },
        removeOnComplete: 100,
        removeOnFail: 50,
      },
    });
    return queue;
  } catch {
    return null;
  }
}

async function processSyncJob(job: Job<SyncJobData, SyncJobResult>): Promise<SyncJobResult> {
  const { workspaceId, platforms } = job.data;
  const results = await syncWorkspace(workspaceId, platforms);
  const synced = results.filter((r) => r.status === "synced").map((r) => r.platform);
  const errors: Record<string, string> = {};
  for (const r of results) {
    if (r.status === "not_connected") errors[r.platform] = "Platform not connected";
    else if (r.status === "failed") errors[r.platform] = r.error ?? "Unknown error";
  }
  await job.updateProgress(100);
  return { success: synced.length > 0, platformsSynced: synced, errors };
}

export function startSyncWorker(): void {
  if (workerStarted) return;
  if (!REDIS_URL) return;
  try {
    const worker = new Worker<SyncJobData, SyncJobResult>(QUEUE_NAME, processSyncJob, {
      connection: { url: REDIS_URL },
      concurrency: 3,
    });

    worker.on("failed", (job, err) => {
      console.error(`[SyncWorker] Job ${job?.id} failed: ${err.message}`);
    });

    workerStarted = true;
    console.info("[SyncWorker] Metadata sync worker started");
  } catch {
    console.warn("[SyncWorker] Redis not available — worker not started (sync will run synchronously)");
  }
}
