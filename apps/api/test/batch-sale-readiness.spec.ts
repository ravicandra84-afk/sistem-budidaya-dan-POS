import { Prisma } from "@prisma/client";
import { BatchesService } from "../src/modules/batches/batches.service";
import { PrismaService } from "../src/modules/prisma/prisma.service";
import type { AuthenticatedUser } from "../src/common/auth/jwt-auth.guard";

const batchId = "b1b1b1b1-b1b1-41b1-81b1-b1b1b1b1b1b1";
const actorId = "c3c3c3c3-c3c3-43c3-83c3-c3c3c3c3c3c3";
const idempotencyId = "d4d4d4d4-d4d4-44d4-84d4-d4d4d4d4d4d4";
const idempotencyKey = "e5e5e5e5-e5e5-45e5-85e5-e5e5e5e5e5e5";

function createService(
  status = "active",
  readiness: "BELUM_SIAP" | "SIAP_JUAL" = "BELUM_SIAP",
) {
  const transaction = {
    $queryRaw: jest.fn((strings: TemplateStringsArray) => {
      const sql = strings.join(" ");
      if (sql.includes('INSERT INTO "idempotency_keys"')) {
        return Promise.resolve([{ id: idempotencyId }]);
      }
      if (sql.includes('FROM "batches"')) {
        return Promise.resolve([
          { id: batchId, status, sale_readiness: readiness },
        ]);
      }
      return Promise.resolve([]);
    }),
    $executeRaw: jest.fn().mockResolvedValue(1),
    batch: { update: jest.fn().mockResolvedValue({ id: batchId }) },
    batchSaleReadinessHistory: {
      create: jest.fn().mockResolvedValue({ id: "history-id" }),
    },
    auditLog: { create: jest.fn().mockResolvedValue({ id: "audit-id" }) },
  };
  const prisma = {
    $transaction: jest.fn((operation: (tx: typeof transaction) => unknown) =>
      Promise.resolve(operation(transaction)),
    ),
    idempotencyKey: { findUnique: jest.fn() },
  } as unknown as PrismaService;

  return { service: new BatchesService(prisma), prisma, transaction };
}

const owner: AuthenticatedUser = {
  id: actorId,
  name: "Owner Test",
  email: "owner@example.test",
  role: "Owner",
};
const request = {
  requestId: "request-readiness",
  socket: { remoteAddress: "127.0.0.1" },
} as never;

describe("BatchesService sale readiness", () => {
  it("updates an active batch and atomically appends history and audit", async () => {
    const { service, transaction } = createService();
    const response = await service.setSaleReadiness(
      batchId,
      { sale_readiness: "SIAP_JUAL", note: "Kondisi siap" },
      owner,
      idempotencyKey,
      request,
    );

    expect(transaction.batch.update).toHaveBeenCalledWith({
      where: { id: batchId },
      data: { saleReadiness: "SIAP_JUAL" },
    });
    expect(transaction.batchSaleReadinessHistory.create).toHaveBeenCalledWith({
      data: {
        batchId,
        fromReadiness: "BELUM_SIAP",
        toReadiness: "SIAP_JUAL",
        changedBy: actorId,
        note: "Kondisi siap",
      },
    });
    expect(transaction.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "UPDATE_BATCH_SALE_READINESS",
          actorId,
          entityId: batchId,
        }),
      }),
    );
    expect(response.data).toEqual({
      batch_id: batchId,
      sale_readiness: "SIAP_JUAL",
    });
  });

  it.each(["completed", "voided"])(
    "rejects a %s batch without writing readiness or history",
    async (status) => {
      const { service, transaction } = createService(status);
      await expect(
        service.setSaleReadiness(
          batchId,
          { sale_readiness: "SIAP_JUAL" },
          owner,
          idempotencyKey,
          request,
        ),
      ).rejects.toMatchObject({ status: 422, code: "BATCH_NOT_ACTIVE" });
      expect(transaction.batch.update).not.toHaveBeenCalled();
      expect(
        transaction.batchSaleReadinessHistory.create,
      ).not.toHaveBeenCalled();
    },
  );

  it("rejects a non-UUIDv4 idempotency key before opening a transaction", async () => {
    const { service, prisma } = createService();
    await expect(
      service.setSaleReadiness(
        batchId,
        { sale_readiness: "SIAP_JUAL" },
        owner,
        "not-a-uuid",
        request,
      ),
    ).rejects.toMatchObject({ code: "INVALID_IDEMPOTENCY_KEY" });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe("BatchesService computed remaining stock", () => {
  it("uses calculate_batch_stock for both list and detail responses", async () => {
    const now = new Date("2026-12-07T04:00:00.000Z");
    const batch = {
      id: batchId,
      batchCode: "PFI-BCH-20261207-001",
      status: "active",
      saleReadiness: "SIAP_JUAL",
      createdBy: actorId,
      createdAt: now,
      species: {
        id: actorId,
        speciesCode: "NILA",
        speciesName: "Nila",
      },
      incomingFish: {
        id: idempotencyId,
        entryDate: now,
        quantity: 100,
        purchaseCapital: new Prisma.Decimal("100.00"),
        shippingCapital: new Prisma.Decimal("10.00"),
        weightSamplePer500: null,
        fishSize: "3-5 cm",
        createdAt: now,
        void: null,
      },
      saleReadinessHistories: [],
    };
    const batchModel = {
      count: jest.fn().mockResolvedValue(1),
      findMany: jest.fn().mockResolvedValue([batch]),
      findUnique: jest.fn().mockResolvedValue(batch),
    };
    const queryRaw = jest
      .fn()
      .mockResolvedValueOnce([{ batch_id: batchId, remaining_stock: 42n }])
      .mockResolvedValueOnce([{ batch_id: batchId, remaining_stock: 42n }]);
    const prisma = {
      batch: batchModel,
      $queryRaw: queryRaw,
      $transaction: jest.fn((operations: Promise<unknown>[]) =>
        Promise.all(operations),
      ),
    } as unknown as PrismaService;
    const service = new BatchesService(prisma);

    const list = await service.list({ page: 1, limit: 20 } as never);
    const detail = await service.getById(batchId);

    expect(list.data.items[0]?.batch).toMatchObject({
      current_stock: 42,
      remaining_stock: 42,
    });
    expect(detail.data.batch).toMatchObject({
      current_stock: 42,
      remaining_stock: 42,
    });
    expect(queryRaw).toHaveBeenCalledTimes(2);
    expect(
      queryRaw.mock.calls.every(([query]) =>
        (query as Prisma.Sql).sql.includes('"calculate_batch_stock"'),
      ),
    ).toBe(true);
  });
});
