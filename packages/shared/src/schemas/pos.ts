import { z } from "zod";
import { FISH_SIZES } from "../domain/fish";
import {
  POS_SALE_STATUSES,
  PRODUCT_TRACKING_MODES,
  SALE_READINESS_VALUES,
} from "../domain/pos";
import { paginationQuerySchema } from "./pagination";

const money2 = (minimum: number, maximum: number) =>
  z
    .number()
    .finite()
    .min(minimum)
    .max(maximum)
    .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-8);

const quantity2 = z
  .number()
  .finite()
  .positive()
  .max(1_000_000)
  .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-8);

const batchAllocationSchema = z
  .object({
    batch_id: z.uuid(),
    quantity: z.number().int().min(1).max(1_000_000),
  })
  .strict();

type SaleBatchSelection = {
  product_id?: string | undefined;
  batch_id?: string | null | undefined;
  batch_allocations?: { batch_id: string; quantity: number }[] | undefined;
  quantity: number;
};

function validateSaleBatchSelection(
  input: SaleBatchSelection,
  context: z.RefinementCtx,
): void {
  const hasBatchId = input.batch_id != null;
  const allocations = input.batch_allocations;

  if (hasBatchId && allocations !== undefined) {
    context.addIssue({
      code: "custom",
      message: "Gunakan batch_id atau batch_allocations, bukan keduanya.",
      path: ["batch_allocations"],
    });
  }

  if (allocations !== undefined) {
    const seenBatchIds = new Set<string>();
    allocations.forEach((allocation, index) => {
      if (seenBatchIds.has(allocation.batch_id)) {
        context.addIssue({
          code: "custom",
          message: "batch_id tidak boleh duplikat dalam batch_allocations.",
          path: ["batch_allocations", index, "batch_id"],
        });
      }
      seenBatchIds.add(allocation.batch_id);
    });

    const allocatedQuantity = allocations.reduce(
      (total, allocation) => total + allocation.quantity,
      0,
    );
    if (allocatedQuantity !== input.quantity) {
      context.addIssue({
        code: "custom",
        message: "quantity harus sama dengan total batch_allocations.",
        path: ["quantity"],
      });
    }
  }

  if (
    input.product_id === undefined &&
    !hasBatchId &&
    allocations === undefined
  ) {
    context.addIssue({
      code: "custom",
      message: "Produk atau alokasi batch wajib diisi.",
      path: ["batch_id"],
    });
  }
}

function normalizeAliases(
  value: unknown,
  aliases: Record<string, string>,
): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return value;
  }
  const normalized = { ...value } as Record<string, unknown>;
  for (const [camelCase, snakeCase] of Object.entries(aliases)) {
    if (camelCase in normalized) {
      if (snakeCase in normalized) return value;
      normalized[snakeCase] = normalized[camelCase];
      delete normalized[camelCase];
    }
  }
  return normalized;
}

function normalizeOptionalSlug(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const slug = value
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return slug || undefined;
}

const saleBase = {
  batch_id: z.uuid().nullable().optional(),
  batch_allocations: z.array(batchAllocationSchema).min(1).optional(),
  product_id: z.uuid().optional(),
  quantity: quantity2,
  expected_unit_price: money2(0.01, 10_000_000),
};

const saleAliases = {
  batchId: "batch_id",
  batchAllocations: "batch_allocations",
  productId: "product_id",
  expectedUnitPrice: "expected_unit_price",
  paymentMethod: "payment_method",
  cashReceived: "cash_received",
  transferConfirmed: "transfer_confirmed",
};

const cartItemAliases = {
  productId: "product_id",
  expectedUnitPrice: "expected_unit_price",
  batchAllocations: "batch_allocations",
};

function normalizeSaleAliases(value: unknown): unknown {
  const normalized = normalizeAliases(value, saleAliases);
  if (
    typeof normalized !== "object" ||
    normalized === null ||
    Array.isArray(normalized) ||
    !Array.isArray((normalized as Record<string, unknown>).items)
  ) {
    return normalized;
  }

  // Normalize item aliases at the same boundary as legacy sale aliases.
  return {
    ...(normalized as Record<string, unknown>),
    items: (normalized as { items: unknown[] }).items.map((item) =>
      normalizeAliases(item, cartItemAliases),
    ),
  };
}

