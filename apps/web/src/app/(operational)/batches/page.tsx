"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus, RefreshCw } from "lucide-react";
import {
  FISH_SIZES,
  batchListQuerySchema,
  receiveFishSchema,
} from "@pfi/shared";
import { Button } from "@/components/ui/button";
import {
  EmptyState,
  ErrorState,
  TableSkeleton,
} from "@/components/ui/data-states";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { PageHeader } from "@/components/page-header";
import { PaginationControls } from "@/components/pagination-controls";
import { StatusBadge } from "@/components/ui/badge";
import { useAuth } from "@/features/auth/auth-provider";
import type {
  BatchItem,
  PaginationData,
  SpeciesItem,
} from "@/features/receiving/types";
import { SaleReadinessBadge } from "@/features/pos/v46-batch-readiness";
import { ApiClientError, apiRequest } from "@/lib/api";
import {
  formatBusinessDate,
  formatInteger,
  formatRupiah,
  todayJakarta,
} from "@/lib/format";
import { generateUuidV4 } from "@/lib/uuid";

type ReceivingValues = {
  species_id: string;
  entry_date: string;
  quantity: string;
  purchase_capital: string;
  shipping_capital: string;
  weight_sample_per_500: string;
  fish_size: string;
};

type ReceivingAttempt = { fingerprint: string; key: string };

function emptyReceivingValues(): ReceivingValues {
  return {
    species_id: "",
    entry_date: todayJakarta(),
    quantity: "",
    purchase_capital: "",
    shipping_capital: "",
    weight_sample_per_500: "",
    fish_size: "",
  };
}

function normalizeDecimalInput(value: string): string {
  return value.trim().replace(",", ".");
}

