import { Prisma } from "@prisma/client";
import { PosService } from "../src/modules/pos/pos.service";
import { PosCatalogService } from "../src/modules/pos/pos-catalog.service";
import { PrismaService } from "../src/modules/prisma/prisma.service";
import { ApiExceptionFilter } from "../src/common/http/api-exception.filter";
import type { ArgumentsHost } from "@nestjs/common";
import type { AuthenticatedUser } from "../src/common/auth/jwt-auth.guard";

const saleId = "a1a1a1a1-a1a1-41a1-81a1-a1a1a1a1a1a1";
const batchId = "b2b2b2b2-b2b2-42b2-82b2-b2b2b2b2b2b2";
const actorId = "c3c3c3c3-c3c3-43c3-83c3-c3c3c3c3c3c3";

function createSaleRecord(voided = false) {
  return {
    id: saleId,
    saleCode: "PFI-SAL-20261120-001",
    createdAt: new Date("2026-11-20T03:00:00.000Z"),
    createdBy: actorId,
    batchId,
    quantity: 2,
    unitPrice: 1250n,
    totalPrice: 2500,
    paymentMethod: "cash",
    cashReceived: 3000n,
    changeAmount: 500n,
    batch: {
      batchCode: "PFI-BCH-20261120-001",
      species: {
        id: actorId,
        speciesCode: "TEST-FISH",
        speciesName: "Test Fish",
      },
      incomingFish: { fishSize: "3-5 cm" },
    },
    creator: { id: actorId, name: "POS Tester" },
    void: voided
      ? {
          voidedAt: new Date("2026-11-20T04:00:00.000Z"),
          actor: { id: actorId, name: "POS Tester" },
        }
      : null,
  };
}

function createService() {
  const fishSale = {
    count: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
  };
  const fishSalePrice = {
    count: jest.fn(),
    findMany: jest.fn(),
  };
  const product = {
    count: jest.fn(),
    findMany: jest.fn(),
  };
  const fishSpecies = { findMany: jest.fn() };
  const transaction = jest
    .fn()
    .mockImplementation((operations: Promise<unknown>[]) =>
      Promise.all(operations),
    );
  const queryRaw = jest.fn();
  const prisma = {
    fishSale,
    fishSalePrice,
    product,
    fishSpecies,
    $queryRaw: queryRaw,
    $transaction: transaction,
  } as unknown as PrismaService;

  return {
    service: new PosService(prisma),
    fishSale,
    fishSalePrice,
    product,
    fishSpecies,
    queryRaw,
    transaction,
  };
}

function sqlText(query: unknown): string {
  if (Array.isArray(query) && query.every((part) => typeof part === "string")) {
    return query.join("");
  }
  return (query as { sql?: string } | null)?.sql ?? "";
}

function createMultiItemSaleService() {
  const productRows = [
    {
      id: "a1a1a1a1-a1a1-41a1-81a1-a1a1a1a1a1a1",
      sku: "FISH-NILA-35",
      name: "Nila",
      tracking_mode: "BATCH_TRACKED" as const,
      species: "Nila",
      size_label: "3-5 cm",
      variant_label: null,
      unit: "ekor",
      unit_price: new Prisma.Decimal(100),
      stock_quantity: null,
      is_active: true,
      category_is_active: true,
    },
    {
      id: "b2b2b2b2-b2b2-42b2-82b2-b2b2b2b2b2b2",
      sku: "FEED-001",
      name: "Pakan",
      tracking_mode: "NON_BATCH" as const,
      species: null,
      size_label: null,
      variant_label: null,
      unit: "kg",
      unit_price: new Prisma.Decimal("2.00"),
      stock_quantity: new Prisma.Decimal("10.00"),
      is_active: true,
      category_is_active: true,
    },
  ];
  const batchRows = [
    {
      id: "c3c3c3c3-c3c3-43c3-83c3-c3c3c3c3c3c3",
      batch_code: "PFI-BCH-20261207-001",
      status: "active",
      sale_readiness: "SIAP_JUAL",
      species_id: actorId,
      species_name: "Nila",
      fish_size: "3-5 cm",
      current_stock: 10n,
    },
  ];
  const queryRaw = jest.fn((query: unknown) => {
    const sql =
      Array.isArray(query) && query.every((part) => typeof part === "string")
        ? query.join("")
        : ((query as { sql?: string } | null)?.sql ?? "");
    if (sql.includes('INSERT INTO "idempotency_keys"')) {
      return Promise.resolve([{ id: "d4d4d4d4-d4d4-44d4-84d4-d4d4d4d4d4d4" }]);
    }
    if (sql.includes('FROM "products" AS "product"')) {
      return Promise.resolve(productRows);
    }
    if (sql.includes('FROM "batches" AS "batch"')) {
      return Promise.resolve(batchRows);
    }
    if (sql.includes('UPDATE "sale_daily_sequences"')) {
      return Promise.resolve([{ last_number: 2n }]);
    }
    return Promise.resolve([]);
  });
  const saleCreate = jest.fn(({ data }: { data: Record<string, unknown> }) =>
    Promise.resolve({
      id: data.id,
      saleCode: data.saleCode,
      createdAt: new Date("2026-12-07T04:00:00.000Z"),
    }),
  );
  const transactionContext = {
    $queryRaw: queryRaw,
    $executeRaw: jest.fn().mockResolvedValue(1),
    fishSale: { create: saleCreate },
    auditLog: { create: jest.fn().mockResolvedValue({ id: "audit-id" }) },
  };
  const prisma = {
    $transaction: jest.fn(
      (operation: (tx: typeof transactionContext) => unknown) =>
        Promise.resolve(operation(transactionContext)),
    ),
  } as unknown as PrismaService;

  return {
    service: new PosService(prisma),
    queryRaw,
    saleCreate,
    transactionContext,
  };
}

