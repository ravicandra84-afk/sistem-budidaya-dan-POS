"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Archive, Pencil, Plus, RefreshCw, Search } from "lucide-react";
import {
  FISH_SIZES,
  POS_ERROR_CODES,
  adjustProductStockSchema,
  createProductCategorySchema,
  createProductSchema,
  updateProductCategorySchema,
  updateProductSchema,
  type AdjustProductStockInput,
  type ProductTrackingMode,
} from "@pfi/shared";
import { useAuth } from "@/features/auth/auth-provider";
import type { SpeciesItem } from "@/features/receiving/types";
import { ApiClientError, apiRequest } from "@/lib/api";
import { generateUuidV4 } from "@/lib/uuid";
import { formatPosRupiah, formatRupiah } from "@/lib/format";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import {
  EmptyState,
  ErrorState,
  TableSkeleton,
} from "@/components/ui/data-states";
import { Field, Input, Select } from "@/components/ui/field";

interface Category {
  id: string;
  name: string;
  code: string;
  requires_batch: boolean;
  is_active: boolean;
}

interface Product {
  id: string;
  category_id: string;
  category_name: string;
  sku: string;
  name: string;
  tracking_mode: ProductTrackingMode;
  species: string | null;
  size_label: string | null;
  variant_label: string | null;
  unit: string;
  unit_price: number;
  stock_quantity: number | null;
  is_active: boolean;
}

interface ListData<T> {
  items: T[];
  pagination: {
    page: number;
    limit: number;
    totalItems: number;
    totalPages: number;
  };
}

type ProductForm = {
  category_id: string;
  sku: string;
  name: string;
  tracking_mode: ProductTrackingMode;
  species: string;
  size_label: string;
  variant_label: string;
  unit: string;
  unit_price: string;
  stock_quantity: string | number | null;
};

type StockAdjustmentForm = {
  product: Product;
  adjustment_type: "RESTOCK" | "CORRECTION";
  quantity_delta: string;
  reason: string;
};

type StockAdjustmentAttempt = { fingerprint: string; key: string };

const emptyForm: ProductForm = {
  category_id: "",
  sku: "",
  name: "",
  tracking_mode: "BATCH_TRACKED" as ProductTrackingMode,
  species: "",
  size_label: "",
  variant_label: "",
  unit: "ekor",
  unit_price: "",
  stock_quantity: null,
};

const emptyCategoryForm = {
  name: "",
  code: "",
  requires_batch: false,
};

const categoryHasActiveProductsCode = POS_ERROR_CODES.find(
  (errorCode) => errorCode === "CATEGORY_HAS_ACTIVE_PRODUCTS",
);
const categoryInactiveCode = POS_ERROR_CODES.find(
  (errorCode) => errorCode === "CATEGORY_INACTIVE",
);

