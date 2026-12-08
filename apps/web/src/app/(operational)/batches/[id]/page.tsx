"use client";
import { generateUuidV4 } from "@/lib/uuid";

import {
  AlertTriangle,
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  LoaderCircle,
  ShieldCheck,
} from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { FormEvent, useEffect, useRef, useState } from "react";
import { BatchStatus } from "@pfi/shared";
import { Button, ButtonLink } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/badge";
import {
  EmptyState,
  ErrorState,
  PageSkeleton,
} from "@/components/ui/data-states";
import { Field, Textarea } from "@/components/ui/field";
import { PageHeader } from "@/components/page-header";
import { useAuth } from "@/features/auth/auth-provider";
import type { BatchItem } from "@/features/receiving/types";
import {
  formatBusinessDateTime,
  formatInteger,
  formatRupiah,
} from "@/lib/format";
import { ApiClientError, apiRequest } from "@/lib/api";
import { SaleReadinessBadge } from "@/features/pos/v46-batch-readiness";

type PendingVoid = { fingerprint: string; key: string };
interface CatalogCheckProduct {
  id: string;
  category_id: string;
  tracking_mode: "BATCH_TRACKED" | "NON_BATCH";
  species: string | null;
  size_label: string | null;
  is_active: boolean;
}
interface CatalogCheckCategory {
  id: string;
  is_active: boolean;
}
type BatchDetailItem = BatchItem & {
  batch: BatchItem["batch"] & {
    sale_readiness: "BELUM_SIAP" | "SIAP_JUAL";
  };
  sale_readiness_histories: Array<{
    id: string;
    from_readiness: "BELUM_SIAP" | "SIAP_JUAL" | null;
    to_readiness: "BELUM_SIAP" | "SIAP_JUAL";
    changed_by: { id: string; name: string };
    note: string | null;
    created_at: string;
  }>;
};

function normalizeCatalogValue(value: string | null | undefined): string {
  return (value ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/\s*-\s*/g, "-");
}