describe("PosService multi-item checkout", () => {
  it("stores batch and non-batch lines in one checkout group and audits each row", async () => {
    const { service, saleCreate, transactionContext } =
      createMultiItemSaleService();
    const response = await service.createSale(
      {
        id: actorId,
        name: "POS Tester",
        email: "tester@example.test",
        role: "Kasir",
      },
      {
        items: [
          {
            product_id: "a1a1a1a1-a1a1-41a1-81a1-a1a1a1a1a1a1",
            expected_unit_price: 100,
            batch_allocations: [
              {
                batch_id: "c3c3c3c3-c3c3-43c3-83c3-c3c3c3c3c3c3",
                quantity: 2,
              },
            ],
          },
          {
            product_id: "b2b2b2b2-b2b2-42b2-82b2-b2b2b2b2b2b2",
            expected_unit_price: 2,
            quantity: 1.25,
          },
        ],
        payment_method: "cash",
        cash_received: 250,
      },
      "e5e5e5e5-e5e5-45e5-85e5-e5e5e5e5e5e5",
      {
        requestId: "request-cart",
        socket: { remoteAddress: "127.0.0.1" },
      } as never,
    );

    const responseData = response.data as {
      sale: {
        checkout_group_id: string;
        items: unknown[];
        grand_total: number;
        change_due: number;
      };
      receipt: Record<string, unknown>;
    };
    const checkoutGroupId = responseData.sale.checkout_group_id;
    expect(responseData.sale.items).toHaveLength(2);
    expect(responseData.sale.grand_total).toBe(202.5);
    expect(responseData.sale.change_due).toBe(47.5);
    expect(responseData.receipt).toMatchObject({
      checkout_group_id: checkoutGroupId,
      grand_total: 202.5,
      items: expect.any(Array),
    });
    expect(saleCreate).toHaveBeenCalledTimes(2);
    expect(
      saleCreate.mock.calls.map(([input]) => input.data.checkoutGroupId),
    ).toEqual([checkoutGroupId, checkoutGroupId]);
    expect(transactionContext.auditLog.create).toHaveBeenCalledTimes(2);
  });
});

describe("PosService checkout group VOID", () => {
  it("voids every sale row in the group and writes an audit for each row", async () => {
    const checkoutGroupId = "a1a1a1a1-a1a1-41a1-81a1-a1a1a1a1a1a1";
    const secondSaleId = "b2b2b2b2-b2b2-42b2-82b2-b2b2b2b2b2b2";
    const productIds = [
      "c3c3c3c3-c3c3-43c3-83c3-c3c3c3c3c3c3",
      "d4d4d4d4-d4d4-44d4-84d4-d4d4d4d4d4d4",
    ];
    const sales = [
      { id: checkoutGroupId, batch_id: null, product_id: productIds[0] },
      { id: secondSaleId, batch_id: null, product_id: productIds[1] },
    ];
    const rawQueries = jest.fn((query: unknown) => {
      const sql =
        Array.isArray(query) && query.every((part) => typeof part === "string")
          ? query.join("")
          : ((query as { sql?: string } | null)?.sql ?? "");
      if (sql.includes('INSERT INTO "idempotency_keys"')) {
        return Promise.resolve([
          { id: "e5e5e5e5-e5e5-45e5-85e5-e5e5e5e5e5e5" },
        ]);
      }
      if (sql.includes('FROM "fish_sales"') && sql.includes('WHERE "id" =')) {
        return Promise.resolve([
          {
            id: checkoutGroupId,
            batch_id: null,
            product_id: productIds[0],
            checkout_group_id: checkoutGroupId,
          },
        ]);
      }
      if (
        sql.includes('FROM "fish_sales"') &&
        sql.includes('"checkout_group_id"')
      ) {
        return Promise.resolve(sales);
      }
      if (sql.includes('FROM "products"')) {
        const id = (query as { values?: unknown[] }).values?.[0];
        return Promise.resolve([{ id }]);
      }
      if (sql.includes("lock_fish_sale_for_update")) {
        return Promise.resolve([{ sale_id: sales[0]?.id, batch_id: null }]);
      }
      if (sql.includes('FROM "fish_sale_voids"')) return Promise.resolve([]);
      return Promise.resolve([]);
    });
    const transactionContext = {
      $queryRaw: rawQueries,
      $executeRaw: jest.fn().mockResolvedValue(1),
      fishSaleVoid: {
        create: jest.fn().mockResolvedValue({
          voidedAt: new Date("2026-12-07T04:30:00.000Z"),
        }),
      },
      auditLog: { create: jest.fn().mockResolvedValue({ id: "audit-id" }) },
    };
    const prisma = {
      $transaction: jest.fn(
        (operation: (tx: typeof transactionContext) => unknown) =>
          Promise.resolve(operation(transactionContext)),
      ),
    } as unknown as PrismaService;
    const service = new PosService(prisma);

    const response = await service.voidSale(
      checkoutGroupId,
      {} as never,
      {
        id: actorId,
        name: "POS Tester",
        email: "tester@example.test",
        role: "Kasir",
      },
      "f6f6f6f6-f6f6-46f6-86f6-f6f6f6f6f6f6",
      {
        requestId: "request-group-void",
        socket: { remoteAddress: "127.0.0.1" },
      } as never,
    );

    expect(response.data).toMatchObject({
      sale_id: checkoutGroupId,
      voided_sale_ids: [checkoutGroupId, secondSaleId],
      status: "voided",
    });
    expect(transactionContext.fishSaleVoid.create).toHaveBeenCalledTimes(2);
    expect(transactionContext.auditLog.create).toHaveBeenCalledTimes(2);
  });
});

describe("PosService sales queries", () => {
  it("applies inclusive date/status filters, stable ordering, and derived VOID status", async () => {
    const { service, fishSale, queryRaw } = createService();
    fishSale.findMany.mockResolvedValue([createSaleRecord(true)]);
    queryRaw
      .mockResolvedValueOnce([{ total_items: 1n }])
      .mockResolvedValueOnce([
        {
          group_id: saleId,
          created_at: new Date("2026-11-20T03:00:00.000Z"),
          sale_ids: [saleId],
          has_checkout_group: false,
          total_items: 1n,
        },
      ]);
    const startDate = "2026-11-20T02:00:00.000Z";
    const endDate = "2026-11-20T05:00:00.000Z";

    const response = await service.listSales(
      {
        page: 2,
        limit: 5,
        startDate,
        endDate,
        status: "voided",
      },
      "request-sales",
    );

    expect(queryRaw).toHaveBeenCalledTimes(2);
    expect(queryRaw.mock.calls[0]![0].join("")).toContain(
      '"sale"."created_at" >=',
    );
    expect(queryRaw.mock.calls[1]![0].join("")).toContain(
      '"sale_void"."sale_id"',
    );
    expect(fishSale.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: [saleId] } } }),
    );
    expect(response.data.items[0]).toMatchObject({
      id: saleId,
      status: "voided",
      voided_by: { id: actorId, name: "POS Tester" },
    });
    expect(response.meta).toEqual({ request_id: "request-sales" });
  });

  it("returns the derived status for sale detail and reports missing sales", async () => {
    const { service, fishSale, queryRaw } = createService();
    fishSale.findUnique
      .mockResolvedValueOnce(createSaleRecord())
      .mockResolvedValueOnce(null);
    queryRaw.mockResolvedValueOnce([{ checkout_group_id: null }]);

    const detail = await service.getSale(saleId, "request-sale-detail");
    expect(detail.data).toMatchObject({ id: saleId, status: "active" });
    expect(detail.meta).toEqual({ request_id: "request-sale-detail" });
    await expect(
      service.getSale(saleId, "request-missing-sale"),
    ).rejects.toMatchObject({
      code: "SALE_NOT_FOUND",
    });
  });

  it("rejects VOID without a UUIDv4 idempotency key before opening a transaction", async () => {
    const { service, transaction } = createService();
    const actor = {
      id: actorId,
      name: "POS Tester",
      email: "tester@example.test",
      role: "Kasir",
    } as const;
    const request = {
      requestId: "request-1",
      socket: { remoteAddress: "127.0.0.1" },
    } as const;

    await expect(
      service.voidSale(
        saleId,
        {} as never,
        actor,
        "not-a-uuid",
        request as never,
      ),
    ).rejects.toMatchObject({ code: "INVALID_IDEMPOTENCY_KEY" });
    expect(transaction).not.toHaveBeenCalled();
  });
});

