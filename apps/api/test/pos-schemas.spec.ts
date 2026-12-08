import {
  createSaleSchema,
  createSalePriceSchema,
  createCategorySchema,
  createProductCategorySchema,
  createProductSchema,
  adjustProductStockSchema,
  PAYMENT_METHODS,
  POS_ERROR_CODES,
  posBatchesListQuerySchema,
  posPricesListQuerySchema,
  posSalesListQuerySchema,
  productCatalogListQuerySchema,
  updateSalePriceSchema,
  updateProductSchema,
  voidSaleSchema,
} from "@pfi/shared";

describe("POS shared sale contract", () => {
  const sale = {
    batch_id: "b1b1b1b1-b1b1-41b1-81b1-b1b1b1b1b1b1",
    quantity: 10,
    expected_unit_price: 2500,
  };

  it("exports the approved payment methods and create-sale errors", () => {
    expect(PAYMENT_METHODS).toEqual(["cash", "transfer"]);
    expect(POS_ERROR_CODES).toContain("PRICE_CHANGED");
    expect(POS_ERROR_CODES).toContain("PRICE_MISMATCH");
    expect(POS_ERROR_CODES).toContain("INSUFFICIENT_STOCK");
    expect(POS_ERROR_CODES).toContain("CATEGORY_HAS_ACTIVE_PRODUCTS");
    expect(POS_ERROR_CODES).toContain("CATEGORY_INACTIVE");
  });

  it("accepts multi-item carts with batch allocations or non-batch quantity", () => {
    const productId = "a1a1a1a1-a1a1-41a1-81a1-a1a1a1a1a1a1";
    const batchId = "b2b2b2b2-b2b2-42b2-82b2-b2b2b2b2b2b2";
    expect(
      createSaleSchema.safeParse({
        items: [
          {
            product_id: productId,
            expected_unit_price: 2500,
            batch_allocations: [{ batch_id: batchId, quantity: 2 }],
          },
          {
            product_id: "c3c3c3c3-c3c3-43c3-83c3-c3c3c3c3c3c3",
            expected_unit_price: 1250.5,
            quantity: 1.25,
          },
        ],
        payment_method: "cash",
        cash_received: 10000,
      }).success,
    ).toBe(true);
    expect(
      createSaleSchema.safeParse({
        items: [],
        payment_method: "transfer",
        transfer_confirmed: true,
      }).success,
    ).toBe(false);
    expect(
      createSaleSchema.safeParse({
        items: [
          {
            product_id: productId,
            expected_unit_price: 2500,
            batch_allocations: [{ batch_id: batchId, quantity: 1_000_001 }],
          },
        ],
        payment_method: "transfer",
        transfer_confirmed: true,
      }).success,
    ).toBe(false);
    expect(
      createSaleSchema.safeParse({
        items: [{ product_id: productId, expected_unit_price: 2500 }],
        payment_method: "transfer",
        transfer_confirmed: true,
      }).success,
    ).toBe(false);
  });

  it("accepts cash and confirmed transfer payloads", () => {
    expect(
      createSaleSchema.safeParse({
        ...sale,
        payment_method: "cash",
        cash_received: 30000,
      }).success,
    ).toBe(true);
    expect(
      createSaleSchema.safeParse({
        ...sale,
        payment_method: "transfer",
        transfer_confirmed: true,
      }).success,
    ).toBe(true);
  });

  it("accepts a product-based sale and two-decimal price while preserving batch-only payloads", () => {
    expect(
      createSaleSchema.safeParse({
        productId: sale.batch_id,
        batchId: sale.batch_id,
        quantity: 2,
        expectedUnitPrice: 1250.5,
        paymentMethod: "cash",
        cashReceived: 3000,
      }).success,
    ).toBe(true);
    expect(
      createSaleSchema.safeParse({
        product_id: sale.batch_id,
        quantity: 1,
        expected_unit_price: 2500.001,
        payment_method: "transfer",
        transfer_confirmed: true,
      }).success,
    ).toBe(false);
    expect(
      createSaleSchema.safeParse({
        quantity: 1,
        expected_unit_price: 2500,
        payment_method: "transfer",
        transfer_confirmed: true,
      }).success,
    ).toBe(false);
  });

  it("validates dynamic categories and product tracking fields", () => {
    expect(
      createProductCategorySchema.safeParse({
        name: "Benih Ikan",
        code: "BENIH-IKAN",
        requiresBatch: true,
      }).success,
    ).toBe(true);
    expect(
      createProductSchema.safeParse({
        categoryId: sale.batch_id,
        sku: "PCK-001",
        name: "Pakan Pelet",
        trackingMode: "NON_BATCH",
        species: null,
        sizeLabel: null,
        unit: "SAK",
        unitPrice: 1250.5,
        stockQuantity: 5,
      }).success,
    ).toBe(true);
    const batchProduct = createProductSchema.parse({
      category_id: sale.batch_id,
      sku: "FISH-001",
      name: "Nila 3-5 cm",
      tracking_mode: "BATCH_TRACKED",
      species: "Nila",
      size_label: "3-5 cm",
      unit: "EKOR",
      unit_price: 2500,
      stock_quantity: null,
    });
    expect(batchProduct.unit).toBe("ekor");
    expect(
      createProductSchema.safeParse({
        category_id: sale.batch_id,
        sku: "FISH-002",
        name: "Nila 3-5 cm",
        tracking_mode: "BATCH_TRACKED",
        species: "Nila",
        size_label: "3-5 cm",
        unit: "kg",
        unit_price: 2500,
        stock_quantity: null,
      }).success,
    ).toBe(false);
    expect(
      updateProductSchema.safeParse({
        tracking_mode: "BATCH_TRACKED",
        unit: "kg",
      }).success,
    ).toBe(false);
    expect(
      updateProductSchema.safeParse({ tracking_mode: "BATCH_TRACKED" }).success,
    ).toBe(true);
    expect(
      updateProductSchema.safeParse({ unit_price: 10_000_000.01 }).success,
    ).toBe(false);
  });

  it("rejects invalid quantities, price ranges, payment confirmation, and extra fields", () => {
    expect(
      createSaleSchema.safeParse({
        ...sale,
        quantity: 0,
        payment_method: "cash",
        cash_received: 30000,
      }).success,
    ).toBe(false);
    expect(
      createSaleSchema.safeParse({
        ...sale,
        expected_unit_price: 10_000_001,
        payment_method: "cash",
        cash_received: 30000,
      }).success,
    ).toBe(false);
    expect(
      createSaleSchema.safeParse({
        ...sale,
        payment_method: "transfer",
        transfer_confirmed: false,
      }).success,
    ).toBe(false);
    expect(
      createSaleSchema.safeParse({
        ...sale,
        payment_method: "cash",
        cash_received: 30000,
        total_amount: 25000,
      }).success,
    ).toBe(false);
  });

  it("validates approved sales pagination, dates, status, and empty VOID body", () => {
    expect(posSalesListQuerySchema.parse({})).toEqual({ page: 1, limit: 20 });
    expect(
      posSalesListQuerySchema.parse({
        page: "2",
        limit: "50",
        status: "voided",
        startDate: "2026-11-17T00:00:00.000Z",
      }),
    ).toMatchObject({ page: 2, limit: 50, status: "voided" });
    expect(posSalesListQuerySchema.safeParse({ limit: 101 }).success).toBe(
      false,
    );
    expect(
      posSalesListQuerySchema.safeParse({ status: "pending" }).success,
    ).toBe(false);
    expect(voidSaleSchema.safeParse({}).success).toBe(true);
    expect(voidSaleSchema.safeParse({ reason: "not allowed" }).success).toBe(
      false,
    );
  });

  it("validates price pagination and strict create/update payloads", () => {
    expect(posPricesListQuerySchema.parse({})).toEqual({ page: 1, limit: 20 });
    expect(
      posPricesListQuerySchema.safeParse({ startDate: "2026-11-20T00:00:00Z" })
        .success,
    ).toBe(false);
    expect(
      createSalePriceSchema.safeParse({
        species_id: sale.batch_id,
        fish_size: "3-5 cm",
        price_per_fish: 2500,
      }).success,
    ).toBe(true);
    expect(
      createSalePriceSchema.safeParse({
        species_id: sale.batch_id,
        fish_size: "3-5 cm",
        price_per_fish: 2500.5,
      }).success,
    ).toBe(false);
    expect(
      updateSalePriceSchema.safeParse({ price_per_fish: 2500 }).success,
    ).toBe(true);
    expect(
      updateSalePriceSchema.safeParse({
        price_per_fish: 2500,
        species_id: sale.batch_id,
      }).success,
    ).toBe(false);
    expect(POS_ERROR_CODES).toContain("PRICE_OUT_OF_RANGE");
  });

  it("validates POS batch pagination without transaction-date filters", () => {
    expect(posBatchesListQuerySchema.parse({})).toEqual({
      page: 1,
      limit: 20,
    });
    expect(
      posBatchesListQuerySchema.parse({ page: "2", limit: "100" }),
    ).toEqual({ page: 2, limit: 100 });
    expect(posBatchesListQuerySchema.safeParse({ limit: 101 }).success).toBe(
      false,
    );
    expect(
      posBatchesListQuerySchema.safeParse({
        startDate: "2026-11-20T00:00:00Z",
      }).success,
    ).toBe(false);
  });
});