export default function BatchDetailPage() {
  const params = useParams<{ id: string }>();
  const batchId = params.id;
  const { session } = useAuth();
  const router = useRouter();
  // RBAC: only batch operations roles can view batch details.
  const isAllowed =
    session?.user.role === "Owner" ||
    session?.user.role === "Admin Operasional" ||
    session?.user.role === "Kepala Budidaya";
  const canCheckCatalog =
    session?.user.role === "Owner" ||
    session?.user.role === "Admin Operasional";
  const dialogRef = useRef<HTMLDialogElement>(null);
  const voidAttempt = useRef<PendingVoid | null>(null);
  const [detail, setDetail] = useState<BatchDetailItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [reason, setReason] = useState("");
  const [voidError, setVoidError] = useState("");
  const [voiding, setVoiding] = useState(false);
  const [readinessNote, setReadinessNote] = useState("");
  const [readinessSaving, setReadinessSaving] = useState(false);
  const [readinessError, setReadinessError] = useState("");
  const [matchingCatalogProduct, setMatchingCatalogProduct] = useState<
    boolean | null
  >(null);
  const [catalogCheckError, setCatalogCheckError] = useState("");

  useEffect(() => {
    if (!session) return;
    if (!isAllowed) {
      router.replace("/pos");
      return;
    }
    if (!batchId) return;
    let active = true;
    setLoading(true);
    setError("");
    apiRequest<BatchDetailItem>(`/batches/${encodeURIComponent(batchId)}`, {
      token: session.accessToken,
    })
      .then((response) => {
        if (active) setDetail(response.data);
      })
      .catch((caught: unknown) => {
        if (active) {
          setError(
            caught instanceof ApiClientError
              ? caught.message
              : "Detail batch tidak dapat dimuat.",
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [batchId, isAllowed, reloadKey, router, session]);

  useEffect(() => {
    if (
      !session ||
      !canCheckCatalog ||
      !detail ||
      detail.batch.sale_readiness !== "SIAP_JUAL" ||
      !detail.incoming_fish
    ) {
      setMatchingCatalogProduct(null);
      setCatalogCheckError("");
      return;
    }
    const catalogSession = session;
    const catalogBatch = detail;
    let active = true;
    setMatchingCatalogProduct(null);
    setCatalogCheckError("");

    async function checkCatalog() {
      try {
        const [productFirst, categoryFirst] = await Promise.all([
          apiRequest<{
            items: CatalogCheckProduct[];
            pagination: { totalPages: number };
          }>("/pos/products?page=1&limit=100", {
            token: catalogSession.accessToken,
          }),
          apiRequest<{
            items: CatalogCheckCategory[];
            pagination: { totalPages: number };
          }>("/pos/categories?page=1&limit=100", {
            token: catalogSession.accessToken,
          }),
        ]);
        const products = [...productFirst.data.items];
        const categories = [...categoryFirst.data.items];
        for (
          let page = 2;
          page <= productFirst.data.pagination.totalPages;
          page++
        ) {
          const response = await apiRequest<{ items: CatalogCheckProduct[] }>(
            `/pos/products?page=${page}&limit=100`,
            { token: catalogSession.accessToken },
          );
          products.push(...response.data.items);
        }
        for (
          let page = 2;
          page <= categoryFirst.data.pagination.totalPages;
          page++
        ) {
          const response = await apiRequest<{ items: CatalogCheckCategory[] }>(
            `/pos/categories?page=${page}&limit=100`,
            { token: catalogSession.accessToken },
          );
          categories.push(...response.data.items);
        }
        const activeCategoryIds = new Set(
          categories
            .filter((category) => category.is_active)
            .map((category) => category.id),
        );
        const matches = products.some(
          (product) =>
            product.is_active &&
            activeCategoryIds.has(product.category_id) &&
            product.tracking_mode === "BATCH_TRACKED" &&
            normalizeCatalogValue(product.species) ===
              normalizeCatalogValue(catalogBatch.species.species_name) &&
            normalizeCatalogValue(product.size_label) ===
              normalizeCatalogValue(catalogBatch.incoming_fish!.fish_size),
        );
        if (active) setMatchingCatalogProduct(matches);
      } catch (caught) {
        if (active) {
          setCatalogCheckError(
            caught instanceof ApiClientError
              ? caught.message
              : "Katalog produk belum dapat diperiksa.",
          );
        }
      }
    }

    void checkCatalog();
    return () => {
      active = false;
    };
  }, [canCheckCatalog, detail, session]);

  const canChangeReadiness =
    (session?.user.role === "Owner" ||
      session?.user.role === "Kepala Budidaya") &&
    detail?.batch.status === "active";

  async function submitReadiness() {
    if (!session || !detail || !canChangeReadiness || readinessSaving) return;
    const nextReadiness =
      detail.batch.sale_readiness === "SIAP_JUAL" ? "BELUM_SIAP" : "SIAP_JUAL";
    setReadinessSaving(true);
    setReadinessError("");
    try {
      await apiRequest(
        `/batches/${encodeURIComponent(batchId)}/sale-readiness`,
        {
          method: "PATCH",
          token: session.accessToken,
          headers: { "Idempotency-Key": generateUuidV4() },
          body: JSON.stringify({
            saleReadiness: nextReadiness,
            note: readinessNote.trim() || undefined,
          }),
        },
      );
      setReadinessNote("");
      setReloadKey((value) => value + 1);
    } catch (caught) {
      setReadinessError(
        caught instanceof ApiClientError
          ? caught.message
          : "Kesiapan jual belum dapat diperbarui.",
      );
    } finally {
      setReadinessSaving(false);
    }
  }

  const canVoid =
    (session?.user.role === "Owner" ||
      session?.user.role === "Admin Operasional") &&
    detail?.batch.status === "active" &&
    Boolean(detail.incoming_fish) &&
    !detail.incoming_fish?.voided;

  function openVoidDialog() {
    setReason("");
    setVoidError("");
    voidAttempt.current = null;
    dialogRef.current?.showModal();
  }

  function closeVoidDialog() {
    if (voiding) return;
    dialogRef.current?.close();
  }

  async function submitVoid(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session || !detail || !canVoid || voiding) return;
    const trimmedReason = reason.trim();
    if (!trimmedReason) {
      setVoidError("Alasan VOID wajib diisi.");
      return;
    }
    const fingerprint = JSON.stringify({
      batch_id: batchId,
      reason: trimmedReason,
    });
    if (
      !voidAttempt.current ||
      voidAttempt.current.fingerprint !== fingerprint
    ) {
      voidAttempt.current = { fingerprint, key: generateUuidV4() };
    }

    setVoiding(true);
    setVoidError("");
    try {
      await apiRequest(`/fish-entries/${encodeURIComponent(batchId)}/void`, {
        method: "POST",
        token: session.accessToken,
        headers: { "Idempotency-Key": voidAttempt.current.key },
        body: JSON.stringify({ reason: trimmedReason }),
      });
      voidAttempt.current = null;
      dialogRef.current?.close();
      setReloadKey((value) => value + 1);
    } catch (caught) {
      setVoidError(
        caught instanceof ApiClientError
          ? caught.message
          : "Status VOID belum dapat dipastikan. Periksa koneksi, lalu coba lagi dengan alasan yang sama.",
      );
    } finally {
      setVoiding(false);
    }
  }

  if (!isAllowed || loading) return <PageSkeleton />;
  if (error)
    return (
      <ErrorState
        message={error}
        onRetry={() => setReloadKey((value) => value + 1)}
      />
    );
  if (!detail) {
    return (
      <EmptyState
        title="Batch tidak ditemukan"
        description="Data batch tidak tersedia atau sudah tidak dapat diakses."
        action={
          <Link className="font-semibold text-sky-hover" href="/batches">
            Kembali ke daftar batch
          </Link>
        }
      />
    );
  }

  const incoming = detail.incoming_fish;

  return (
    <div>
      <PageHeader
        eyebrow="Detail penerimaan"
        title={detail.batch.batch_code}
        description={`${detail.species.species_name}${incoming ? ` · ${incoming.fish_size}` : ""}`}
        action={
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              onClick={() => router.push("/batches")}
              type="button"
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
              Daftar batch
            </Button>
            {canVoid ? (
              <Button variant="danger" onClick={openVoidDialog} type="button">
                <AlertTriangle className="size-4" aria-hidden="true" />
                VOID penerimaan
              </Button>
            ) : null}
          </div>
        }
      />

      <section className="grid gap-0 border-y border-border bg-white sm:grid-cols-2 lg:grid-cols-3">
        <DetailValue label="Status batch">
          <StatusBadge status={detail.batch.status as BatchStatus} />
        </DetailValue>
        <DetailValue label="Kesiapan jual">
          <SaleReadinessBadge value={detail.batch.sale_readiness} />
        </DetailValue>
        <DetailValue label="Stok saat ini">
          <span className="tabular-nums font-semibold">
            {formatInteger(detail.batch.current_stock)} ekor
          </span>
        </DetailValue>
        <DetailValue label="Kode batch">
          <span className="font-mono tabular-nums text-sm font-semibold">
            {detail.batch.batch_code}
          </span>
        </DetailValue>
        <DetailValue label="Waktu pencatatan">
          <span className="tabular-nums">
            {formatBusinessDateTime(detail.batch.created_at)}
          </span>
        </DetailValue>
      </section>

      {canCheckCatalog && matchingCatalogProduct === false ? (
        <section
          className="mt-5 flex flex-col gap-3 border-l-4 border-warning bg-[#fff7ed] px-4 py-4 sm:flex-row sm:items-center sm:justify-between"
          role="status"
        >
          <p className="text-sm text-[#7c4700]">
            Batch ini SIAP_JUAL, tetapi belum ada produk BATCH_TRACKED aktif
            dengan spesies dan ukuran yang cocok di katalog.
          </p>
          <ButtonLink href="/pos/prices" variant="secondary">
            Buka daftar harga
          </ButtonLink>
        </section>
      ) : null}
      {canCheckCatalog && catalogCheckError ? (
        <p className="mt-3 text-sm text-slate-600" role="status">
          Status katalog belum dapat diperiksa. {catalogCheckError}
        </p>
      ) : null}

      {canChangeReadiness ? (
        <section className="mt-6 border-y border-border bg-white px-4 py-4 sm:px-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-marine">
                Kontrol Kesiapan Jual POS
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                Atur apakah batch aktif ini dapat dipilih untuk penjualan.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <SaleReadinessBadge value={detail.batch.sale_readiness} />
              <Button
                type="button"
                className="min-h-11"
                disabled={readinessSaving}
                onClick={() => void submitReadiness()}
              >
                {readinessSaving ? (
                  <LoaderCircle
                    className="size-4 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <CheckCircle2 className="size-4" aria-hidden="true" />
                )}
                {detail.batch.sale_readiness === "BELUM_SIAP"
                  ? "Tandai SIAP_JUAL"
                  : "Tarik ke BELUM_SIAP"}
              </Button>
            </div>
          </div>
          <div className="mt-4 max-w-2xl">
            <Field id="readiness-note" label="Catatan perubahan (opsional)">
              <Textarea
                id="readiness-note"
                value={readinessNote}
                onChange={(event) => setReadinessNote(event.target.value)}
                maxLength={1000}
              />
            </Field>
          </div>
          {readinessError ? (
            <p className="mt-3 text-sm text-danger" role="alert">
              {readinessError}
            </p>
          ) : null}
        </section>
      ) : null}

      {!incoming ? (
        <section className="mt-6 border-y border-border bg-white">
          <EmptyState
            title="Data penerimaan tidak tersedia"
            description="Batch ini belum memiliki data penerimaan yang dapat ditampilkan."
          />
        </section>
      ) : (
        <section className="mt-7">
          <div className="mb-3 flex items-center gap-2">
            <CalendarDays className="size-4 text-teal" aria-hidden="true" />
            <h2 className="text-base font-bold text-marine">
              Rincian penerimaan
            </h2>
          </div>
          <div className="grid gap-0 border-y border-border bg-white sm:grid-cols-2 lg:grid-cols-3">
            <DetailValue label="Tanggal masuk">
              <span className="tabular-nums">{incoming.entry_date}</span>
            </DetailValue>
            <DetailValue label="Jumlah awal">
              <span className="tabular-nums">
                {formatInteger(incoming.quantity)} ekor
              </span>
            </DetailValue>
            <DetailValue label="Ukuran ikan">{incoming.fish_size}</DetailValue>
            <DetailValue label="Modal pembelian">
              <span className="tabular-nums">
                {formatRupiah(incoming.purchase_capital)}
              </span>
            </DetailValue>
            <DetailValue label="Modal pengiriman">
              <span className="tabular-nums">
                {formatRupiah(incoming.shipping_capital)}
              </span>
            </DetailValue>
            <DetailValue label="Sampel berat / 500 ekor">
              <span className="tabular-nums">
                {incoming.weight_sample_per_500
                  ? `${incoming.weight_sample_per_500} g`
                  : "Tidak diukur"}
              </span>
            </DetailValue>
            <DetailValue label="Status penerimaan">
              {incoming.voided ? (
                <span className="font-semibold text-danger">VOID</span>
              ) : (
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#347c2c]">
                  <CheckCircle2 className="size-4" aria-hidden="true" />
                  Tercatat
                </span>
              )}
            </DetailValue>
            <DetailValue label="Waktu dicatat">
              <span className="tabular-nums">
                {formatBusinessDateTime(incoming.created_at)}
              </span>
            </DetailValue>
          </div>
          {detail.batch.status === "active" &&
          session?.user.role === "Kepala Budidaya" ? (
            <p className="mt-3 flex items-center gap-2 text-xs text-slate-500">
              <ShieldCheck className="size-4" aria-hidden="true" />
              VOID penerimaan tidak tersedia untuk Kepala Budidaya.
            </p>
          ) : null}
        </section>
      )}

      <section className="mt-6 border-y border-border bg-white">
        <div className="border-b border-border px-4 py-3">
          <h2 className="text-base font-bold text-marine">
            Riwayat Perubahan Kesiapan Jual
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="bg-[#edf2f6] text-xs font-bold uppercase text-slate-600">
              <tr>
                <th scope="col" className="px-4 py-3">
                  Waktu
                </th>
                <th scope="col" className="px-4 py-3">
                  Dari Status
                </th>
                <th scope="col" className="px-4 py-3">
                  Ke Status
                </th>
                <th scope="col" className="px-4 py-3">
                  Diubah Oleh
                </th>
                <th scope="col" className="px-4 py-3">
                  Catatan
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {detail.sale_readiness_histories.length > 0 ? (
                detail.sale_readiness_histories.map((history) => (
                  <tr key={history.id}>
                    <td className="whitespace-nowrap px-4 py-3 tabular-nums">
                      {formatBusinessDateTime(history.created_at)}
                    </td>
                    <td className="px-4 py-3">
                      {history.from_readiness ?? "Belum ada"}
                    </td>
                    <td className="px-4 py-3 font-semibold text-marine">
                      {history.to_readiness}
                    </td>
                    <td className="px-4 py-3">{history.changed_by.name}</td>
                    <td className="max-w-sm whitespace-pre-wrap px-4 py-3 text-slate-600">
                      {history.note || "—"}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td
                    colSpan={5}
                    className="px-4 py-6 text-center text-sm text-slate-500"
                  >
                    Belum ada perubahan kesiapan jual.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <dialog
        ref={dialogRef}
        className="m-auto w-[min(100%-2rem,34rem)] rounded-md border border-border bg-white p-0 text-marine backdrop:bg-marine/35"
        aria-labelledby="void-title"
        onClick={(event) => {
          if (event.target === dialogRef.current) closeVoidDialog();
        }}
      >
        <form className="p-5 sm:p-6" onSubmit={submitVoid}>
          <div className="flex items-start gap-3 border-b border-border pb-4">
            <span className="grid size-10 shrink-0 place-items-center rounded-md bg-danger/10 text-danger">
              <AlertTriangle className="size-5" aria-hidden="true" />
            </span>
            <div>
              <h2 id="void-title" className="text-lg font-bold">
                VOID penerimaan
              </h2>
              <p className="mt-1 text-sm leading-5 text-slate-600">
                Batch{" "}
                <span className="font-mono tabular-nums font-semibold">
                  {detail.batch.batch_code}
                </span>{" "}
                akan ditandai voided. Data penerimaan asli tetap tersimpan.
              </p>
            </div>
          </div>
          <div className="mt-5">
            <Field
              id="void-reason"
              label="Alasan VOID"
              required
              hint="Alasan dicatat pada riwayat operasional."
            >
              <Textarea
                id="void-reason"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                maxLength={2000}
                required
              />
            </Field>
          </div>
          {voidError ? (
            <p className="mt-3 text-sm text-danger" role="alert">
              {voidError}
            </p>
          ) : null}
          <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="secondary" onClick={closeVoidDialog} type="button">
              Batal
            </Button>
            <Button
              variant="danger"
              disabled={voiding || !reason.trim()}
              type="submit"
            >
              {voiding ? (
                <LoaderCircle
                  className="size-4 animate-spin"
                  aria-hidden="true"
                />
              ) : (
                <AlertTriangle className="size-4" aria-hidden="true" />
              )}
              {voiding ? "Memproses…" : "Konfirmasi VOID"}
            </Button>
          </div>
        </form>
      </dialog>
    </div>
  );
}

function DetailValue({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-w-0 border-b border-border px-4 py-4 last:border-b-0 sm:even:border-l lg:nth-[3n+2]:border-l lg:nth-[3n]:border-l">
      <p className="text-[11px] font-bold uppercase text-slate-500">{label}</p>
      <div className="mt-1.5 break-words text-sm text-marine">{children}</div>
    </div>
  );
}
