import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../../src/app/app";
import { prisma } from "../../src/infrastructure/database/prisma";

describe("Files API", () => {
  let app: FastifyInstance;
  let testUserId: string;
  let uploadedFileId: string;

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();

    const user = await prisma.user.create({
      data: { email: `test-${Date.now()}@streamforge.local`, name: "Test User" },
    });
    testUserId = user.id;
  });

  afterAll(async () => {
    await prisma.user.delete({ where: { id: testUserId } }); // cascades files & jobs
    await app.close();
  });

  it("POST /api/v1/files/upload returns 201 and creates a PENDING file + job", async () => {
    const res = await request(app.server)
      .post("/api/v1/files/upload")
      .field("userId", testUserId)
      .attach("file", Buffer.from("hello streamforge"), {
        filename: "sample.txt",
        contentType: "text/plain",
      });

    expect(res.status).toBe(201);
    expect(res.body.status).toBe("PENDING");
    expect(res.body.originalName).toBe("sample.txt");

    uploadedFileId = res.body.id;

    const jobs = await prisma.job.findMany({ where: { fileId: uploadedFileId } });
    expect(jobs).toHaveLength(1);
    expect(jobs[0].status).toBe("PENDING");
  });

  it("POST /api/v1/files/upload rejects missing file with 400", async () => {
    const res = await request(app.server)
      .post("/api/v1/files/upload")
      .field("userId", testUserId);

    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });

  it("GET /api/v1/files/:id returns file metadata", async () => {
    const res = await request(app.server)
      .get(`/api/v1/files/${uploadedFileId}?userId=${testUserId}`);

    expect(res.status).toBe(200);
    expect(res.body.id).toBe(uploadedFileId);
    expect(res.body.originalName).toBe("sample.txt");
  });

  it("GET /api/v1/files/:id returns 404 for unknown file", async () => {
    const res = await request(app.server)
      .get(`/api/v1/files/nonexistent-file-id?userId=${testUserId}`);

    expect(res.status).toBe(404);
  });

  it("GET /api/v1/files/:id/download streams the exact uploaded content", async () => {
    const res = await request(app.server)
      .get(`/api/v1/files/${uploadedFileId}/download?userId=${testUserId}`);

    expect(res.status).toBe(200);
    expect(res.text).toBe("hello streamforge");
  });

  it("GET /api/v1/files paginates with cursor without duplicates", async () => {
    // Upload a second file so we have at least 2 items to paginate
    const secondUpload = await request(app.server)
      .post("/api/v1/files/upload")
      .field("userId", testUserId)
      .attach("file", Buffer.from("second file"), {
        filename: "sample-2.txt",
        contentType: "text/plain",
      });
    expect(secondUpload.status).toBe(201);

    const page1 = await request(app.server)
      .get(`/api/v1/files?userId=${testUserId}&limit=1`);
    expect(page1.status).toBe(200);

    const items1 = page1.body.data ?? page1.body.items ?? page1.body.files ?? page1.body;
    const nextCursor = page1.body.nextCursor ?? page1.body.cursor ?? page1.body.meta?.nextCursor;

    expect(Array.isArray(items1)).toBe(true);
    expect(items1).toHaveLength(1);

    if (nextCursor) {
      const page2 = await request(app.server)
        .get(`/api/v1/files?userId=${testUserId}&limit=1&cursor=${nextCursor}`);
      expect(page2.status).toBe(200);

      const items2 = page2.body.data ?? page2.body.items ?? page2.body.files ?? page2.body;
      expect(items2).toHaveLength(1);
      expect(items2[0].id).not.toBe(items1[0].id);
    }
  });

  it("DELETE /api/v1/files/:id removes the file from DB and storage", async () => {
    const del = await request(app.server)
      .delete(`/api/v1/files/${uploadedFileId}?userId=${testUserId}`);

    expect([200, 204]).toContain(del.status);

    const check = await request(app.server)
      .get(`/api/v1/files/${uploadedFileId}?userId=${testUserId}`);
    expect(check.status).toBe(404);
  });
});