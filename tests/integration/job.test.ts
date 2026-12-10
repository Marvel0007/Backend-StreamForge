import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../../src/app/app";
import { prisma } from "../../src/infrastructure/database/prisma";

describe("Jobs & Queue Controls API", () => {
  let app: FastifyInstance;
  let userId: string;
  let fileId: string;
  let jobId: string;

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();

    const user = await prisma.user.create({
      data: { email: `jobs-${Date.now()}@streamforge.local`, name: "Jobs Tester" },
    });
    userId = user.id;

    // Upload a file via API so both DB record and BullMQ job exist
    const upload = await request(app.server)
      .post("/api/v1/files/upload")
      .field("userId", userId)
      .attach("file", Buffer.from("job lifecycle payload"), {
        filename: "lifecycle.txt",
        contentType: "text/plain",
      });

    fileId = upload.body.id;
    const jobs = await prisma.job.findMany({ where: { fileId } });
    jobId = jobs[0].id;
  });

  afterAll(async () => {
    await request(app.server).post("/api/v1/jobs/queue/resume"); // leave queue unpaused
    await prisma.user.delete({ where: { id: userId } });
    await app.close();
  });

  it("GET /api/v1/jobs/:id returns job details", async () => {
    const res = await request(app.server).get(`/api/v1/jobs/${jobId}`);
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(jobId);
  });

  it("GET /api/v1/jobs/:id returns 404 for unknown job", async () => {
    const res = await request(app.server).get("/api/v1/jobs/nonexistent-id");
    expect(res.status).toBe(404);
  });

  it("GET /api/v1/jobs/file/:fileId returns jobs for the file", async () => {
    const res = await request(app.server).get(`/api/v1/jobs/file/${fileId}`);
    expect(res.status).toBe(200);
  });

  it("PATCH /api/v1/jobs/:id/status enforces FSM transitions", async () => {
    // Valid: PENDING -> PROCESSING -> FAILED
    const toProcessing = await request(app.server)
      .patch(`/api/v1/jobs/${jobId}/status`)
      .send({ status: "PROCESSING" });
    expect(toProcessing.status).toBe(200);

    // Invalid: PROCESSING -> PENDING (should be rejected by FSM + error handler)
    const invalid = await request(app.server)
      .patch(`/api/v1/jobs/${jobId}/status`)
      .send({ status: "PENDING" });
    expect(invalid.status).toBeGreaterThanOrEqual(400);

    // Move to FAILED so retry can be tested next
    const toFailed = await request(app.server)
      .patch(`/api/v1/jobs/${jobId}/status`)
      .send({ status: "FAILED" });
    expect(toFailed.status).toBe(200);
  });

  it("POST /api/v1/jobs/:id/retry re-queues a FAILED job", async () => {
    const res = await request(app.server).post(`/api/v1/jobs/${jobId}/retry`);
    expect(res.status).toBe(200);
  });

  it("POST /api/v1/jobs/:id/cancel cancels a PENDING job", async () => {
    const res = await request(app.server).post(`/api/v1/jobs/${jobId}/cancel`);
    expect(res.status).toBe(200);
  });

  it("Queue pause, status, resume, and stats endpoints work end-to-end", async () => {
    const pause = await request(app.server).post("/api/v1/jobs/queue/pause");
    expect(pause.status).toBe(200);

    const statusPaused = await request(app.server).get("/api/v1/jobs/queue/status");
    expect(statusPaused.status).toBe(200);

    const resume = await request(app.server).post("/api/v1/jobs/queue/resume");
    expect(resume.status).toBe(200);

    const stats = await request(app.server).get("/api/v1/jobs/queue/stats");
    expect(stats.status).toBe(200);
  });
});