const cartSaleItemSchema = z
  .object({
    product_id: z.uuid(),
    expected_unit_price: money2(0.01, 10_000_000),
    batch_allocations: z.array(batchAllocationSchema).min(1).optional(),
    quantity: quantity2.optional(),
  })
  .strict()
  .superRefine((item, context) => {
    // A cart line uses allocations for batches or quantity for non-batch stock.
    if (
      (item.batch_allocations === undefined) ===
      (item.quantity === undefined)
    ) {
      context.addIssue({
        code: "custom",
        message: "Isi batch_allocations atau quantity untuk setiap item.",
        path: ["quantity"],
      });
    }
    const allocations = item.batch_allocations ?? [];
    if (
      new Set(allocations.map((allocation) => allocation.batch_id)).size !==
      allocations.length
    ) {
      context.addIssue({
        code: "custom",
        message: "batch_id tidak boleh duplikat dalam satu item.",
        path: ["batch_allocations"],
      });
    }
  });

const createSaleBodySchema = z.discriminatedUnion("payment_method", [
  z
    .object({
      ...saleBase,
      payment_method: z.literal("cash"),
      cash_received: money2(0, 999_999_999_999.99),
    })
    .strict()
    .superRefine(validateSaleBatchSelection),
  z
    .object({
      ...saleBase,
      payment_method: z.literal("transfer"),
      transfer_confirmed: z.literal(true),
    })
    .strict()
    .superRefine(validateSaleBatchSelection),
]);

const createCartSaleBodySchema = z.discriminatedUnion("payment_method", [
  z
    .object({
      items: z.array(cartSaleItemSchema).min(1),
      payment_method: z.literal("cash"),
      cash_received: money2(0, 999_999_999_999.99),
    })
    .strict(),
  z
    .object({
      items: z.array(cartSaleItemSchema).min(1),
      payment_method: z.literal("transfer"),
      transfer_confirmed: z.literal(true),
    })
    .strict(),
]);

export const createSaleSchema = z.preprocess(
  normalizeSaleAliases,
  z.union([createCartSaleBodySchema, createSaleBodySchema]),
);

export type CreateSaleInput = z.infer<typeof createSaleSchema>;

export const posSalesListQuerySchema = paginationQuerySchema.extend({
  status: z.enum(POS_SALE_STATUSES).optional(),
});

export type PosSalesListQuery = z.infer<typeof posSalesListQuerySchema>;

export const posPricesListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();

export type PosPricesListQuery = z.infer<typeof posPricesListQuerySchema>;

export const posBatchesListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();

export type PosBatchesListQuery = z.infer<typeof posBatchesListQuerySchema>;

export const createSalePriceSchema = z
  .object({
    species_id: z.uuid(),
    fish_size: z.enum(FISH_SIZES),
    price_per_fish: z.number().int(),
  })
  .strict();

export type CreateSalePriceInput = z.infer<typeof createSalePriceSchema>;

export const updateSalePriceSchema = z
  .object({ price_per_fish: z.number().int() })
  .strict();

export type UpdateSalePriceInput = z.infer<typeof updateSalePriceSchema>;

const categoryFields = {
  name: z.string().trim().min(1).max(100).optional(),
  code: z
    .string()
    .trim()
    .min(1)
    .max(50)
    .regex(/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/)
    .optional(),
  requires_batch: z.boolean().optional(),
  is_active: z.boolean().optional(),
};

const categoryAliases = {
  requiresBatch: "requires_batch",
  isActive: "is_active",
};

function normalizeCategoryAliases(value: unknown): unknown {
  const normalized = normalizeAliases(value, categoryAliases);
  if (
    typeof normalized !== "object" ||
    normalized === null ||
    Array.isArray(normalized)
  ) {
    return normalized;
  }
  const category = normalized as Record<string, unknown>;
  return "code" in category
    ? { ...category, code: normalizeOptionalSlug(category.code) }
    : normalized;
}

export const createCategorySchema = z.preprocess(
  normalizeCategoryAliases,
  z
    .object({
      name: z.string().trim().min(1).max(100),
      code: z.string().trim().min(1).max(50).optional(),
      requires_batch: z.boolean(),
      is_active: z.boolean().optional(),
    })
    .strict(),
);
export const createProductCategorySchema = createCategorySchema;
export type CreateCategoryInput = z.infer<typeof createCategorySchema>;
export type CreateProductCategoryInput = CreateCategoryInput;

export const updateProductCategorySchema = z.preprocess(
  normalizeCategoryAliases,
  z
    .object(categoryFields)
    .strict()
    .refine((input) => Object.keys(input).length > 0),
);
export type UpdateProductCategoryInput = z.infer<
  typeof updateProductCategorySchema
>;

const productAliases = {
  categoryId: "category_id",
  trackingMode: "tracking_mode",
  sizeLabel: "size_label",
  variantLabel: "variant_label",
  unitPrice: "unit_price",
  stockQuantity: "stock_quantity",
  isActive: "is_active",
};