describe("POS catalog management contracts", () => {
  const categoryId = "a1a1a1a1-a1a1-41a1-81a1-a1a1a1a1a1a1";

  it("allows generated category codes and normalizes supplied codes", () => {
    expect(
      createCategorySchema.parse({
        name: "Kategori Benih",
        code: "",
        requires_batch: true,
      }).code,
    ).toBeUndefined();
    expect(
      createCategorySchema.parse({
        name: "Kategori Benih",
        code: "---",
        requires_batch: true,
      }).code,
    ).toBeUndefined();
    expect(
      createCategorySchema.parse({
        name: "Kategori Benih",
        code: " benih ikan ",
        requires_batch: true,
      }).code,
    ).toBe("BENIH-IKAN");
    expect(
      createProductCategorySchema.safeParse({
        name: "Kategori Benih",
        requiresBatch: true,
      }).success,
    ).toBe(true);
  });

  it("allows generated SKUs and prevents stock changes in product PATCH", () => {
    const product = {
      category_id: categoryId,
      sku: "---",
      name: "Pakan Apung",
      tracking_mode: "NON_BATCH",
      species: null,
      size_label: null,
      unit: "kg",
      unit_price: 1250.5,
      stock_quantity: 12.25,
    };
    expect(createProductSchema.parse(product).sku).toBeUndefined();
    expect(
      createProductSchema.parse({ ...product, sku: "pakan apung 01" }).sku,
    ).toBe("PAKAN-APUNG-01");
    expect(updateProductSchema.safeParse({ stock_quantity: 20 }).success).toBe(
      false,
    );
  });

  it("parses inactive filters as actual booleans and defaults false", () => {
    expect(productCatalogListQuerySchema.parse({})).toMatchObject({
      include_inactive: false,
    });
    expect(
      productCatalogListQuerySchema.parse({ include_inactive: "true" })
        .include_inactive,
    ).toBe(true);
    expect(
      productCatalogListQuerySchema.parse({ include_inactive: "false" })
        .include_inactive,
    ).toBe(false);
  });

  it("validates stock adjustments and reason length", () => {
    expect(
      adjustProductStockSchema.safeParse({
        adjustment_type: "RESTOCK",
        quantity_delta: 2.25,
        reason: "Barang datang",
      }).success,
    ).toBe(true);
    expect(
      adjustProductStockSchema.safeParse({
        adjustment_type: "CORRECTION",
        quantity_delta: -0.25,
        reason: "Koreksi stok opname",
      }).success,
    ).toBe(true);
    expect(
      adjustProductStockSchema.safeParse({
        adjustment_type: "RESTOCK",
        quantity_delta: -1,
        reason: "Retur barang",
      }).success,
    ).toBe(false);
    expect(
      adjustProductStockSchema.safeParse({
        adjustment_type: "CORRECTION",
        quantity_delta: 0.001,
        reason: "Koreksi stok",
      }).success,
    ).toBe(false);
    expect(
      adjustProductStockSchema.safeParse({
        adjustment_type: "RESTOCK",
        quantity_delta: 1,
        reason: "no",
      }).success,
    ).toBe(false);
  });
});