describe("PosService price catalog", () => {
  it("paginates legacy price responses from active batch-tracked products", async () => {
    const { service, product, fishSpecies } = createService();
    const createdAt = new Date("2026-11-20T03:00:00.000Z");
    const updatedAt = new Date("2026-11-20T04:00:00.000Z");
    product.count.mockResolvedValue(11);
    product.findMany.mockResolvedValue([
      {
        id: saleId,
        sku: "FISH-TEST-FISH-3-5-CM",
        name: "Test Fish 3-5 cm",
        species: "Test Fish",
        sizeLabel: "3-5 cm",
        unitPrice: { toNumber: () => 2500 },
        createdAt,
        updatedAt,
        trackingMode: "BATCH_TRACKED",
        category: { isActive: true },
      },
    ]);
    fishSpecies.findMany.mockResolvedValue([
      { id: actorId, speciesCode: "TEST-FISH", speciesName: "Test Fish" },
    ]);

    const response = await service.listPrices(
      { page: 2, limit: 5 },
      "request-prices",
    );

    expect(product.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          trackingMode: "BATCH_TRACKED",
          isActive: true,
          category: { isActive: true },
        },
        include: { category: true },
        skip: 5,
        take: 5,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      }),
    );
    expect(response.data.pagination).toEqual({
      page: 2,
      limit: 5,
      totalItems: 11,
      totalPages: 3,
    });
    expect(response.data.items[0]).toMatchObject({
      id: saleId,
      species_id: actorId,
      species_code: "TEST-FISH",
      species_name: "Test Fish",
      fish_size: "3-5 cm",
      price_per_fish: 2500,
      created_at: createdAt.toISOString(),
      updated_at: updatedAt.toISOString(),
      updated_by: null,
    });
    expect(response.meta).toEqual({ request_id: "request-prices" });
  });

  it("rejects out-of-range legacy prices before opening a database transaction", async () => {
    const prisma = {
      $transaction: jest.fn(),
      $queryRaw: jest.fn(),
    } as unknown as PrismaService;
    const service = new PosCatalogService(prisma);
    const actor: AuthenticatedUser = {
      id: actorId,
      name: "POS Tester",
      email: "tester@example.test",
      role: "Owner",
    };
    const request = {
      requestId: "request-price",
      socket: { remoteAddress: "127.0.0.1" },
    } as never;

    await expect(
      service.createLegacyPrice(
        actor,
        {
          species_id: actorId,
          fish_size: "3-5 cm",
          price_per_fish: 10_000_001,
        },
        "d4d4d4d4-d4d4-44d4-84d4-d4d4d4d4d4d4",
        request,
      ),
    ).rejects.toMatchObject({ code: "PRICE_OUT_OF_RANGE" });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe("PosService POS batches", () => {
  const batchRow = {
    batch_id: batchId,
    batch_code: "PFI-BCH-20261120-001",
    status: "active",
    sale_readiness: "SIAP_JUAL",
    species_id: actorId,
    species_code: "TEST-FISH",
    species_name: "Test Fish",
    fish_size: "3-5 cm",
    current_stock: 75n,
    unit_price: 2500n,
  };

  it("filters by active positive computed stock and maps nullable price", async () => {
    const { service, queryRaw } = createService();
    queryRaw
      .mockResolvedValueOnce([{ total_items: 2n }])
      .mockResolvedValueOnce([
        batchRow,
        { ...batchRow, batch_id: saleId, current_stock: 10n, unit_price: null },
      ]);

    const response = await service.listPosBatches(
      { page: 1, limit: 20 },
      "request-pos-batches",
    );

    const sql = queryRaw.mock.calls.map(([parts]) => parts.join(""));
    expect(sql[0]).toContain('"calculate_batch_stock"');
    expect(sql[1]).toContain('"batch"."status" = \'active\'');
    expect(sql[1]).toContain('"calculate_batch_stock"("batch"."id") > 0');
    expect(sql[1]).toContain('"batch"."created_at" DESC, "batch"."id" DESC');
    expect(response.data.pagination).toMatchObject({
      page: 1,
      limit: 20,
      totalItems: 2,
      totalPages: 1,
    });
    expect(response.data.items).toEqual([
      {
        batch: {
          id: batchId,
          batch_code: "PFI-BCH-20261120-001",
          status: "active",
          sale_readiness: "SIAP_JUAL",
          current_stock: 75,
        },
        species: {
          id: actorId,
          species_code: "TEST-FISH",
          species_name: "Test Fish",
        },
        fish_size: "3-5 cm",
        unit_price: 2500,
      },
      {
        batch: {
          id: saleId,
          batch_code: "PFI-BCH-20261120-001",
          status: "active",
          sale_readiness: "SIAP_JUAL",
          current_stock: 10,
        },
        species: {
          id: actorId,
          species_code: "TEST-FISH",
          species_name: "Test Fish",
        },
        fish_size: "3-5 cm",
        unit_price: null,
      },
    ]);
    expect(response.meta).toEqual({ request_id: "request-pos-batches" });
  });

  it("refreshes batch stock and reports missing, inactive, or empty batches", async () => {
    const { service, queryRaw } = createService();
    queryRaw
      .mockResolvedValueOnce([batchRow])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ ...batchRow, status: "completed" }])
      .mockResolvedValueOnce([{ ...batchRow, current_stock: 0n }]);

    const detail = await service.getPosBatch(batchId, "request-pos-batch");
    expect(detail.data).toMatchObject({
      batch: { id: batchId, status: "active", current_stock: 75 },
      unit_price: 2500,
    });
    expect(detail.meta).toEqual({ request_id: "request-pos-batch" });
    await expect(
      service.getPosBatch(saleId, "request-missing-batch"),
    ).rejects.toMatchObject({
      code: "BATCH_NOT_FOUND",
    });
    await expect(
      service.getPosBatch(saleId, "request-inactive-batch"),
    ).rejects.toMatchObject({
      code: "BATCH_NOT_ACTIVE",
    });
    await expect(
      service.getPosBatch(saleId, "request-empty-batch"),
    ).rejects.toMatchObject({
      code: "INSUFFICIENT_STOCK",
      details: { available_quantity: 0 },
    });
  });
});