export default function BatchesPage() {
  const { session } = useAuth();
  const router = useRouter();
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [status, setStatus] = useState("");
  const [result, setResult] = useState<PaginationData<BatchItem> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [selected, setSelected] = useState<BatchItem | null>(null);
  const [nextReadiness, setNextReadiness] = useState<
    "BELUM_SIAP" | "SIAP_JUAL"
  >("SIAP_JUAL");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState("");
  const [receivingOpen, setReceivingOpen] = useState(false);
  const [receivingValues, setReceivingValues] =
    useState<ReceivingValues>(emptyReceivingValues);
  const [species, setSpecies] = useState<SpeciesItem[]>([]);
  const [speciesLoading, setSpeciesLoading] = useState(false);
  const [speciesError, setSpeciesError] = useState("");
  const [speciesReload, setSpeciesReload] = useState(0);
  const [receivingError, setReceivingError] = useState("");
  const [receivingSaving, setReceivingSaving] = useState(false);
  const receivingAttempt = useRef<ReceivingAttempt | null>(null);
  const canCreate =
    session?.user.role === "Owner" ||
    session?.user.role === "Admin Operasional" ||
    session?.user.role === "Kepala Budidaya";
  const canManageReadiness =
    session?.user.role === "Owner" || session?.user.role === "Kepala Budidaya";
  // RBAC: only batch operations roles can view this page.
  const isAllowed =
    session?.user.role === "Owner" ||
    session?.user.role === "Admin Operasional" ||
    session?.user.role === "Kepala Budidaya";

  useEffect(() => {
    if (!session) return;
    if (!isAllowed) router.replace("/pos");
  }, [isAllowed, router, session]);

  useEffect(() => {
    if (!session) return;
    if (!isAllowed) {
      router.replace("/pos");
      return;
    }
    let active = true;
    setLoading(true);
    setError("");
    const raw = batchListQuerySchema.safeParse({
      page: String(page),
      limit: String(limit),
      ...(status ? { status } : {}),
    });
    if (!raw.success) {
      setLoading(false);
      setError("Filter batch tidak valid.");
      return () => {
        active = false;
      };
    }
    const params = new URLSearchParams({
      page: String(page),
      limit: String(limit),
      ...(status ? { status } : {}),
    });
    apiRequest<PaginationData<BatchItem>>(`/batches?${params.toString()}`, {
      token: session.accessToken,
    })
      .then((response) => {
        if (active) setResult(response.data);
      })
      .catch((caught) => {
        if (active)
          setError(
            caught instanceof ApiClientError
              ? caught.message
              : "Data batch tidak dapat dimuat.",
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isAllowed, limit, page, reload, router, session, status]);

  useEffect(() => {
    if (!receivingOpen || !session) return;
    let active = true;
    setSpeciesLoading(true);
    setSpeciesError("");
    apiRequest<SpeciesItem[]>("/fish-species", { token: session.accessToken })
      .then((response) => {
        if (active) setSpecies(response.data);
      })
      .catch((caught: unknown) => {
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
  }, [receivingOpen, session, speciesReload]);

  function openReceiving() {
    receivingAttempt.current = null;
    setReceivingValues(emptyReceivingValues());
    setReceivingError("");
    setReceivingOpen(true);
  }

  function closeReceiving() {
    if (receivingSaving) return;
    receivingAttempt.current = null;
    setReceivingOpen(false);
    setReceivingError("");
  }

  async function submitReceiving(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session || receivingSaving) return;
    const parsed = receiveFishSchema.safeParse({
      species_id: receivingValues.species_id,
      entry_date: receivingValues.entry_date,
      quantity: Number(receivingValues.quantity),
      purchase_capital: normalizeDecimalInput(receivingValues.purchase_capital),
      shipping_capital: normalizeDecimalInput(receivingValues.shipping_capital),
      weight_sample_per_500: receivingValues.weight_sample_per_500
        ? normalizeDecimalInput(receivingValues.weight_sample_per_500)
        : undefined,
      fish_size: receivingValues.fish_size,
    });
    if (!parsed.success) {
      setReceivingError(
        "Periksa kembali tanggal, jumlah, modal, sampel berat, dan ukuran ikan.",
      );
      return;
    }

    const fingerprint = JSON.stringify(parsed.data);
    // Keep retries idempotent while the submitted form payload is unchanged.
    if (
      !receivingAttempt.current ||
      receivingAttempt.current.fingerprint !== fingerprint
    ) {
      receivingAttempt.current = { fingerprint, key: generateUuidV4() };
    }

    setReceivingSaving(true);
    setReceivingError("");
    try {
      await apiRequest("/fish-entries", {
        method: "POST",
        token: session.accessToken,
        headers: { "Idempotency-Key": receivingAttempt.current.key },
        body: JSON.stringify(parsed.data),
      });
      receivingAttempt.current = null;
      setReceivingOpen(false);
      setReceivingValues(emptyReceivingValues());
      setReload((value) => value + 1);
    } catch (caught) {
      setReceivingError(
        caught instanceof ApiClientError
          ? caught.message
          : "Penerimaan belum dapat dipastikan tersimpan. Periksa koneksi lalu coba lagi.",
      );
    } finally {
      setReceivingSaving(false);
    }
  }

  async function openReadiness(batch: BatchItem) {
    if (!session || !isAllowed) return;
    setActionError("");
    setNote("");
    const detail = await apiRequest<BatchItem>(
      `/batches/${encodeURIComponent(batch.batch.id)}`,
      { token: session.accessToken },
    ).catch(() => null);
    const latest = detail?.data ?? batch;
    setSelected(latest);
    setNextReadiness(
      latest.batch.sale_readiness === "SIAP_JUAL" ? "BELUM_SIAP" : "SIAP_JUAL",
    );
  }

  async function saveReadiness() {
    if (!session || !selected || saving) return;
    setSaving(true);
    setActionError("");
    try {
      await apiRequest(
        `/batches/${encodeURIComponent(selected.batch.id)}/sale-readiness`,
        {
          method: "PATCH",
          token: session.accessToken,
          headers: { "Idempotency-Key": generateUuidV4() },
          body: JSON.stringify({
            saleReadiness: nextReadiness,
            note: note.trim() || undefined,
          }),
        },
      );
      setSelected(null);
      setNote("");
      setReload((value) => value + 1);
    } catch (caught) {
      setActionError(
        caught instanceof ApiClientError
          ? caught.message
          : "Kesiapan jual belum dapat diperbarui.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <PageHeader
        eyebrow="Penerimaan · Batch"
        title="Daftar batch"
        description="Telusuri penerimaan ikan, stok, status batch, dan kesiapan jual."
        action={
          canCreate ? (
            <Button type="button" onClick={openReceiving}>
              <Plus className="size-4" aria-hidden="true" />
              Penerimaan baru
            </Button>
          ) : null
        }
      />
      <section className="mb-5 flex flex-wrap items-end gap-3 border-b border-border pb-5">
        <Field id="batch-status" label="Status batch">
          <Select
            id="batch-status"
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setPage(1);
            }}
          >
            <option value="">Semua status</option>
            <option value="active">Aktif</option>
            <option value="completed">Selesai</option>
            <option value="voided">VOID</option>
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
      <section className="border-y border-border bg-white">
        {loading ? <TableSkeleton /> : null}
        {!loading && error ? (
          <ErrorState
            message={error}
            onRetry={() => setReload((value) => value + 1)}
          />
        ) : null}
        {!loading && !error && result?.items.length === 0 ? (
          <EmptyState
            title="Belum ada batch"
            description="Ubah filter atau catat penerimaan baru."
          />
        ) : null}
        {!loading && !error && result && result.items.length > 0 ? (
          <>
            <div className="max-w-full overflow-x-auto">
              <table className="w-full min-w-[920px] border-collapse text-left text-sm">
                <thead className="bg-[#edf2f6] text-xs font-bold uppercase text-slate-600">
                  <tr>
                    <th className="px-4 py-3">Kode</th>
                    <th className="px-4 py-3">Spesies / ukuran</th>
                    <th className="px-4 py-3">Tanggal</th>
                    <th className="px-4 py-3 text-right">Stok</th>
                    <th className="px-4 py-3">Status batch</th>
                    <th className="px-4 py-3">Kesiapan jual</th>
                    <th className="px-4 py-3">
                      <span className="sr-only">Aksi</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {result.items.map((item) => (
                    <tr key={item.batch.id}>
                      <td className="px-4 py-3.5">
                        <Link
                          className="font-mono text-xs font-semibold text-marine"
                          href={`/batches/${item.batch.id}`}
                        >
                          {item.batch.batch_code}
                        </Link>
                      </td>
                      <td className="px-4 py-3.5">
                        <p className="font-semibold text-marine">
                          {item.species.species_name}
                        </p>
                        <p className="text-xs text-slate-500">
                          {item.incoming_fish?.fish_size ?? "—"}
                        </p>
                      </td>
                      <td className="px-4 py-3.5 tabular-nums">
                        {item.incoming_fish
                          ? formatBusinessDate(item.incoming_fish.entry_date)
                          : "—"}
                      </td>
                      <td className="px-4 py-3.5 text-right font-semibold tabular-nums">
                        {formatInteger(item.batch.current_stock)} ekor
                      </td>
                      <td className="px-4 py-3.5">
                        <StatusBadge status={item.batch.status} />
                      </td>
                      <td className="px-4 py-3.5">
                        <SaleReadinessBadge value={item.batch.sale_readiness} />
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        {canManageReadiness &&
                        item.batch.status === "active" ? (
                          <Button
                            variant="secondary"
                            type="button"
                            onClick={() => void openReadiness(item)}
                          >
                            Ubah
                          </Button>
                        ) : (
                          <Link
                            className="text-xs font-bold text-sky-hover"
                            href={`/batches/${item.batch.id}`}
                          >
                            Detail
                          </Link>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <PaginationControls
              page={result.pagination.page}
              limit={result.pagination.limit}
              totalItems={result.pagination.totalItems}
              totalPages={result.pagination.totalPages}
              onPageChange={setPage}
              onLimitChange={(value) => {
                setLimit(value);
                setPage(1);
              }}
            />
          </>
        ) : null}
      </section>

      {selected ? (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-marine/35 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg border border-border bg-white p-5">
            <h2 className="font-bold text-marine">
              Ubah kesiapan jual · {selected.batch.batch_code}
            </h2>
            <div className="mt-4 grid gap-3">
              <button
                type="button"
                onClick={() => setNextReadiness("BELUM_SIAP")}
                className={`min-h-11 border px-3 text-sm font-semibold ${nextReadiness === "BELUM_SIAP" ? "border-warning bg-[#fff7ed] text-[#9a4f05]" : "border-border text-marine"}`}
              >
                Belum siap
              </button>
              <button
                type="button"
                onClick={() => setNextReadiness("SIAP_JUAL")}
                className={`min-h-11 border px-3 text-sm font-semibold ${nextReadiness === "SIAP_JUAL" ? "border-success bg-[#eff8ed] text-[#347c2c]" : "border-border text-marine"}`}
              >
                Siap jual
              </button>
              <Field
                id="readiness-note-list"
                label="Catatan lapangan"
                hint="Opsional"
              >
                <Textarea
                  id="readiness-note-list"
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  maxLength={500}
                />
              </Field>
            </div>
            {selected.sale_readiness_histories?.length ? (
              <div className="mt-4 border-t border-border pt-3">
                <p className="text-xs font-bold uppercase text-slate-500">
                  Riwayat terbaru
                </p>
                {selected.sale_readiness_histories
                  .slice(0, 3)
                  .map((history) => (
                    <p key={history.id} className="mt-2 text-sm text-slate-700">
                      {history.from_readiness ?? "Belum ada"} →{" "}
                      {history.to_readiness}
                      {history.note ? ` · ${history.note}` : ""}
                    </p>
                  ))}
              </div>
            ) : null}
            {actionError ? (
              <p className="mt-3 text-sm text-danger" role="alert">
                {actionError}
              </p>
            ) : null}
            <div className="mt-5 flex justify-end gap-2">
              <Button
                variant="secondary"
                type="button"
                onClick={() => setSelected(null)}
              >
                Batal
              </Button>
              <Button
                type="button"
                disabled={saving}
                onClick={() => void saveReadiness()}
              >
                {saving ? "Menyimpan…" : "Simpan"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {receivingOpen ? (
        <div
          className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-marine/40 p-4"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeReceiving();
          }}
        >
          <section
            className="my-4 max-h-[calc(100vh-2rem)] w-full max-w-3xl overflow-y-auto border border-border bg-white p-5 sm:p-6"
            role="dialog"
            aria-modal="true"
            aria-labelledby="receiving-modal-title"
          >
            <div className="flex items-start justify-between gap-4 border-b border-border pb-4">
              <div>
                <h2
                  id="receiving-modal-title"
                  className="text-lg font-bold text-marine"
                >
                  Penerimaan ikan baru
                </h2>
                <p className="mt-1 text-sm text-slate-600">
                  Data penerimaan akan membuat satu batch baru.
                </p>
              </div>
              <Button
                variant="secondary"
                type="button"
                onClick={closeReceiving}
                disabled={receivingSaving}
              >
                Tutup
              </Button>
            </div>

            {speciesError ? (
              <ErrorState
                message={speciesError}
                onRetry={() => setSpeciesReload((value) => value + 1)}
              />
            ) : null}
            <form
              className="mt-5 grid gap-4 sm:grid-cols-2"
              onSubmit={submitReceiving}
            >
              <Field id="receiving-species" label="Spesies ikan" required>
                <Select
                  id="receiving-species"
                  value={receivingValues.species_id}
                  onChange={(event) =>
                    setReceivingValues((current) => ({
                      ...current,
                      species_id: event.target.value,
                    }))
                  }
                  required
                  disabled={speciesLoading || Boolean(speciesError)}
                >
                  <option value="">
                    {speciesLoading ? "Memuat spesies…" : "Pilih spesies"}
                  </option>
                  {species.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.species_name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field id="receiving-size" label="Ukuran ikan" required>
                <Select
                  id="receiving-size"
                  value={receivingValues.fish_size}
                  onChange={(event) =>
                    setReceivingValues((current) => ({
                      ...current,
                      fish_size: event.target.value,
                    }))
                  }
                  required
                >
                  <option value="">Pilih ukuran</option>
                  {FISH_SIZES.map((size) => (
                    <option key={size} value={size}>
                      {size}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field id="receiving-date" label="Tanggal penerimaan" required>
                <Input
                  id="receiving-date"
                  type="date"
                  max={todayJakarta()}
                  value={receivingValues.entry_date}
                  onChange={(event) =>
                    setReceivingValues((current) => ({
                      ...current,
                      entry_date: event.target.value,
                    }))
                  }
                  required
                />
              </Field>
              <Field
                id="receiving-quantity"
                label="Jumlah ikan (ekor)"
                required
              >
                <Input
                  id="receiving-quantity"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={1_000_000}
                  step={1}
                  value={receivingValues.quantity}
                  onChange={(event) =>
                    setReceivingValues((current) => ({
                      ...current,
                      quantity: event.target.value,
                    }))
                  }
                  required
                />
              </Field>
              <Field
                id="receiving-purchase-capital"
                label="Modal pembelian (Rp)"
                required
              >
                <Input
                  id="receiving-purchase-capital"
                  inputMode="decimal"
                  value={receivingValues.purchase_capital}
                  onChange={(event) =>
                    setReceivingValues((current) => ({
                      ...current,
                      purchase_capital: event.target.value,
                    }))
                  }
                  required
                />
              </Field>
              <Field
                id="receiving-shipping-capital"
                label="Modal pengiriman (Rp)"
                required
              >
                <Input
                  id="receiving-shipping-capital"
                  inputMode="decimal"
                  value={receivingValues.shipping_capital}
                  onChange={(event) =>
                    setReceivingValues((current) => ({
                      ...current,
                      shipping_capital: event.target.value,
                    }))
                  }
                  required
                />
              </Field>
              <Field
                id="receiving-weight-sample"
                label="Sampel berat per 500 ekor (gram)"
                hint="Opsional."
              >
                <Input
                  id="receiving-weight-sample"
                  inputMode="decimal"
                  value={receivingValues.weight_sample_per_500}
                  onChange={(event) =>
                    setReceivingValues((current) => ({
                      ...current,
                      weight_sample_per_500: event.target.value,
                    }))
                  }
                />
              </Field>

              {receivingError ? (
                <p className="sm:col-span-2 text-sm text-danger" role="alert">
                  {receivingError}
                </p>
              ) : null}
              <div className="sm:col-span-2 flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:justify-end">
                <Button
                  variant="secondary"
                  type="button"
                  onClick={closeReceiving}
                  disabled={receivingSaving}
                >
                  Batal
                </Button>
                <Button
                  type="submit"
                  disabled={receivingSaving || speciesLoading}
                >
                  {receivingSaving ? "Menyimpan…" : "Simpan penerimaan"}
                </Button>
              </div>
            </form>
          </section>
        </div>
      ) : null}
    </div>
  );
}
