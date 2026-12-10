import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("bullmq", () => ({
  Worker: class {
    on = vi.fn();
    close = vi.fn();
  },
  Queue: class {
    add = vi.fn();
    close = vi.fn();
  },
}));

vi.mock("../../src/infrastructure/storage/storage.service.js", () => ({
  getObject: vi.fn(),
}));

vi.mock("../../src/modules/jobs/job.repository.js", () => ({
  updateJobProcessingMetadata: vi.fn(),
}));

vi.mock("../../src/modules/jobs/job.service.js", () => ({
  getJobById: vi.fn(),
  recordJobAttempt: vi.fn(),
  changeJobStatus: vi.fn(),
  failJob: vi.fn(),
}));

import { processFileJob } from "../../src/workers/file-processing.worker.js";
import { getObject } from "../../src/infrastructure/storage/storage.service.js";
import { updateJobProcessingMetadata } from "../../src/modules/jobs/job.repository.js";
import {
  getJobById,
  recordJobAttempt,
  changeJobStatus,
  failJob,
} from "../../src/modules/jobs/job.service.js";

describe("fileProcessingWorker — processFileJob", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("processes a PENDING job end-to-end and marks it COMPLETED", async () => {
    vi.mocked(getJobById)
      .mockResolvedValueOnce({ id: "job-1", status: "PENDING" } as any)
      .mockResolvedValueOnce({
        id: "job-1",
        status: "PROCESSING",
        file: {
          id: "file-1",
          storageKey: "users/u1/files/f1",
          originalName: "demo.txt",
          mimeType: "text/plain",
        },
      } as any);

    vi.mocked(getObject).mockResolvedValueOnce(Buffer.from("streamforge-data"));

    await processFileJob({
      data: { jobId: "job-1", fileId: "file-1" },
      attemptsMade: 0,
      opts: { attempts: 3 },
    });

    expect(recordJobAttempt).toHaveBeenCalledWith("job-1");
    expect(changeJobStatus).toHaveBeenNthCalledWith(1, "job-1", "PROCESSING");
    expect(updateJobProcessingMetadata).toHaveBeenCalledWith(
      "job-1",
      BigInt(16),
      expect.any(Number),
    );
    expect(changeJobStatus).toHaveBeenNthCalledWith(2, "job-1", "COMPLETED");
    expect(failJob).not.toHaveBeenCalled();
  });

  it("skips jobs already in terminal state (COMPLETED or FAILED)", async () => {
    vi.mocked(getJobById).mockResolvedValueOnce({
      id: "job-1",
      status: "COMPLETED",
    } as any);

    await processFileJob({
      data: { jobId: "job-1", fileId: "file-1" },
      attemptsMade: 0,
      opts: { attempts: 3 },
    });

    expect(recordJobAttempt).not.toHaveBeenCalled();
    expect(getObject).not.toHaveBeenCalled();
  });

  it("throws without calling failJob on a non-final retry attempt", async () => {
    vi.mocked(getJobById)
      .mockResolvedValueOnce({ id: "job-1", status: "PENDING" } as any)
      .mockResolvedValueOnce({
        id: "job-1",
        status: "PROCESSING",
        file: { id: "file-1", storageKey: "users/u1/files/f1" },
      } as any);

    vi.mocked(getObject).mockRejectedValueOnce(new Error("Transient storage timeout"));

    await expect(
      processFileJob({
        data: { jobId: "job-1", fileId: "file-1" },
        attemptsMade: 0,
        opts: { attempts: 3 },
      }),
    ).rejects.toThrow("Transient storage timeout");

    expect(failJob).not.toHaveBeenCalled();
  });

  it("marks job FAILED via failJob when retries are exhausted", async () => {
    vi.mocked(getJobById)
      .mockResolvedValueOnce({ id: "job-1", status: "PROCESSING" } as any)
      .mockResolvedValueOnce({
        id: "job-1",
        status: "PROCESSING",
        file: { id: "file-1", storageKey: "users/u1/files/f1" },
      } as any);

    vi.mocked(getObject).mockResolvedValueOnce(Buffer.alloc(0));

    await expect(
      processFileJob({
        data: { jobId: "job-1", fileId: "file-1" },
        attemptsMade: 2,
        opts: { attempts: 3 },
      }),
    ).rejects.toThrow("Stored file is empty");

    expect(failJob).toHaveBeenCalledWith("job-1", "Stored file is empty");
  });

  it("fails if the associated file is missing or mismatched", async () => {
    vi.mocked(getJobById)
      .mockResolvedValueOnce({ id: "job-1", status: "PENDING" } as any)
      .mockResolvedValueOnce({
        id: "job-1",
        status: "PROCESSING",
        file: null,
      } as any);

    await expect(
      processFileJob({
        data: { jobId: "job-1", fileId: "file-1" },
        attemptsMade: 0,
        opts: { attempts: 1 },
      }),
    ).rejects.toThrow("File associated with job was not found");

    expect(failJob).toHaveBeenCalledWith(
      "job-1",
      "File associated with job was not found",
    );
  });
});