describe("PosService receipt access", () => {
  const creator: AuthenticatedUser = {
    id: actorId,
    name: "POS Tester",
    email: "tester@example.test",
    role: "Kasir",
  };

  it("returns exactly nine receipt fields for the active sale creator", async () => {
    const { service, fishSale, queryRaw } = createService();
    fishSale.findUnique.mockResolvedValue(createSaleRecord());
    queryRaw.mockResolvedValueOnce([{ checkout_group_id: null }]);

    const response = await service.getReceipt(
      saleId,
      creator,
      "request-receipt",
    );

    expect(Object.keys(response.data)).toEqual([
      "company_name",
      "transaction_date_time",
      "species_name",
      "fish_size",
      "quantity",
      "unit",
      "unit_price",
      "total_payment",
      "payment_method",
      "cashier_name",
    ]);
    expect(response.data).toEqual({
      company_name: "PT. Pisciculture Farm Indonesia",
      transaction_date_time: "20/11/2026, 10.00.00 WIB",
      species_name: "Test Fish",
      fish_size: "3-5 cm",
      quantity: 2,
      unit: "",
      unit_price: 1250,
      total_payment: 2500,
      payment_method: "cash",
      cashier_name: "POS Tester",
    });
    expect(response.meta).toEqual({ request_id: "request-receipt" });
  });

  it("denies another actor and blocks receipts for VOID sales", async () => {
    const { service, fishSale, queryRaw } = createService();
    fishSale.findUnique
      .mockResolvedValueOnce(createSaleRecord())
      .mockResolvedValueOnce(createSaleRecord(true));
    queryRaw
      .mockResolvedValueOnce([{ checkout_group_id: null }])
      .mockResolvedValueOnce([{ checkout_group_id: null }]);

    await expect(
      service.getReceipt(saleId, { ...creator, id: batchId }, "request-denied"),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      service.getReceipt(saleId, creator, "request-void-receipt"),
    ).rejects.toMatchObject({
      code: "RECEIPT_NOT_AVAILABLE",
    });
  });
});