const productFields = {
  category_id: z.uuid(),
  sku: z.string().trim().min(1).max(100).optional(),
  name: z.string().trim().min(1).max(255),
  tracking_mode: z.enum(PRODUCT_TRACKING_MODES),
  species: z.string().trim().min(1).max(100).nullable(),
  size_label: z.string().trim().min(1).max(20).nullable(),
  variant_label: z.string().max(80).nullable().optional(),
  unit: z.string().trim().min(1).max(20),
  unit_price: money2(0.01, 10_000_000),
  stock_quantity: money2(0, 999_999_999_999.99).nullable(),
  is_active: z.boolean().optional(),
};

const hasValidProductPriceForMode = (product: {
  tracking_mode?: "BATCH_TRACKED" | "NON_BATCH" | undefined;
  unit_price?: number | undefined;
}) =>
  product.tracking_mode !== "BATCH_TRACKED" ||
  product.unit_price === undefined ||
  Number.isInteger(product.unit_price);

const hasValidProductUnitForMode = (product: {
  tracking_mode?: "BATCH_TRACKED" | "NON_BATCH" | undefined;
  unit?: string | undefined;
}) =>
  product.tracking_mode !== "BATCH_TRACKED" ||
  product.unit === undefined ||
  product.unit === "ekor";

function normalizeProductAliases(value: unknown): unknown {
  const normalized = normalizeAliases(value, productAliases);
  if (
    typeof normalized !== "object" ||
    normalized === null ||
    Array.isArray(normalized)
  ) {
    return normalized;
  }
  const product = { ...(normalized as Record<string, unknown>) };
  if ("sku" in product) product.sku = normalizeOptionalSlug(product.sku);
  if (
    product.tracking_mode === "BATCH_TRACKED" &&
    typeof product.unit === "string"
  ) {
    // Batch-tracked units are stored in normalized lowercase form.
    product.unit = product.unit.trim().toLowerCase();
  }
  return product;
}

export const createProductSchema = z.preprocess(
  normalizeProductAliases,
  z
    .object(productFields)
    .strict()
    .refine(hasValidProductPriceForMode, {
      message: "Harga BATCH_TRACKED harus berupa bilangan bulat Rupiah.",
      path: ["unit_price"],
    })
    .refine(hasValidProductUnitForMode, {
      message: "Satuan BATCH_TRACKED harus ekor.",
      path: ["unit"],
    }),
);
export type CreateProductInput = z.infer<typeof createProductSchema>;

export const updateProductSchema = z.preprocess(
  normalizeProductAliases,
  z
    .object({
      category_id: productFields.category_id.optional(),
      sku: productFields.sku.optional(),
      name: productFields.name.optional(),
      tracking_mode: productFields.tracking_mode.optional(),
      species: productFields.species.optional(),
      size_label: productFields.size_label.optional(),
      variant_label: productFields.variant_label,
      unit: productFields.unit.optional(),
      unit_price: productFields.unit_price.optional(),
      is_active: productFields.is_active,
    })
    .strict()
    .refine((input) => Object.keys(input).length > 0)
    .refine(hasValidProductPriceForMode, {
      message: "Harga BATCH_TRACKED harus berupa bilangan bulat Rupiah.",
      path: ["unit_price"],
    })
    .refine(hasValidProductUnitForMode, {
      message: "Satuan BATCH_TRACKED harus ekor.",
      path: ["unit"],
    }),
);
export type UpdateProductInput = z.infer<typeof updateProductSchema>;

export const productCatalogListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    include_inactive: z.preprocess(
      (value) => (value === "true" ? true : value === "false" ? false : value),
      z.boolean().default(false),
    ),
  })
  .strict();
export type ProductCatalogListQuery = z.infer<
  typeof productCatalogListQuerySchema
>;

export const adjustProductStockSchema = z
  .object({
    adjustment_type: z.enum(["RESTOCK", "CORRECTION"]),
    quantity_delta: z
      .number()
      .finite()
      .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-8)
      .refine((value) => Math.round(value * 100) !== 0),
    reason: z.string().trim().min(3).max(250),
  })
  .strict()
  .superRefine((input, context) => {
    if (input.adjustment_type === "RESTOCK" && input.quantity_delta <= 0) {
      context.addIssue({
        code: "custom",
        message: "Jumlah restock harus lebih besar dari nol.",
        path: ["quantity_delta"],
      });
    }
  });
export type AdjustProductStockInput = z.infer<typeof adjustProductStockSchema>;

export const saleReadinessValueSchema = z.enum(SALE_READINESS_VALUES);

export const voidSaleSchema = z.object({}).strict();
export type VoidSaleInput = z.infer<typeof voidSaleSchema>;