function normalizeBatchSpecies(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function normalizeBatchSize(value: string): string {
  return value.trim().replace(/\s*-\s*/g, "-");
}

export function V46CatalogManager() {
  const { session } = useAuth();
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [categoryStatus, setCategoryStatus] = useState<"active" | "archived">(
    "active",
  );
  const [productStatus, setProductStatus] = useState<"active" | "archived">(
    "active",
  );
  const [editing, setEditing] = useState<Product | null>(null);
  // State editor dipisahkan agar nilai form selalu mengikuti kategori dan mode produk.
  const [productEditorOpen, setProductEditorOpen] = useState(false);
  const [form, setForm] = useState<ProductForm>(emptyForm);
  const [speciesOptions, setSpeciesOptions] = useState<SpeciesItem[]>([]);
  const [speciesLoading, setSpeciesLoading] = useState(false);
  const [speciesError, setSpeciesError] = useState("");
  const [speciesReload, setSpeciesReload] = useState(0);
  const [speciesCustom, setSpeciesCustom] = useState(false);
  const [sizeCustom, setSizeCustom] = useState(false);
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState("");
  const [categoryEditorOpen, setCategoryEditorOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<Category | null>(null);
  const [categoryForm, setCategoryForm] = useState(emptyCategoryForm);
  const [categorySaving, setCategorySaving] = useState(false);
  const [categoryError, setCategoryError] = useState("");
  const [stockAdjustment, setStockAdjustment] =
    useState<StockAdjustmentForm | null>(null);
  const [stockAdjustmentSaving, setStockAdjustmentSaving] = useState(false);
  const [stockAdjustmentError, setStockAdjustmentError] = useState("");
  const stockAdjustmentAttempt = useRef<StockAdjustmentAttempt | null>(null);

  const canManage =
    session?.user.role === "Owner" ||
    session?.user.role === "Admin Operasional";

  useEffect(() => {
    if (!session) return;
    let active = true;
    setLoading(true);
    setError("");
    Promise.all([
      apiRequest<ListData<Category>>(
        "/pos/categories?page=1&limit=100&include_inactive=true",
        {
          token: session.accessToken,
        },
      ),
      apiRequest<ListData<Product>>(
        "/pos/products?page=1&limit=100&include_inactive=true",
        {
          token: session.accessToken,
        },
      ),
    ])
      .then(([categoryResponse, productResponse]) => {
        if (!active) return;
        setCategories(categoryResponse.data.items);
        setProducts(productResponse.data.items);
      })
      .catch((caught) => {
        if (active)
          setError(
            caught instanceof ApiClientError
              ? caught.message
              : "Katalog produk tidak dapat dimuat.",
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reload, session]);

  useEffect(() => {
    if (!productEditorOpen || !session) return;
    let active = true;
    setSpeciesLoading(true);
    setSpeciesError("");
    apiRequest<SpeciesItem[]>("/fish-species", { token: session.accessToken })
      .then((response) => {
        if (active) setSpeciesOptions(response.data);
      })
      .catch((caught) => {
        if (active) {
          setSpeciesError(
            caught instanceof ApiClientError
              ? caught.message
              : "Daftar spesies tidak dapat dimuat.",
          );
        }
      })
      .finally(() => {
        if (active) setSpeciesLoading(false);
      });
    return () => {
      active = false;
    };
  }, [productEditorOpen, session, speciesReload]);

  useEffect(() => {
    if (!productEditorOpen || !form.species.trim()) return;
    setSpeciesCustom(
      !speciesOptions.some(
        (species) =>
          normalizeBatchSpecies(species.species_name) ===
          normalizeBatchSpecies(form.species),
      ),
    );
  }, [form.species, productEditorOpen, speciesOptions]);

  useEffect(() => {
    if (!productEditorOpen || !form.size_label.trim()) return;
    setSizeCustom(!FISH_SIZES.some((size) => size === form.size_label));
  }, [form.size_label, productEditorOpen]);

  function openCreateCategory() {
    setEditingCategory(null);
    setCategoryForm(emptyCategoryForm);
    setCategoryEditorOpen(true);
    setCategoryError("");
  }

  function openEditCategory(category: Category) {
    setEditingCategory(category);
    setCategoryForm({
      name: category.name,
      code: category.code,
      requires_batch: category.requires_batch,
    });
    setCategoryEditorOpen(true);
    setCategoryError("");
  }

  async function saveCategory() {
    if (!session || !canManage || categorySaving) return;
    const name = categoryForm.name.trim();
    const code = categoryForm.code.trim().toUpperCase();
    const categoryPayload = {
      name,
      code: code || undefined,
      requires_batch: categoryForm.requires_batch,
    };
    const parsedCategory = editingCategory
      ? updateProductCategorySchema.safeParse(categoryPayload)
      : createProductCategorySchema.safeParse(categoryPayload);
    if (!parsedCategory.success) {
      setCategoryError("Periksa nama kategori dan format kode jika diisi.");
      return;
    }

    setCategorySaving(true);
    setCategoryError("");
    try {
      await apiRequest(
        editingCategory
          ? `/pos/categories/${editingCategory.id}`
          : "/pos/categories",
        {
          method: editingCategory ? "PATCH" : "POST",
          token: session.accessToken,
          headers: { "Idempotency-Key": generateUuidV4() },
          body: JSON.stringify(parsedCategory.data),
        },
      );
      setCategoryEditorOpen(false);
      setEditingCategory(null);
      setCategoryForm(emptyCategoryForm);
      setReload((value) => value + 1);
    } catch (caught) {
      setCategoryError(
        caught instanceof ApiClientError
          ? caught.code === categoryHasActiveProductsCode
            ? "Kategori tidak dapat diarsipkan karena masih memiliki produk aktif. Arsipkan produk terkait terlebih dahulu."
            : caught.message
          : "Kategori belum dapat disimpan.",
      );
    } finally {
      setCategorySaving(false);
    }
  }

  async function toggleCategoryActive(category: Category) {
    if (!session || !canManage || categorySaving) return;
    const nextActive = !category.is_active;
    const action = nextActive ? "aktifkan" : "arsipkan";
    if (
      !window.confirm(
        `${action[0]?.toUpperCase()}${action.slice(1)} kategori ${category.name}?`,
      )
    ) {
      return;
    }
    setCategorySaving(true);
    setCategoryError("");
    try {
      await apiRequest(`/pos/categories/${category.id}`, {
        method: "PATCH",
        token: session.accessToken,
        headers: { "Idempotency-Key": generateUuidV4() },
        body: JSON.stringify({ is_active: nextActive }),
      });
      setReload((value) => value + 1);
    } catch (caught) {
      setCategoryError(
        caught instanceof ApiClientError
          ? caught.code === categoryHasActiveProductsCode
            ? "Kategori tidak dapat diarsipkan karena masih memiliki produk aktif. Arsipkan produk terkait terlebih dahulu."
            : caught.message
          : "Status kategori belum dapat diperbarui.",
      );
    } finally {
      setCategorySaving(false);
    }
  }

  function openCreate() {
    setEditing(null);
    const defaultCategory = categories.find((category) => category.is_active);
    const requiresBatch = defaultCategory?.requires_batch ?? true;
    setForm({
      ...emptyForm,
      category_id: defaultCategory?.id ?? "",
      tracking_mode: requiresBatch ? "BATCH_TRACKED" : "NON_BATCH",
      unit: requiresBatch ? "ekor" : "",
      stock_quantity: requiresBatch ? null : 0,
    });
    setProductEditorOpen(true);
    setSpeciesCustom(false);
    setSizeCustom(false);
    setActionError("");
  }

  function openEdit(product: Product) {
    setEditing(product);
    setProductEditorOpen(true);
    setForm({
      category_id: product.category_id,
      sku: product.sku,
      name: product.name,
      tracking_mode: product.tracking_mode,
      species: product.species ?? "",
      size_label: product.size_label ?? "",
      variant_label: product.variant_label ?? "",
      unit: product.tracking_mode === "BATCH_TRACKED" ? "ekor" : product.unit,
      unit_price: String(product.unit_price),
      stock_quantity:
        product.stock_quantity === null ? null : String(product.stock_quantity),
    });
    setSpeciesCustom(false);
    setSizeCustom(false);
    setActionError("");
  }

  function closeProductEditor() {
    setProductEditorOpen(false);
    setEditing(null);
    setForm(emptyForm);
    setActionError("");
    setSpeciesCustom(false);
    setSizeCustom(false);
  }

  async function saveProduct() {
    if (!session || !canManage || saving) return;
    const unitPrice = Number(form.unit_price);
    if (
      !Number.isFinite(unitPrice) ||
      unitPrice <= 0 ||
      unitPrice > 10_000_000 ||
      Math.abs(unitPrice * 100 - Math.round(unitPrice * 100)) >= 1e-8 ||
      (form.tracking_mode === "BATCH_TRACKED" && !Number.isInteger(unitPrice))
    ) {
      setActionError(
        form.tracking_mode === "BATCH_TRACKED"
          ? "Harga produk batch harus bilangan bulat antara Rp1 dan Rp10.000.000."
          : "Harga produk umum harus antara Rp0,01 dan Rp10.000.000,00 dengan maksimal dua desimal.",
      );
      return;
    }
    if (
      form.tracking_mode === "BATCH_TRACKED" &&
      (!form.species.trim() || !form.size_label.trim())
    ) {
      setActionError("Produk batch memerlukan jenis dan ukuran ikan.");
      return;
    }
    if (
      form.tracking_mode === "NON_BATCH" &&
      (form.stock_quantity === "" ||
        form.stock_quantity === null ||
        Number(form.stock_quantity) < 0)
    ) {
      setActionError(
        "Produk non-batch memerlukan stok awal yang tidak negatif.",
      );
      return;
    }

    const payload = {
      category_id: form.category_id,
      sku: form.sku.trim() || undefined,
      name: form.name.trim(),
      tracking_mode: form.tracking_mode,
      species:
        form.tracking_mode === "BATCH_TRACKED"
          ? normalizeBatchSpecies(form.species)
          : null,
      size_label:
        form.tracking_mode === "BATCH_TRACKED"
          ? normalizeBatchSize(form.size_label)
          : null,
      variant_label: form.variant_label.trim() || null,
      unit: form.tracking_mode === "BATCH_TRACKED" ? "ekor" : form.unit.trim(),
      unit_price: unitPrice,
      ...(editing && form.tracking_mode === "NON_BATCH"
        ? {}
        : {
            stock_quantity:
              form.tracking_mode === "NON_BATCH"
                ? Number(form.stock_quantity)
                : null,
          }),
      is_active: editing?.is_active ?? true,
    };
    const parsedProduct = editing
      ? updateProductSchema.safeParse(payload)
      : createProductSchema.safeParse(payload);
    if (!parsedProduct.success) {
      setActionError("Periksa kembali kategori, SKU, satuan, stok, dan harga.");
      return;
    }

    setSaving(true);
    setActionError("");
    try {
      await apiRequest(
        editing ? `/pos/products/${editing.id}` : "/pos/products",
        {
          method: editing ? "PATCH" : "POST",
          token: session.accessToken,
          headers: { "Idempotency-Key": generateUuidV4() },
          body: JSON.stringify(parsedProduct.data),
        },
      );
      closeProductEditor();
      setReload((value) => value + 1);
    } catch (caught) {
      setActionError(
        caught instanceof ApiClientError
          ? caught.code === categoryInactiveCode
            ? "Produk tidak dapat diaktifkan karena kategorinya masih diarsipkan. Aktifkan kategori terkait terlebih dahulu."
            : caught.message
          : "Produk belum dapat disimpan.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function archiveProduct(product: Product) {
    if (!session || !canManage) return;
    if (!window.confirm(`Arsipkan produk ${product.name}?`)) return;
    setSaving(true);
    setActionError("");
    try {
      await apiRequest(`/pos/products/${product.id}`, {
        method: "DELETE",
        token: session.accessToken,
        headers: { "Idempotency-Key": generateUuidV4() },
      });
      setReload((value) => value + 1);
    } catch (caught) {
      setActionError(
        caught instanceof ApiClientError
          ? caught.message
          : "Produk belum dapat diarsipkan.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function restoreProduct(product: Product) {
    if (!session || !canManage || saving) return;
    setSaving(true);
    setActionError("");
    try {
      await apiRequest(`/pos/products/${product.id}`, {
        method: "PATCH",
        token: session.accessToken,
        headers: { "Idempotency-Key": generateUuidV4() },
        body: JSON.stringify({ is_active: true }),
      });
      setReload((value) => value + 1);
    } catch (caught) {
      setActionError(
        caught instanceof ApiClientError
          ? caught.code === categoryInactiveCode
            ? "Produk tidak dapat diaktifkan karena kategorinya masih diarsipkan. Aktifkan kategori terkait terlebih dahulu."
            : caught.message
          : "Produk belum dapat diaktifkan kembali.",
      );
    } finally {
      setSaving(false);
    }
  }

  function openStockAdjustment(product: Product) {
    stockAdjustmentAttempt.current = null;
    setStockAdjustment({
      product,
      adjustment_type: "RESTOCK",
      quantity_delta: "",
      reason: "",
    });
    setStockAdjustmentError("");
  }

  function closeStockAdjustment() {
    if (stockAdjustmentSaving) return;
    setStockAdjustment(null);
    setStockAdjustmentError("");
    stockAdjustmentAttempt.current = null;
  }

  async function submitStockAdjustment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session || !stockAdjustment || stockAdjustmentSaving) return;
    const inputDelta = Number(stockAdjustment.quantity_delta);
    const quantityDelta = Number.isFinite(inputDelta)
      ? Math.round(inputDelta * 100) / 100
      : 0;
    const payload: AdjustProductStockInput = {
      adjustment_type: stockAdjustment.adjustment_type,
      quantity_delta: quantityDelta,
      reason: stockAdjustment.reason.trim(),
    };
    const parsedAdjustment = adjustProductStockSchema.safeParse(payload);
    const stockAfter =
      Math.round(
        ((stockAdjustment.product.stock_quantity ?? 0) + quantityDelta) * 100,
      ) / 100;
    if (
      !parsedAdjustment.success ||
      quantityDelta === 0 ||
      stockAfter < 0 ||
      (stockAdjustment.adjustment_type === "RESTOCK" && quantityDelta < 0)
    ) {
      setStockAdjustmentError(
        stockAfter < 0
          ? "Stok setelah penyesuaian tidak boleh kurang dari nol."
          : "Isi jumlah perubahan yang valid dan alasan 3–250 karakter.",
      );
      return;
    }

    const fingerprint = JSON.stringify(parsedAdjustment.data);
    // UUID yang sama dipakai untuk retry selama isi payload tidak berubah.
    if (stockAdjustmentAttempt.current?.fingerprint !== fingerprint) {
      stockAdjustmentAttempt.current = {
        fingerprint,
        key: generateUuidV4(),
      };
    }

    setStockAdjustmentSaving(true);
    setStockAdjustmentError("");
    try {
      await apiRequest(
        `/pos/products/${stockAdjustment.product.id}/stock-adjustments`,
        {
          method: "POST",
          token: session.accessToken,
          headers: {
            "Idempotency-Key": stockAdjustmentAttempt.current.key,
          },
          body: JSON.stringify(parsedAdjustment.data),
        },
      );
      setStockAdjustment(null);
      stockAdjustmentAttempt.current = null;
      setReload((value) => value + 1);
    } catch (caught) {
      setStockAdjustmentError(
        caught instanceof ApiClientError
          ? caught.message
          : "Penyesuaian stok belum dapat disimpan.",
      );
    } finally {
      setStockAdjustmentSaving(false);
    }
  }

  function changeProductCategory(categoryId: string) {
    const nextCategory = categories.find(
      (category) => category.id === categoryId,
    );
    setForm((current) => {
      const currentCategory = categories.find(
        (category) => category.id === current.category_id,
      );
      if (!nextCategory) return { ...current, category_id: categoryId };
      const requiresBatch = nextCategory.requires_batch;
      const modeChanged =
        current.tracking_mode !==
        (requiresBatch ? "BATCH_TRACKED" : "NON_BATCH");
      const categoryModeChanged =
        currentCategory !== undefined &&
        currentCategory.requires_batch !== requiresBatch;
      if (!modeChanged && !categoryModeChanged) {
        return { ...current, category_id: categoryId };
      }

      // Saat kategori berganti mode, buang nilai kondisional dari mode sebelumnya.
      return {
        ...current,
        category_id: categoryId,
        tracking_mode: requiresBatch ? "BATCH_TRACKED" : "NON_BATCH",
        species: "",
        size_label: "",
        unit: requiresBatch ? "ekor" : "",
        stock_quantity: requiresBatch ? null : 0,
      };
    });
    setSpeciesCustom(false);
    setSizeCustom(false);
  }

  const filtered = products.filter((product) => {
    const matchesSearch =
      `${product.sku} ${product.name} ${product.species ?? ""}`
        .toLowerCase()
        .includes(search.toLowerCase());
    const matchesCategory =
      !categoryFilter || product.category_id === categoryFilter;
    return (
      product.is_active === (productStatus === "active") &&
      matchesSearch &&
      matchesCategory
    );
  });
  const visibleCategories = categories.filter(
    (category) => category.is_active === (categoryStatus === "active"),
  );
  const currentStock = stockAdjustment?.product.stock_quantity ?? 0;
  const enteredDelta = Number(stockAdjustment?.quantity_delta ?? "");
  const roundedDelta = Number.isFinite(enteredDelta)
    ? Math.round(enteredDelta * 100) / 100
    : 0;
  // Preview mengikuti presisi dua desimal yang dipakai untuk kuantitas stok.
  const previewStock =
    Math.round((currentStock + roundedDelta) * 100) / 100;

  return (
    <div>
      <PageHeader
        eyebrow="POS · Katalog"
        title="Manajemen produk & harga"
        description="Kelola kategori, produk batch, stok barang umum, dan harga satuan kasir."
        action={
          canManage ? (
            <Button type="button" onClick={openCreate}>
              <Plus className="size-4" /> Tambah produk
            </Button>
          ) : null
        }
      />

      <section className="mb-5 flex flex-wrap items-end gap-3 border-b border-border pb-5">
        <Field id="catalog-search" label="Cari produk">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
            <Input
              id="catalog-search"
              className="pl-9"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="SKU, nama, atau jenis ikan"
            />
          </div>
        </Field>
        <Field id="catalog-category" label="Kategori">
          <Select
            id="catalog-category"
            value={categoryFilter}
            onChange={(event) => setCategoryFilter(event.target.value)}
          >
            <option value="">Semua kategori</option>
            {categories
              .filter((category) => category.is_active)
              .map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
          </Select>
        </Field>
        <Button
          variant="secondary"
          type="button"
          onClick={() => setReload((value) => value + 1)}
        >
          <RefreshCw className="size-4" />
          Muat ulang
        </Button>
      </section>

      {actionError && !productEditorOpen ? (
        <p className="mb-4 border border-danger/30 bg-red-50 px-3 py-2 text-sm text-danger" role="alert">
          {actionError}
        </p>
      ) : null}

      {canManage ? (
        <section className="mb-6 border-y border-border bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
            <h2 className="font-bold text-marine">Kategori produk</h2>
            <div className="flex flex-wrap items-center gap-2">
              <div
                className="flex min-h-11 items-center gap-1"
                aria-label="Filter status kategori"
              >
                {(["active", "archived"] as const).map((status) => (
                  <Button
                    key={status}
                    type="button"
                    variant={categoryStatus === status ? "primary" : "secondary"}
                    aria-pressed={categoryStatus === status}
                    onClick={() => setCategoryStatus(status)}
                  >
                    {status === "active" ? "Aktif" : "Diarsipkan"}
                  </Button>
                ))}
              </div>
              <Button
                type="button"
                variant="secondary"
                className="min-h-11"
                onClick={openCreateCategory}
              >
                <Plus className="size-4" aria-hidden="true" />
                Tambah kategori
              </Button>
            </div>
          </div>
          {categoryEditorOpen ? (
            <div className="border-b border-border bg-[#f7f9fb] px-4 py-4">
              <h3 className="font-semibold text-marine">
                {editingCategory ? "Ubah kategori" : "Kategori baru"}
              </h3>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <Field id="category-name" label="Nama kategori" required>
                  <Input
                    id="category-name"
                    value={categoryForm.name}
                    onChange={(event) =>
                      setCategoryForm((value) => ({
                        ...value,
                        name: event.target.value,
                      }))
                    }
                  />
                </Field>
                <Field id="category-code" label="Kode kategori">
                  <Input
                    id="category-code"
                    value={categoryForm.code}
                    onChange={(event) =>
                      setCategoryForm((value) => ({
                        ...value,
                        code: event.target.value.toUpperCase(),
                      }))
                    }
                    placeholder="Kosongkan untuk dibuat otomatis oleh sistem"
                  />
                </Field>
                <label className="flex min-h-11 items-center gap-2 text-sm text-marine sm:col-span-2">
                  <input
                    type="checkbox"
                    checked={categoryForm.requires_batch}
                    onChange={(event) =>
                      setCategoryForm((value) => ({
                        ...value,
                        requires_batch: event.target.checked,
                      }))
                    }
                  />
                  Kategori memerlukan pelacakan batch
                </label>
              </div>
              {categoryError ? (
                <p className="mt-3 text-sm text-danger" role="alert">
                  {categoryError}
                </p>
              ) : null}
              <div className="mt-4 flex justify-end gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={categorySaving}
                  onClick={() => {
                    setCategoryEditorOpen(false);
                    setEditingCategory(null);
                    setCategoryError("");
                  }}
                >
                  Batal
                </Button>
                <Button
                  type="button"
                  className="min-h-11"
                  disabled={categorySaving}
                  onClick={() => void saveCategory()}
                >
                  {categorySaving ? "Menyimpan…" : "Simpan kategori"}
                </Button>
              </div>
            </div>
          ) : null}
          {categoryError && !categoryEditorOpen ? (
            <p
              className="border-b border-border px-4 py-3 text-sm text-danger"
              role="alert"
            >
              {categoryError}
            </p>
          ) : null}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="bg-[#edf2f6] text-xs font-bold uppercase text-slate-600">
                <tr>
                  <th scope="col" className="px-4 py-3">
                    Kategori
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Kode
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Pelacakan
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Status
                  </th>
                  <th scope="col" className="px-4 py-3 text-right">
                    Aksi
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {visibleCategories.map((category) => (
                  <tr key={category.id}>
                    <td className="px-4 py-3 font-semibold text-marine">
                      {category.name}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs">
                      {category.code}
                    </td>
                    <td className="px-4 py-3">
                      {category.requires_batch ? "Batch" : "Non-batch"}
                    </td>
                    <td className="px-4 py-3">
                      {category.is_active ? "Aktif" : "Diarsipkan"}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-2">
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={categorySaving}
                          onClick={() => openEditCategory(category)}
                        >
                          <Pencil className="size-4" aria-hidden="true" />
                          Ubah
                        </Button>
                        <Button
                          type="button"
                          variant={category.is_active ? "danger" : "secondary"}
                          disabled={categorySaving}
                          onClick={() => void toggleCategoryActive(category)}
                        >
                          <Archive className="size-4" aria-hidden="true" />
                          {category.is_active ? "Arsipkan" : "Aktifkan Kembali"}
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
                {!loading && visibleCategories.length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="px-4 py-6 text-center text-slate-500"
                    >
                      Tidak ada kategori pada status ini.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <div
        className="mb-4 flex min-h-11 items-center gap-1"
        aria-label="Filter status produk"
      >
        {(["active", "archived"] as const).map((status) => (
          <Button
            key={status}
            type="button"
            variant={productStatus === status ? "primary" : "secondary"}
            aria-pressed={productStatus === status}
            onClick={() => setProductStatus(status)}
          >
            {status === "active" ? "Aktif" : "Diarsipkan"}
          </Button>
        ))}
      </div>

      {loading ? <TableSkeleton /> : null}
      {!loading && error ? (
        <ErrorState
          message={error}
          onRetry={() => setReload((value) => value + 1)}
        />
      ) : null}
      {!loading && !error && filtered.length === 0 ? (
        <EmptyState
          title="Produk tidak ditemukan"
          description={
            productStatus === "archived"
              ? "Tidak ada produk diarsipkan yang sesuai dengan filter."
              : "Tambah produk baru atau ubah filter pencarian."
          }
        />
      ) : null}

      {!loading && !error && filtered.length > 0 ? (
        <section className="overflow-x-auto border-y border-border bg-white">
          <table className="w-full min-w-[980px] text-left text-sm">
            <thead className="bg-[#edf2f6] text-xs font-bold uppercase text-slate-600">
              <tr>
                <th className="px-4 py-3">SKU / Produk</th>
                <th className="px-4 py-3">Kategori</th>
                <th className="px-4 py-3">Pelacakan</th>
                <th className="px-4 py-3">Jenis / Ukuran</th>
                <th className="px-4 py-3 text-right">Stok</th>
                <th className="px-4 py-3 text-right">Harga</th>
                {canManage ? <th className="px-4 py-3" /> : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filtered.map((product) => (
                <tr key={product.id}>
                  <td className="px-4 py-3">
                    <p className="font-mono text-xs text-slate-500">
                      {product.sku}
                    </p>
                    <p className="font-bold text-marine">{product.name}</p>
                    {product.variant_label ? (
                      <p className="text-xs text-slate-600">
                        Varian: {product.variant_label}
                      </p>
                    ) : null}
                  </td>
                  <td className="px-4 py-3">{product.category_name}</td>
                  <td className="px-4 py-3">
                    <span className="text-xs font-bold">
                      {product.tracking_mode}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    {product.tracking_mode === "BATCH_TRACKED"
                      ? `${product.species ?? "—"} / ${product.size_label ?? "—"}`
                      : "—"}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {product.tracking_mode === "NON_BATCH"
                      ? `${product.stock_quantity ?? 0} ${product.unit}`
                      : "Dari batch"}
                  </td>
                  <td className="px-4 py-3 text-right font-bold tabular-nums text-marine">
                    {product.tracking_mode === "NON_BATCH"
                      ? formatRupiah(product.unit_price)
                      : formatPosRupiah(product.unit_price)}
                  </td>
                  {canManage ? (
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-2">
                        {product.is_active ? (
                          <>
                            <Button
                              variant="secondary"
                              type="button"
                              onClick={() => openEdit(product)}
                            >
                              <Pencil className="size-4" aria-hidden="true" />
                              Ubah
                            </Button>
                            {product.tracking_mode === "NON_BATCH" ? (
                              <Button
                                variant="secondary"
                                type="button"
                                onClick={() => openStockAdjustment(product)}
                              >
                                <Plus className="size-4" aria-hidden="true" />
                                Tambah / Koreksi Stok
                              </Button>
                            ) : null}
                            <Button
                              variant="danger"
                              type="button"
                              onClick={() => void archiveProduct(product)}
                            >
                              <Archive className="size-4" aria-hidden="true" />
                              Arsipkan
                            </Button>
                          </>
                        ) : (
                          <Button
                            variant="secondary"
                            type="button"
                            disabled={saving}
                            onClick={() => void restoreProduct(product)}
                          >
                            Aktifkan Kembali
                          </Button>
                        )}
                      </div>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}

      {productEditorOpen ? (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-marine/35 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto border border-border bg-white p-5">
            <h2 className="font-bold text-marine">
              {editing ? "Edit produk" : "Tambah produk"}
            </h2>
            {speciesError ? (
              <div
                className="mt-3 flex flex-wrap items-center justify-between gap-2 border border-danger/30 bg-red-50 px-3 py-2 text-sm text-danger"
                role="alert"
              >
                <span>{speciesError}</span>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setSpeciesReload((value) => value + 1)}
                >
                  Coba lagi
                </Button>
              </div>
            ) : null}
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <Field id="product-category" label="Kategori" required>
                <Select
                  id="product-category"
                  value={form.category_id}
                  onChange={(event) =>
                    changeProductCategory(event.target.value)
                  }
                >
                  <option value="">Pilih kategori</option>
                  {categories
                    .filter((category) => category.is_active)
                    .map((category) => (
                      <option key={category.id} value={category.id}>
                        {category.name}
                      </option>
                    ))}
                </Select>
              </Field>
              <Field
                id="product-mode"
                label="Mode pelacakan (ditentukan kategori)"
              >
                <Select
                  id="product-mode"
                  value={form.tracking_mode}
                  disabled
                >
                  <option value="BATCH_TRACKED">Batch ikan</option>
                  <option value="NON_BATCH">Barang umum</option>
                </Select>
              </Field>
              <Field id="product-sku" label="SKU produk">
                <Input
                  id="product-sku"
                  value={form.sku}
                  onChange={(event) =>
                    setForm((value) => ({ ...value, sku: event.target.value }))
                  }
                  placeholder="Kosongkan untuk dibuat otomatis oleh sistem"
                />
              </Field>
              <Field id="product-name" label="Nama produk">
                <Input
                  id="product-name"
                  value={form.name}
                  onChange={(event) =>
                    setForm((value) => ({ ...value, name: event.target.value }))
                  }
                />
              </Field>
              <Field id="product-variant" label="Varian">
                <Input
                  id="product-variant"
                  value={form.variant_label}
                  onChange={(event) =>
                    setForm((value) => ({
                      ...value,
                      variant_label: event.target.value,
                    }))
                  }
                  placeholder="Hitam, Merah, atau kemasan 1 Kg"
                />
              </Field>
              {form.tracking_mode === "BATCH_TRACKED" ? (
                <>
                  <Field id="product-species" label="Jenis ikan">
                    <Select
                      id="product-species"
                      value={speciesCustom ? "__custom__" : form.species}
                      disabled={speciesLoading}
                      onChange={(event) => {
                        if (event.target.value === "__custom__") {
                          setSpeciesCustom(true);
                          setForm((value) => ({ ...value, species: "" }));
                        } else {
                          setSpeciesCustom(false);
                          setForm((value) => ({
                            ...value,
                            species: event.target.value,
                          }));
                        }
                      }}
                    >
                      <option value="">
                        {speciesLoading ? "Memuat spesies…" : "Pilih spesies"}
                      </option>
                      {speciesOptions.map((species) => (
                        <option key={species.id} value={species.species_name}>
                          {species.species_name}
                        </option>
                      ))}
                      <option value="__custom__">Tambah baru...</option>
                    </Select>
                    {speciesCustom ? (
                      <Input
                        aria-label="Nama spesies baru"
                        value={form.species}
                        onChange={(event) =>
                          setForm((value) => ({
                            ...value,
                            species: event.target.value,
                          }))
                        }
                        placeholder="Masukkan nama spesies"
                      />
                    ) : null}
                  </Field>
                  <Field id="product-size" label="Ukuran ikan">
                    <Select
                      id="product-size"
                      value={sizeCustom ? "__custom__" : form.size_label}
                      onChange={(event) => {
                        if (event.target.value === "__custom__") {
                          setSizeCustom(true);
                          setForm((value) => ({ ...value, size_label: "" }));
                        } else {
                          setSizeCustom(false);
                          setForm((value) => ({
                            ...value,
                            size_label: event.target.value,
                          }));
                        }
                      }}
                    >
                      <option value="">Pilih ukuran</option>
                      {FISH_SIZES.map((size) => (
                        <option key={size} value={size}>
                          {size}
                        </option>
                      ))}
                      <option value="__custom__">Tambah baru...</option>
                    </Select>
                    {sizeCustom ? (
                      <Input
                        aria-label="Ukuran ikan baru"
                        value={form.size_label}
                        onChange={(event) =>
                          setForm((value) => ({
                            ...value,
                            size_label: event.target.value,
                          }))
                        }
                        placeholder="Contoh: 3-5 cm"
                      />
                    ) : null}
                  </Field>
                </>
              ) : (
                <Field
                  id="product-stock"
                  label={editing ? "Stok saat ini" : "Stok awal barang"}
                  {...(editing
                    ? {
                        hint: "Stok hanya dapat diubah melalui penyesuaian stok beraudit.",
                      }
                    : {})}
                >
                  <Input
                    id="product-stock"
                    type="number"
                    min={0}
                    step="0.01"
                    value={form.stock_quantity ?? ""}
                    readOnly={Boolean(editing)}
                    onChange={(event) =>
                      setForm((value) => ({
                        ...value,
                        stock_quantity: event.target.value,
                      }))
                    }
                  />
                </Field>
              )}
              <Field
                id="product-unit"
                label="Satuan"
                hint={
                  form.tracking_mode === "BATCH_TRACKED"
                    ? "Satuan batch wajib ekor."
                    : "Contoh: kg, paket, atau pcs."
                }
              >
                <Input
                  id="product-unit"
                  value={form.unit}
                  readOnly={form.tracking_mode === "BATCH_TRACKED"}
                  onChange={(event) =>
                    setForm((value) => ({
                      ...value,
                      unit: event.target.value,
                    }))
                  }
                />
              </Field>
              <Field id="product-price" label="Harga satuan">
                <Input
                  id="product-price"
                  type="number"
                  min={form.tracking_mode === "BATCH_TRACKED" ? 1 : 0.01}
                  max="10000000"
                  step={form.tracking_mode === "BATCH_TRACKED" ? 1 : "0.01"}
                  value={form.unit_price}
                  onChange={(event) =>
                    setForm((value) => ({
                      ...value,
                      unit_price: event.target.value,
                    }))
                  }
                />
              </Field>
            </div>
            {actionError ? (
              <p className="mt-3 text-sm text-danger" role="alert">
                {actionError}
              </p>
            ) : null}
            <div className="mt-5 flex justify-end gap-2">
              <Button
                variant="secondary"
                type="button"
                onClick={closeProductEditor}
              >
                Batal
              </Button>
              <Button
                type="button"
                disabled={saving || !canManage}
                onClick={() => void saveProduct()}
              >
                {saving ? "Menyimpan…" : "Simpan"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {stockAdjustment ? (
        <div
          className="fixed inset-0 z-[60] grid place-items-center bg-marine/35 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="stock-adjustment-title"
        >
          <form
            className="w-full max-w-lg border border-border bg-white p-5"
            onSubmit={submitStockAdjustment}
          >
            <h2
              id="stock-adjustment-title"
              className="font-bold text-marine"
            >
              Penyesuaian stok: {stockAdjustment.product.name}
            </h2>
            <div className="mt-4 grid gap-3">
              <Field id="stock-adjustment-type" label="Jenis penyesuaian">
                <Select
                  id="stock-adjustment-type"
                  value={stockAdjustment.adjustment_type}
                  onChange={(event) =>
                    setStockAdjustment((current) =>
                      current
                        ? {
                            ...current,
                            adjustment_type: event.target.value as
                              | "RESTOCK"
                              | "CORRECTION",
                          }
                        : current,
                    )
                  }
                >
                  <option value="RESTOCK">Penambahan Stok Masuk</option>
                  <option value="CORRECTION">Koreksi Stok</option>
                </Select>
              </Field>
              <Field
                id="stock-adjustment-delta"
                label="Jumlah perubahan"
                hint={
                  stockAdjustment.adjustment_type === "RESTOCK"
                    ? "Masukkan jumlah positif."
                    : "Gunakan nilai negatif untuk mengurangi stok."
                }
              >
                <Input
                  id="stock-adjustment-delta"
                  type="number"
                  inputMode="decimal"
                  min={
                    stockAdjustment.adjustment_type === "RESTOCK"
                      ? "0.01"
                      : undefined
                  }
                  step="0.01"
                  value={stockAdjustment.quantity_delta}
                  onChange={(event) =>
                    setStockAdjustment((current) =>
                      current
                        ? { ...current, quantity_delta: event.target.value }
                        : current,
                    )
                  }
                  required
                />
              </Field>
              <p className="border border-border bg-[#f7f9fb] px-3 py-2 text-sm text-marine tabular-nums">
                Stok saat ini {currentStock.toFixed(2)} {stockAdjustment.product.unit}
                <span aria-hidden="true"> → </span>
                Stok setelah penyesuaian {previewStock.toFixed(2)} {stockAdjustment.product.unit}
              </p>
              <Field
                id="stock-adjustment-reason"
                label="Alasan penyesuaian"
                hint="Wajib 3–250 karakter."
                required
              >
                <Input
                  id="stock-adjustment-reason"
                  value={stockAdjustment.reason}
                  minLength={3}
                  maxLength={250}
                  onChange={(event) =>
                    setStockAdjustment((current) =>
                      current ? { ...current, reason: event.target.value } : current,
                    )
                  }
                  required
                />
              </Field>
            </div>
            {stockAdjustmentError ? (
              <p className="mt-3 text-sm text-danger" role="alert">
                {stockAdjustmentError}
              </p>
            ) : null}
            <div className="mt-5 flex justify-end gap-2">
              <Button
                variant="secondary"
                type="button"
                disabled={stockAdjustmentSaving}
                onClick={closeStockAdjustment}
              >
                Batal
              </Button>
              <Button
                type="submit"
                disabled={
                  stockAdjustmentSaving ||
                  roundedDelta === 0 ||
                  previewStock < 0 ||
                  (stockAdjustment.adjustment_type === "RESTOCK" &&
                    roundedDelta < 0) ||
                  stockAdjustment.reason.trim().length < 3 ||
                  stockAdjustment.reason.trim().length > 250
                }
              >
                {stockAdjustmentSaving ? "Menyimpan…" : "Simpan penyesuaian"}
              </Button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