describe("PosCatalogService sellable catalog", () => {
  it("blocks category archival while active products remain", async () => {
    const category = {
      id: batchId,
      name: "Benih",
      code: "BENIH",
      requiresBatch: true,
      isActive: true,
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
      updatedAt: new Date("2026-12-01T00:00:00.000Z"),
    };
    const rawQueries = jest.fn((query: unknown) => {
      const sql = sqlText(query);
      if (sql.includes('INSERT INTO "idempotency_keys"')) {
        return Promise.resolve([{ id: saleId }]);
      }
      if (
        sql.includes('FROM "product_categories"') &&
        sql.includes("FOR UPDATE")
      ) {
        return Promise.resolve([{ id: batchId }]);
      }
      return Promise.resolve([]);
    });
    const transaction = {
      $queryRaw: rawQueries,
      $executeRaw: jest.fn().mockResolvedValue(1),
      productCategory: {
        findUnique: jest.fn().mockResolvedValue(category),
        update: jest.fn(),
      },
      product: { count: jest.fn().mockResolvedValue(2) },
      auditLog: { create: jest.fn() },
    };
    const prisma = {
      $transaction: jest.fn((operation: (tx: typeof transaction) => unknown) =>
        Promise.resolve(operation(transaction)),
      ),
    } as unknown as PrismaService;

    await expect(
      new PosCatalogService(prisma).updateCategory(
        batchId,
        {
          id: actorId,
          name: "Owner Test",
          email: "owner@example.test",
          role: "Owner",
        },
        { is_active: false },
        "d4d4d4d4-d4d4-44d4-84d4-d4d4d4d4d4d4",
        {
          requestId: "request-category-archive",
          socket: { remoteAddress: "127.0.0.1" },
        } as never,
      ),
    ).rejects.toMatchObject({
      status: 400,
      code: "CATEGORY_HAS_ACTIVE_PRODUCTS",
    });
    expect(transaction.productCategory.update).not.toHaveBeenCalled();
  });

  it("rejects product creation and reactivation in an inactive category", async () => {
    const inactiveCategoryRow = {
      id: batchId,
      is_active: false,
      requires_batch: false,
    };
    const createQueries = jest.fn((query: unknown) => {
      const sql = sqlText(query);
      if (sql.includes('INSERT INTO "idempotency_keys"')) {
        return Promise.resolve([{ id: saleId }]);
      }
      if (
        sql.includes('FROM "product_categories"') &&
        sql.includes("FOR UPDATE")
      ) {
        return Promise.resolve([inactiveCategoryRow]);
      }
      return Promise.resolve([]);
    });
    const createTransaction = {
      $queryRaw: createQueries,
      $executeRaw: jest.fn().mockResolvedValue(1),
      product: { create: jest.fn() },
      productCategory: { findUnique: jest.fn() },
      auditLog: { create: jest.fn() },
    };
    const createPrisma = {
      $transaction: jest.fn(
        (operation: (tx: typeof createTransaction) => unknown) =>
          Promise.resolve(operation(createTransaction)),
      ),
    } as unknown as PrismaService;
    const actor: AuthenticatedUser = {
      id: actorId,
      name: "Owner Test",
      email: "owner@example.test",
      role: "Owner",
    };
    const request = {
      requestId: "request-inactive-category",
      socket: { remoteAddress: "127.0.0.1" },
    } as never;

    await expect(
      new PosCatalogService(createPrisma).createProduct(
        actor,
        {
          category_id: batchId,
          sku: "PCK-001",
          name: "Pakan",
          tracking_mode: "NON_BATCH",
          species: null,
          size_label: null,
          variant_label: null,
          unit: "kg",
          unit_price: 100,
          stock_quantity: 5,
        },
        "e5e5e5e5-e5e5-45e5-85e5-e5e5e5e5e5e5",
        request,
      ),
    ).rejects.toMatchObject({ status: 400, code: "CATEGORY_INACTIVE" });
    expect(createTransaction.product.create).not.toHaveBeenCalled();

    const currentProduct = {
      id: saleId,
      categoryId: batchId,
      sku: "PCK-001",
      name: "Pakan",
      trackingMode: "NON_BATCH",
      species: null,
      sizeLabel: null,
      variantLabel: null,
      unit: "kg",
      unitPrice: new Prisma.Decimal(100),
      stockQuantity: new Prisma.Decimal(5),
      isActive: false,
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
      updatedAt: new Date("2026-12-01T00:00:00.000Z"),
      category: {
        id: batchId,
        name: "Arsip",
        code: "ARSIP",
        requiresBatch: false,
        isActive: false,
        createdAt: new Date("2026-12-01T00:00:00.000Z"),
        updatedAt: new Date("2026-12-01T00:00:00.000Z"),
      },
    };
    const updateQueries = jest.fn((query: unknown) => {
      const sql = sqlText(query);
      if (sql.includes('INSERT INTO "idempotency_keys"')) {
        return Promise.resolve([
          { id: "f6f6f6f6-f6f6-46f6-86f6-f6f6f6f6f6f6" },
        ]);
      }
      if (sql.includes('FROM "products"') && sql.includes("FOR UPDATE")) {
        return Promise.resolve([{ id: saleId }]);
      }
      if (
        sql.includes('FROM "product_categories"') &&
        sql.includes("FOR UPDATE")
      ) {
        return Promise.resolve([inactiveCategoryRow]);
      }
      return Promise.resolve([]);
    });
    const updateTransaction = {
      $queryRaw: updateQueries,
      $executeRaw: jest.fn().mockResolvedValue(1),
      product: {
        findUnique: jest.fn().mockResolvedValue(currentProduct),
        update: jest.fn(),
      },
      productCategory: { findUnique: jest.fn() },
      auditLog: { create: jest.fn() },
    };
    const updatePrisma = {
      $transaction: jest.fn(
        (operation: (tx: typeof updateTransaction) => unknown) =>
          Promise.resolve(operation(updateTransaction)),
      ),
    } as unknown as PrismaService;
    await expect(
      new PosCatalogService(updatePrisma).updateProduct(
        saleId,
        actor,
        { is_active: true },
        "a7a7a7a7-a7a7-47a7-87a7-a7a7a7a7a7a7",
        request,
      ),
    ).rejects.toMatchObject({ status: 400, code: "CATEGORY_INACTIVE" });
    expect(updateTransaction.product.update).not.toHaveBeenCalled();
  });

  it("generates a bounded SKU when blank and skips collisions with archived rows", async () => {
    let skuLookups = 0;
    const rawQueries = jest.fn((query: unknown) => {
      const sql = sqlText(query);
      if (sql.includes('INSERT INTO "idempotency_keys"')) {
        return Promise.resolve([{ id: saleId }]);
      }
      if (
        sql.includes('FROM "product_categories"') &&
        sql.includes("FOR UPDATE")
      ) {
        return Promise.resolve([
          { id: batchId, is_active: true, requires_batch: false },
        ]);
      }
      if (sql.includes("SELECT EXISTS")) {
        skuLookups += 1;
        return Promise.resolve([{ taken: skuLookups === 1 }]);
      }
      return Promise.resolve([]);
    });
    const now = new Date("2026-12-08T00:00:00.000Z");
    const transaction = {
      $queryRaw: rawQueries,
      $executeRaw: jest.fn().mockResolvedValue(1),
      productCategory: { findUnique: jest.fn() },
      product: {
        create: jest.fn(({ data }: { data: Record<string, unknown> }) =>
          Promise.resolve({
            id: saleId,
            ...data,
            unitPrice: data.unitPrice,
            stockQuantity: data.stockQuantity,
            createdAt: now,
            updatedAt: now,
            category: {
              id: batchId,
              name: "Barang Umum",
              code: "UMUM",
              requiresBatch: false,
              isActive: true,
              createdAt: now,
              updatedAt: now,
            },
          }),
        ),
      },
      auditLog: { create: jest.fn().mockResolvedValue({ id: "audit-id" }) },
    };
    const prisma = {
      $transaction: jest.fn((operation: (tx: typeof transaction) => unknown) =>
        Promise.resolve(operation(transaction)),
      ),
    } as unknown as PrismaService;
    const service = new PosCatalogService(prisma);
    const actor: AuthenticatedUser = {
      id: actorId,
      name: "Owner Test",
      email: "owner@example.test",
      role: "Owner",
    };

    const response = await service.createProduct(
      actor,
      {
        category_id: batchId,
        name: "Pakan Apung Premium untuk Kolam Pembesaran yang Panjang",
        tracking_mode: "NON_BATCH",
        species: null,
        size_label: null,
        variant_label: null,
        unit: "kg",
        unit_price: 1250,
        stock_quantity: 10,
      } as never,
      "d4d4d4d4-d4d4-44d4-84d4-d4d4d4d4d4d4",
      {
        requestId: "request-generated-sku",
        socket: { remoteAddress: "127.0.0.1" },
      } as never,
    );

    const createdProduct = response.data as { sku: string };
    expect(createdProduct.sku).toHaveLength(40);
    expect(createdProduct.sku).toMatch(/-2$/);
    const skuQueries = rawQueries.mock.calls
      .map(([query]) => sqlText(query))
      .filter((sql) => sql.includes("SELECT EXISTS"));
    expect(skuQueries).toHaveLength(2);
    expect(skuQueries[0]).not.toContain('"is_active"');
    expect(transaction.product.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ sku: createdProduct.sku }),
      }),
    );
  });

  it("uses PRD when a generated SKU has no usable characters", async () => {
    const rawQueries = jest.fn((query: unknown) => {
      const sql = sqlText(query);
      if (sql.includes('INSERT INTO "idempotency_keys"')) {
        return Promise.resolve([{ id: saleId }]);
      }
      if (
        sql.includes('FROM "product_categories"') &&
        sql.includes("FOR UPDATE")
      ) {
        return Promise.resolve([
          { id: batchId, is_active: true, requires_batch: false },
        ]);
      }
      if (sql.includes("SELECT EXISTS")) {
        return Promise.resolve([{ taken: false }]);
      }
      return Promise.resolve([]);
    });
    const now = new Date("2026-12-08T00:00:00.000Z");
    const transaction = {
      $queryRaw: rawQueries,
      $executeRaw: jest.fn().mockResolvedValue(1),
      productCategory: { findUnique: jest.fn() },
      product: {
        create: jest.fn(({ data }: { data: Record<string, unknown> }) =>
          Promise.resolve({
            id: saleId,
            ...data,
            unitPrice: data.unitPrice,
            stockQuantity: data.stockQuantity,
            createdAt: now,
            updatedAt: now,
            category: {
              id: batchId,
              name: "Barang Umum",
              code: "UMUM",
              requiresBatch: false,
              isActive: true,
              createdAt: now,
              updatedAt: now,
            },
          }),
        ),
      },
      auditLog: { create: jest.fn().mockResolvedValue({ id: "audit-id" }) },
    };
    const prisma = {
      $transaction: jest.fn((operation: (tx: typeof transaction) => unknown) =>
        Promise.resolve(operation(transaction)),
      ),
    } as unknown as PrismaService;
    const service = new PosCatalogService(prisma);

    const response = await service.createProduct(
      {
        id: actorId,
        name: "Owner Test",
        email: "owner@example.test",
        role: "Owner",
      },
      {
        category_id: batchId,
        sku: undefined,
        name: "---",
        tracking_mode: "NON_BATCH",
        species: null,
        size_label: null,
        variant_label: null,
        unit: "pcs",
        unit_price: 100,
        stock_quantity: 1,
      },
      "e5e5e5e5-e5e5-45e5-85e5-e5e5e5e5e5e5",
      {
        requestId: "request-generated-sku-fallback",
        socket: { remoteAddress: "127.0.0.1" },
      } as never,
    );

    expect((response.data as { sku: string }).sku).toBe("PRD");
  });

  it("generates bounded unique category codes including archived collisions", async () => {
    let existingCodeLookups = 0;
    const rawQueries = jest.fn((query: unknown) => {
      const sql = sqlText(query);
      if (sql.includes('INSERT INTO "idempotency_keys"')) {
        return Promise.resolve([{ id: saleId }]);
      }
      if (sql.includes("pg_advisory_xact_lock")) {
        return Promise.resolve([{ locked: true }]);
      }
      if (sql.includes('LOWER(TRIM("name"))')) return Promise.resolve([]);
      if (sql.includes("SELECT EXISTS")) {
        existingCodeLookups += 1;
        return Promise.resolve([{ taken: existingCodeLookups === 1 }]);
      }
      return Promise.resolve([]);
    });
    const now = new Date("2026-12-08T00:00:00.000Z");
    const transaction = {
      $queryRaw: rawQueries,
      $executeRaw: jest.fn().mockResolvedValue(1),
      productCategory: {
        create: jest.fn(({ data }: { data: Record<string, unknown> }) =>
          Promise.resolve({
            id: batchId,
            name: data.name,
            code: data.code,
            requiresBatch: data.requiresBatch,
            isActive: data.isActive,
            createdAt: now,
            updatedAt: now,
          }),
        ),
      },
      auditLog: { create: jest.fn().mockResolvedValue({ id: "audit-id" }) },
    };
    const prisma = {
      $transaction: jest.fn((operation: (tx: typeof transaction) => unknown) =>
        Promise.resolve(operation(transaction)),
      ),
    } as unknown as PrismaService;
    const service = new PosCatalogService(prisma);
    const actor: AuthenticatedUser = {
      id: actorId,
      name: "Owner Test",
      email: "owner@example.test",
      role: "Owner",
    };

    const response = await service.createCategory(
      actor,
      {
        name: "Kategori dengan nama sangat panjang untuk memastikan batas slug dipatuhi",
        requires_batch: true,
      },
      "d4d4d4d4-d4d4-44d4-84d4-d4d4d4d4d4d4",
      {
        requestId: "request-category-code",
        socket: { remoteAddress: "127.0.0.1" },
      } as never,
    );

    const createdCategory = response.data as { code: string };
    expect(createdCategory.code).toHaveLength(40);
    expect(createdCategory.code).toMatch(/-2$/);
    const uniqueChecks = rawQueries.mock.calls
      .map(([query]) => sqlText(query))
      .filter((sql) => sql.includes("SELECT EXISTS"));
    expect(uniqueChecks).toHaveLength(2);
    expect(uniqueChecks[0]).not.toContain('"is_active"');
    expect(transaction.productCategory.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ code: createdCategory.code }),
      }),
    );
  });

  it("uses KAT when a generated category code has no usable characters", async () => {
    const rawQueries = jest.fn((query: unknown) => {
      const sql = sqlText(query);
      if (sql.includes('INSERT INTO "idempotency_keys"')) {
        return Promise.resolve([{ id: saleId }]);
      }
      if (sql.includes("pg_advisory_xact_lock")) {
        return Promise.resolve([{ locked: true }]);
      }
      if (sql.includes("SELECT EXISTS"))
        return Promise.resolve([{ taken: false }]);
      return Promise.resolve([]);
    });
    const now = new Date("2026-12-08T00:00:00.000Z");
    const transaction = {
      $queryRaw: rawQueries,
      $executeRaw: jest.fn().mockResolvedValue(1),
      productCategory: {
        create: jest.fn(({ data }: { data: Record<string, unknown> }) =>
          Promise.resolve({
            id: batchId,
            name: data.name,
            code: data.code,
            requiresBatch: data.requiresBatch,
            isActive: data.isActive,
            createdAt: now,
            updatedAt: now,
          }),
        ),
      },
      auditLog: { create: jest.fn().mockResolvedValue({ id: "audit-id" }) },
    };
    const prisma = {
      $transaction: jest.fn((operation: (tx: typeof transaction) => unknown) =>
        Promise.resolve(operation(transaction)),
      ),
    } as unknown as PrismaService;
    const service = new PosCatalogService(prisma);

    const response = await service.createCategory(
      {
        id: actorId,
        name: "Owner Test",
        email: "owner@example.test",
        role: "Owner",
      },
      { name: "---", requires_batch: false },
      "e5e5e5e5-e5e5-45e5-85e5-e5e5e5e5e5e5",
      {
        requestId: "request-category-fallback",
        socket: { remoteAddress: "127.0.0.1" },
      } as never,
    );

    expect((response.data as { code: string }).code).toBe("KAT");
  });

  it("rejects category names duplicated without regard to case", async () => {
    const rawQueries = jest.fn((query: unknown) => {
      const sql = sqlText(query);
      if (sql.includes('INSERT INTO "idempotency_keys"')) {
        return Promise.resolve([{ id: saleId }]);
      }
      if (sql.includes("pg_advisory_xact_lock")) {
        return Promise.resolve([{ locked: true }]);
      }
      if (sql.includes('LOWER(TRIM("name"))')) {
        return Promise.resolve([{ id: batchId }]);
      }
      return Promise.resolve([]);
    });
    const transaction = {
      $queryRaw: rawQueries,
      $executeRaw: jest.fn(),
      productCategory: { create: jest.fn() },
      auditLog: { create: jest.fn() },
    };
    const prisma = {
      $transaction: jest.fn((operation: (tx: typeof transaction) => unknown) =>
        Promise.resolve(operation(transaction)),
      ),
    } as unknown as PrismaService;
    const service = new PosCatalogService(prisma);

    await expect(
      service.createCategory(
        {
          id: actorId,
          name: "Owner Test",
          email: "owner@example.test",
          role: "Owner",
        },
        { name: "benih ikan", requires_batch: true },
        "f6f6f6f6-f6f6-46f6-86f6-f6f6f6f6f6f6",
        {
          requestId: "request-category-duplicate",
          socket: { remoteAddress: "127.0.0.1" },
        } as never,
      ),
    ).rejects.toMatchObject({ status: 409, code: "CATEGORY_ALREADY_EXISTS" });
    expect(transaction.productCategory.create).not.toHaveBeenCalled();
  });

  it("serializes and rejects an active duplicate batch product", async () => {
    const rawQueries = jest.fn((query: unknown) => {
      const sql =
        Array.isArray(query) && query.every((part) => typeof part === "string")
          ? query.join("")
          : ((query as { sql?: string } | null)?.sql ?? "");
      if (sql.includes('INSERT INTO "idempotency_keys"')) {
        return Promise.resolve([
          { id: "d4d4d4d4-d4d4-44d4-84d4-d4d4d4d4d4d4" },
        ]);
      }
      if (sql.includes("pg_advisory_xact_lock")) {
        return Promise.resolve([{ locked: true }]);
      }
      if (
        sql.includes('FROM "product_categories"') &&
        sql.includes("FOR UPDATE")
      ) {
        return Promise.resolve([
          { id: batchId, is_active: true, requires_batch: true },
        ]);
      }
      if (sql.includes('SELECT "id" FROM "products"')) {
        return Promise.resolve([{ id: saleId }]);
      }
      return Promise.resolve([]);
    });
    const transaction = {
      $queryRaw: rawQueries,
      $executeRaw: jest.fn().mockResolvedValue(1),
      productCategory: {
        findUnique: jest.fn().mockResolvedValue({
          id: batchId,
          isActive: true,
          requiresBatch: true,
        }),
      },
      product: { create: jest.fn() },
      auditLog: { create: jest.fn() },
    };
    const prisma = {
      $transaction: jest.fn((operation: (tx: typeof transaction) => unknown) =>
        Promise.resolve(operation(transaction)),
      ),
    } as unknown as PrismaService;
    const service = new PosCatalogService(prisma);
    const actor: AuthenticatedUser = {
      id: actorId,
      name: "Owner Test",
      email: "owner@example.test",
      role: "Owner",
    };

    await expect(
      service.createProduct(
        actor,
        {
          category_id: batchId,
          sku: "FISH-NILA-35-NEW",
          name: "Nila 3-5 cm",
          tracking_mode: "BATCH_TRACKED",
          species: "Nila",
          size_label: "3-5 cm",
          variant_label: "",
          unit: "ekor",
          unit_price: 2500,
          stock_quantity: null,
          is_active: true,
        },
        "e5e5e5e5-e5e5-45e5-85e5-e5e5e5e5e5e5",
        {
          requestId: "request-duplicate-product",
          socket: { remoteAddress: "127.0.0.1" },
        } as never,
      ),
    ).rejects.toMatchObject({ status: 409, code: "PRODUCT_ALREADY_EXISTS" });
    expect(
      rawQueries.mock.calls.some(([query]) => {
        const sql =
          Array.isArray(query) &&
          query.every((part) => typeof part === "string")
            ? query.join("")
            : ((query as { sql?: string } | null)?.sql ?? "");
        return (
          sql.includes("pg_advisory_xact_lock") &&
          sql.includes("hashtext(") &&
          sql.includes("::text") &&
          sql.includes("SELECT true AS locked")
        );
      }),
    ).toBe(true);
    expect(transaction.product.create).not.toHaveBeenCalled();
  });

  it("rejects non-ekor units for batch-tracked products before a transaction", async () => {
    const prisma = {
      $transaction: jest.fn(),
      $queryRaw: jest.fn(),
    } as unknown as PrismaService;
    const service = new PosCatalogService(prisma);
    const actor: AuthenticatedUser = {
      id: actorId,
      name: "POS Tester",
      email: "tester@example.test",
      role: "Owner",
    };

    await expect(
      service.createProduct(
        actor,
        {
          category_id: batchId,
          sku: "FISH-NILA-35",
          name: "Nila 3-5 cm",
          tracking_mode: "BATCH_TRACKED",
          species: "Nila",
          size_label: "3-5 cm",
          variant_label: null,
          unit: "kg",
          unit_price: 2500,
          stock_quantity: null,
        } as never,
        "d4d4d4d4-d4d4-44d4-84d4-d4d4d4d4d4d4",
        {
          requestId: "request-unit",
          socket: { remoteAddress: "127.0.0.1" },
        } as never,
      ),
    ).rejects.toMatchObject({ status: 400, code: "INVALID_PAYLOAD" });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("returns ready batches in FIFO order by entry date and batch creation", async () => {
    const category = {
      id: actorId,
      name: "Benih Ikan",
      code: "BENIH-IKAN",
      requiresBatch: true,
      isActive: true,
      createdAt: new Date("2026-11-01T00:00:00.000Z"),
      updatedAt: new Date("2026-11-01T00:00:00.000Z"),
    };
    const product = {
      id: saleId,
      categoryId: actorId,
      sku: "FISH-NILA-35",
      name: "Nila 3-5 cm",
      trackingMode: "BATCH_TRACKED",
      species: " NILA   PUTIH ",
      sizeLabel: "3 - 5 cm",
      variantLabel: null,
      unit: "ekor",
      unitPrice: new Prisma.Decimal(2500),
      stockQuantity: null,
      isActive: true,
      createdAt: new Date("2026-11-01T00:00:00.000Z"),
      updatedAt: new Date("2026-11-01T00:00:00.000Z"),
      category,
    };
    const productModel = { findMany: jest.fn().mockResolvedValue([product]) };
    const batchRows = [
      {
        batch_id: batchId,
        batch_code: "PFI-BCH-20261201-001",
        entry_date: new Date("2026-12-01T00:00:00.000Z"),
        species_name: "nila putih",
        fish_size: "3-5 cm",
        current_stock: 20n,
        sale_readiness: "SIAP_JUAL",
      },
      {
        batch_id: saleId,
        batch_code: "PFI-BCH-20261202-001",
        entry_date: new Date("2026-12-02T00:00:00.000Z"),
        species_name: " Nila   Putih ",
        fish_size: "3-5 cm",
        current_stock: 15n,
        sale_readiness: "SIAP_JUAL",
      },
    ];
    const queryRaw = jest.fn().mockResolvedValue(batchRows);
    const prisma = {
      product: productModel,
      $queryRaw: queryRaw,
    } as unknown as PrismaService;

    const response = await new PosCatalogService(prisma).getSellableCatalog(
      "request-fifo",
    );

    expect(queryRaw.mock.calls[0]![0].join("")).toContain(
      'ORDER BY "receipt"."entry_date" ASC, "batch"."created_at" ASC, "batch"."id" ASC',
    );
    expect(
      response.data.items[0]?.batches.map((batch) => batch.batch_code),
    ).toEqual(["PFI-BCH-20261201-001", "PFI-BCH-20261202-001"]);
  });
});

