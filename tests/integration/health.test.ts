import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../../src/app/app";

describe("Health & Diagnostics API", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("GET /health returns 200", async () => {
    const res = await request(app.server).get("/health");
    expect(res.status).toBe(200);
  });

  it("GET /api/v1/health returns 200", async () => {
    const res = await request(app.server).get("/api/v1/health");
    expect(res.status).toBe(200);
  });

  it("GET /api/v1/storage/health verifies read/write/delete", async () => {
    const res = await request(app.server).get("/api/v1/storage/health");
    expect(res.status).toBe(200);
  });
});