import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "../../src/infrastructure/database/prisma"; // adjust to your exact export

describe("Database Idempotency & Concurrency", () => {
  let userId: string;
  let fileId: string;

  beforeAll(async () => {
    const user = await prisma.user.create({
      data: { email: `race-${Date.now()}@streamforge.local`, name: "Race Tester" },
    });
    userId = user.id;

    const file = await prisma.file.create({
      data: {
        userId,
        originalName: "race.txt",
        storageKey: `users/${userId}/files/race-${Date.now()}`,
        mimeType: "text/plain",
        size: BigInt(100),
        status: "PENDING",
      },
    });
    fileId = file.id;
  });

  afterAll(async () => {
    await prisma.user.delete({ where: { id: userId } });
  });

  it("blocks two concurrent PENDING jobs for the same fileId via partial unique index", async () => {
    const results = await Promise.allSettled([
      prisma.job.create({ data: { fileId, type: "FILE_PROCESSING", status: "PENDING" } }),
      prisma.job.create({ data: { fileId, type: "FILE_PROCESSING", status: "PENDING" } }),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1); // Prisma P2002 unique constraint violation
  });
});