describe("PosCatalogService non-batch stock adjustments", () => {
  function createAdjustmentHarness(options?: {
    stock?: string;
    isActive?: boolean;
    trackingMode?: "NON_BATCH" | "BATCH_TRACKED";
  }) {
    const now = new Date("2026-12-08T00:00:00.000Z");
    const product = {
      id: saleId,
      categoryId: batchId,
      sku: "PCK-001",
      name: "Pakan",
      trackingMode: options?.trackingMode ?? "NON_BATCH",
      species: null,
      sizeLabel: null,
      variantLabel: null,
      unit: "kg",
      unitPrice: new Prisma.Decimal(100),
      stockQuantity: new Prisma.Decimal(options?.stock ?? "5.00"),
      isActive: options?.isActive ?? true,
      createdAt: now,
      updatedAt: now,
      category: {
        id: batchId,
        name: "Barang Umum",
        code: "UMUM",
        requiresBatch: false,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
    };
    const rawQueries = jest.fn((query: unknown) => {
      const sql = sqlText(query);
      if (sql.includes('INSERT INTO "idempotency_keys"')) {
        return Promise.resolve([
          { id: "f6f6f6f6-f6f6-46f6-86f6-f6f6f6f6f6f6" },
        ]);
      }
      if (sql.includes('FROM "products"') && sql.includes("FOR UPDATE")) {
        return Promise.resolve([{ id: saleId }]);
      }
      return Promise.resolve([]);
    });
    const transaction = {
      $queryRaw: rawQueries,
      $executeRaw: jest.fn().mockResolvedValue(1),
      product: {
        findUnique: jest.fn().mockResolvedValue(product),
        update: jest.fn(({ data }: { data: Record<string, unknown> }) =>
          Promise.resolve({ ...product, ...data }),
        ),
      },
      auditLog: { create: jest.fn().mockResolvedValue({ id: "audit-id" }) },
    };
    const prisma = {
      $transaction: jest.fn((operation: (tx: typeof transaction) => unknown) =>
        Promise.resolve(operation(transaction)),
      ),
    } as unknown as PrismaService;
    return {
      service: new PosCatalogService(prisma),
      transaction,
      rawQueries,
    };
  }

  const actor: AuthenticatedUser = {
    id: actorId,
    name: "Owner Test",
    email: "owner@example.test",
    role: "Owner",
  };
  const request = {
    requestId: "request-stock-adjustment",
    socket: { remoteAddress: "127.0.0.1" },
  } as never;

  it.each([
    ["RESTOCK", 2.25, "7.25"],
    ["CORRECTION", -1.5, "3.50"],
  ] as const)(
    "applies %s using Decimal and audits the reason",
    async (adjustmentType, quantityDelta, expectedStock) => {
      const { service, transaction } = createAdjustmentHarness();
      const response = await service.adjustProductStock(
        saleId,
        actor,
        {
          adjustment_type: adjustmentType,
          quantity_delta: quantityDelta,
          reason: "Stok opname selesai",
        },
        "a7a7a7a7-a7a7-47a7-87a7-a7a7a7a7a7a7",
        request,
      );

      expect(transaction.product.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: saleId },
          data: {
            stockQuantity: new Prisma.Decimal(expectedStock).toDecimalPlaces(2),
          },
        }),
      );
      expect(transaction.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: "UPDATE_PRODUCT",
            entityId: saleId,
            oldValues: { stock_quantity: "5.00" },
            newValues: expect.objectContaining({
              adjustment_type: adjustmentType,
              stock_before: "5.00",
              quantity_delta: new Prisma.Decimal(quantityDelta).toFixed(2),
              stock_after: expectedStock,
              reason: "Stok opname selesai",
            }),
          }),
        }),
      );
      expect(response.data).toMatchObject({
        stock_after: expectedStock,
        reason: "Stok opname selesai",
      });
    },
  );

  it.each([
    {
      label: "zero rounded delta",
      options: {},
      input: { adjustment_type: "CORRECTION", quantity_delta: 0.001 },
      expectedCode: "INVALID_PAYLOAD",
    },
    {
      label: "negative resulting stock",
      options: { stock: "1.00" },
      input: { adjustment_type: "CORRECTION", quantity_delta: -1.01 },
      expectedCode: "INVALID_PAYLOAD",
    },
    {
      label: "archived product",
      options: { isActive: false },
      input: { adjustment_type: "RESTOCK", quantity_delta: 1 },
      expectedCode: "PRODUCT_NOT_ACTIVE",
    },
    {
      label: "batch-tracked product",
      options: { trackingMode: "BATCH_TRACKED" },
      input: { adjustment_type: "RESTOCK", quantity_delta: 1 },
      expectedCode: "INVALID_PAYLOAD",
    },
  ] as const)("rejects $label", async ({ options, input, expectedCode }) => {
    const { service, transaction } = createAdjustmentHarness(options);
    await expect(
      service.adjustProductStock(
        saleId,
        actor,
        { ...input, reason: "Koreksi stok valid" } as never,
        "b8b8b8b8-b8b8-48b8-88b8-b8b8b8b8b8b8",
        request,
      ),
    ).rejects.toMatchObject({ status: 400, code: expectedCode });
    expect(transaction.product.update).not.toHaveBeenCalled();
  });
});

describe("ApiExceptionFilter database deadlock handling", () => {
  it("maps PostgreSQL 40P01 to a sanitized 503 lock error", () => {
    const response = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    };
    const host = {
      switchToHttp: () => ({
        getRequest: () => ({ requestId: "request-123" }),
        getResponse: () => response,
      }),
    } as unknown as ArgumentsHost;

    new ApiExceptionFilter().catch(
      {
        code: "P2010",
        meta: {
          code: "40P01",
          message: "deadlock detected while executing SELECT * FROM fish_sales",
        },
      },
      host,
    );

    expect(response.status).toHaveBeenCalledWith(503);
    const body = response.json.mock.calls[0][0];
    expect(body).toMatchObject({
      status: "error",
      error: { code: "DATABASE_LOCK_TIMEOUT" },
      meta: { request_id: "request-123" },
    });
    expect(body.message).toBe("Database sedang sibuk. Silakan coba kembali.");
    expect(JSON.stringify(body)).not.toMatch(
      /deadlock|SELECT|fish_sales|40P01/,
    );
  });
});
