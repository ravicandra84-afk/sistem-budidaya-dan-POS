# Panduan Sistem PFI v1.0.0

> Panduan orientasi teknis untuk developer dan AI agent. Dokumen ini merangkum keadaan repository yang diaudit pada 2026-12-08. Baca bersama instruksi agent dan kontrak normatif yang dirujuk; panduan ini tidak menggantikan sumber keputusan yang lebih tinggi.

## 1. Cara Membaca Panduan

- **Normatif** berarti aturan dari keputusan Owner, Master Blueprint, PRD, ADR, atau kontrak API yang disetujui.
- **Aktual** berarti perilaku yang ditemukan pada source/schema saat audit. Implementasi aktual bukan bukti bahwa perubahan kontrak telah disetujui.
- **Perlu keputusan** menandai ketidaksesuaian antara kontrak normatif dan implementasi. Jangan menyelesaikannya dengan asumsi.

Urutan sumber keputusan mengikuti `AGENTS.md`: keputusan Owner terbaru, Master Blueprint V4.5, keputusan POS yang disetujui, PRD, arsitektur, implementation plan, lalu source aktual sebagai bukti implementasi.

## 2. Arsitektur Monorepo

```mermaid
flowchart LR
  WEB["apps/web\nNext.js App Router"] -->|"REST JSON + JWT"| API["apps/api\nNestJS REST API"]
  API -->|"Prisma + SQL berparameter"| DB[("PostgreSQL 13+")]
  WEB -->|"@pfi/shared"| SHARED["packages/shared\nZod, tipe, enum, kontrak"]
  API -->|"@pfi/shared"| SHARED
```

| Workspace                         | Tanggung jawab                                                                                                                                                                                                                       |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/shared` / `@pfi/shared` | Sumber kontrak lintas aplikasi: enum/domain, schema Zod, tipe inferensi, dan kode error. Contoh: `FISH_SIZES`, `PRODUCT_TRACKING_MODES`, `createSaleSchema`, `createProductSchema`, `adjustProductStockSchema`, `receiveFishSchema`. |
| `apps/api` / `@pfi/api`           | Transport NestJS, autentikasi dan RBAC, validasi request, layanan domain/transaksi, Prisma, PostgreSQL, idempotency, audit, dan response envelope.                                                                                   |
| `apps/web` / `@pfi/web`           | UI Next.js, session/token, form dan validasi UX melalui schema shared, request REST melalui API client, serta alur cetak client-side. Backend tetap otoritas validasi dan keamanan.                                                  |

**Aturan impor:** kontrak domain yang dipakai lebih dari satu workspace diimpor dari `@pfi/shared`; jangan menyalin enum, schema, role, atau kode error ke web/API. API dan web tidak mengimpor kode satu sama lain. DTO/controller menerapkan schema shared di boundary HTTP; database menegakkan invariant yang memerlukan perlindungan concurrency atau integritas historis.

**Runtime:** npm workspaces, Node.js + TypeScript, NestJS, Next.js App Router, Prisma, PostgreSQL 13+, Zod + class-validator, Tailwind CSS, Jest + Supertest, dan Playwright untuk E2E web. API prefix default adalah `/api/v1` (`API_PREFIX` dapat dikonfigurasi). Zona waktu bisnis wajib `Asia/Jakarta` (UTC+7); tanggal bisnis, sequence harian, dan waktu struk mengikuti zona ini.

**Autentikasi:** endpoint terlindungi memakai bearer JWT yang diverifikasi server (HS256 dengan issuer/audience dari konfigurasi). `JwtAuthGuard` memuat ulang pengguna dari database, memeriksa `is_active` dan role, lalu mengisi aktor request. Identitas aktor tidak boleh berasal dari body frontend. Endpoint login memakai throttling.

## 3. Peta Database Aktual

Schema Prisma saat audit berisi **15 model dan 2 enum**. Nama model Prisma dipetakan ke tabel `snake_case`; migrasi SQL menambahkan CHECK, index, function, trigger, dan grants yang tidak seluruhnya direpresentasikan sebagai atribut Prisma.

| Model / tabel                                                  | Kolom kunci dan relasi                                                                                                                                                                                                                                                                                    |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `User` / `users`                                               | `id`, `name`, `email`, `password_hash`, `role`, `is_active`, `created_at`; induk untuk receipt, batch, readiness history, sale, audit, idempotency, dan VOID.                                                                                                                                             |
| `FishSpecies` / `fish_species`                                 | `id`, `species_code` unik, `species_name`, `is_active`, `created_at`; direlasikan oleh batch dan tabel harga legacy.                                                                                                                                                                                      |
| `BatchDailySequence` / `batch_daily_sequences`                 | `entry_date` (PK) dan `last_number`; sequence kode batch per tanggal bisnis.                                                                                                                                                                                                                              |
| `Batch` / `batches`                                            | `id`, `batch_code` unik, `species_id`, `status`, `sale_readiness`, `created_by`, `created_at`; relasi ke spesies, creator, tepat satu `IncomingFish`, readiness history, dan banyak sale. `status` tetap `active`, `completed`, atau `voided`; `sale_readiness` adalah enum `BELUM_SIAP`/`SIAP_JUAL`.     |
| `BatchSaleReadinessHistory` / `batch_sale_readiness_histories` | `batch_id`, `from_readiness`, `to_readiness`, `changed_by`, `note`, `created_at`; histori append-only untuk perubahan kesiapan jual.                                                                                                                                                                      |
| `IncomingFish` / `incoming_fish`                               | `batch_id` unik, `entry_date`, `quantity` integer, `purchase_capital`, `shipping_capital`, `weight_sample_per_500`, `fish_size`, `created_by`, `created_at`; relasi 1:1 ke `Batch` dan opsional satu reversal.                                                                                            |
| `IncomingFishVoid` / `incoming_fish_voids`                     | `incoming_fish_id` unik, `reason`, `voided_by`, `voided_at`; reversal terpisah, tidak mengubah receipt asli.                                                                                                                                                                                              |
| `IdempotencyKey` / `idempotency_keys`                          | `user_id`, `endpoint`, `idempotency_key`, `payload_hash`, `status`, `response_status`, `response_body`, `created_at`, `completed_at`; unique scope `(user_id, endpoint, idempotency_key)`.                                                                                                                |
| `AuditLog` / `audit_logs`                                      | `request_id`, `actor_id`, `action`, `entity_type`, `entity_id`, nullable `old_values`/`new_values`/`reason`, `ip_address`, `created_at`; append-only. Constraint action dan privilege ditentukan migrasi SQL.                                                                                             |
| `SaleDailySequence` / `sale_daily_sequences`                   | `sale_date` (PK), `last_number` BigInt; nomor penjualan harian berkembang melewati 999.                                                                                                                                                                                                                   |
| `ProductCategory` / `product_categories`                       | `name` dan `code` unik, `requires_batch`, `is_active`, timestamps; memiliki banyak produk.                                                                                                                                                                                                                |
| `Product` / `products`                                         | `category_id`, SKU unik, `name`, `tracking_mode`, nullable `species`/`size_label`/`variant_label`, `unit`, `unit_price` Decimal(12,2), nullable `stock_quantity` Decimal(12,2), `is_active`, timestamps; relasi kategori dan sale. Stok produk dipakai NON_BATCH; stok BATCH_TRACKED dihitung dari batch. |
| `FishSalePrice` / `fish_sale_prices`                           | `species_id`, `fish_size`, `price_per_fish` BigInt, creator/updater dan timestamps; unique spesies+ukuran. Tabel legacy tetap ada untuk kompatibilitas/backfill; katalog V4.6 aktif menggunakan `products`/`product_categories`.                                                                          |
| `FishSale` / `fish_sales`                                      | `sale_code` unik, nullable `batch_id`, nullable `product_id`, nullable `checkout_group_id`, `quantity` Decimal(12,2), snapshot `unit_price` Decimal(12,2), `total_price` Decimal(14,2), metode dan field pembayaran, `created_by`, `created_at`; relasi ke batch/produk/creator dan opsional satu VOID.   |
| `FishSaleVoid` / `fish_sale_voids`                             | `sale_id` unik, `voided_by`, `voided_at`; reversal append-only, satu kali per baris sale.                                                                                                                                                                                                                 |

Tidak ada model mortality, inventory supplier, sale-line table terpisah, atau akun pelanggan pada schema aktual. `ProductTrackingMode` hanya berisi `BATCH_TRACKED` dan `NON_BATCH`; harga batch harus integer Rupiah, sedangkan `NON_BATCH` mendukung dua desimal. Stok batch adalah hasil function PostgreSQL `calculate_batch_stock(UUID)`, bukan kolom yang diedit langsung.

## 4. Modul dan Route API

Semua route berikut berada di bawah prefix default `/api/v1`; path di tabel tidak mengulang prefix. Controller menerapkan `JwtAuthGuard`, `RolesGuard`, Zod pipe, dan `Idempotency-Key` pada mutasi sesuai route.

| Path                                     | Operasi aktual                                                                                                | Akses utama                                                |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `/auth/login`                            | `POST` login, dibatasi throttler                                                                              | Publik                                                     |
| `/fish-species`                          | `GET` daftar spesies aktif                                                                                    | Owner, Admin Operasional, Kepala Budidaya                  |
| `/fish-entries`                          | `POST` buat receipt + batch                                                                                   | Owner, Admin Operasional, Kepala Budidaya                  |
| `/fish-entries/:batch_id/void`           | `POST` VOID receipt dengan alasan                                                                             | Owner, Admin Operasional                                   |
| `/batches`                               | `GET` daftar batch + filter                                                                                   | Owner, Admin Operasional, Kepala Budidaya                  |
| `/batches/:id`                           | `GET` detail                                                                                                  | Owner, Admin Operasional, Kepala Budidaya                  |
| `/batches/:id/sale-readiness`            | `PATCH` kesiapan jual + histori                                                                               | Owner, Kepala Budidaya                                     |
| `/pos/categories`                        | `GET`, `POST`; `PATCH /:category_id`                                                                          | List: role sales history; mutasi: Owner/Admin Operasional  |
| `/pos/products`                          | `GET`, `POST`; `PATCH /:product_id`; `DELETE /:product_id` untuk arsip; `POST /:product_id/stock-adjustments` | List: role sales history; mutasi: Owner/Admin Operasional  |
| `/pos/catalog`                           | `GET` produk aktif, stok dan batch siap jual                                                                  | POS role pada service/guard aktual                         |
| `/pos/batches`, `/pos/batches/:batch_id` | `GET` ketersediaan dan detail batch POS                                                                       | POS roles pada controller aktual                           |
| `/pos/prices`                            | `GET`, `POST`, `PATCH /:price_id`; adapter kompatibilitas harga ikan yang menulis ke katalog produk           | List: sales history; mutasi harga: Owner/Admin Operasional |
| `/pos/sales`                             | `GET`, `POST`; `GET /:sale_id`, `GET /:sale_id/receipt`, `POST /:sale_id/void`                                | List/detail: sales history; mutasi: `POS_ROLES` aktual     |
| `/sales`                                 | `POST` V4.6 alias pembuatan sale yang memakai endpoint idempotency `/api/v1/sales`                            | `POS_ROLES` aktual                                         |
| `/users`                                 | `GET`, `POST`, `PATCH /:id`                                                                                   | Owner                                                      |
| `/audit-logs`                            | `GET`                                                                                                         | Owner pada controller aktual                               |

Envelope umum: sukses `{ status, message, data, meta }`; error `{ status: "error", message, error: { code, details? }, meta }`. Query daftar umumnya memakai `page=1`, `limit=20`, maksimum 100, newest-first dan `id DESC` sebagai tie-breaker. Route POS mengikuti detail `docs/pos-api-contract.md`; query tak dikenal ditolak.

### Gap kontrak vs implementasi yang wajib dipertahankan terlihat

1. **Multi-item dan checkout group:** `createSaleSchema` menerima `items[]`; service menulis beberapa baris `fish_sales` dengan `checkout_group_id`, dan VOID grup membuat reversal untuk semua baris. Namun ADR 0003 menyebut satu item per struk dan menunda multi-line cart. Ini gap normatif; minta keputusan Owner dan jangan menyebut kemampuan kode sebagai aturan bisnis yang telah disetujui.
2. **Route pembuatan sale:** ADR 0003/implementation plan menyebut `POST /api/v1/sales`; UI saat ini mengirim ke `/pos/sales`, dan kedua controller aktual menyediakan route create. Kontrak POS V4.5 menormalkan `/pos/sales`. Tentukan route kanonik sebelum menghapus alias atau mengubah endpoint.
3. **RBAC sale:** domain contract/PRD mengizinkan Owner, Admin Operasional, dan Kasir membuat/VOID sale. `POS_ROLES` di shared aktual hanya Owner dan Kasir, dan controller memakai konstanta tersebut; Admin Operasional bisa ditolak oleh API meskipun UI POS memuat manager/Owner/Kasir. Cocokkan serta selaraskan dengan keputusan Owner sebelum mengubah guard.
4. **RBAC audit:** aturan normatif memberi Admin Operasional akses audit dan Kepala Budidaya akses tindakan penerimaan/batch tertentu; `AuditController` aktual memakai `@Roles("Owner")`. Jangan mengasumsikan akses yang diminta dokumen telah tersedia di runtime.
5. **FIFO:** query katalog mengurut batch `entry_date ASC`, lalu waktu pembuatan/id, sehingga daftar ketersediaan tersusun oldest-first. UI dan payload tetap mengirim kuantitas `batch_allocations` yang dipilih; tidak ditemukan algoritme otomatis yang membagi kebutuhan ke batch FIFO. Sebut sebagai urutan daftar, bukan auto-allocation.
6. **Cetak:** ADR 0002 menyetujui baseline system print dialog 58/80 mm dan tidak menyetujui Bluetooth sebagai baseline; UI aktual mengimplementasikan ESC/POS Web Bluetooth dengan fallback dialog browser. Instruksi repository melindungi file printer. Jangan mengklaim kompatibilitas fisik sebelum GPOS-04 dan jangan menghapus jalur Bluetooth tanpa permintaan/keputusan.
7. **Struk group:** layout cetak ditujukan pada sembilan field resmi, tetapi response group aktual menambahkan metadata seperti `checkout_group_id`, `items`, dan total agregat. Bedakan object API dari field yang dicetak; cek kontrak exact-nine-fields saat menyentuh serializer.
8. **Audit/print/persistensi:** schema dan source aktual memperlihatkan detail yang dapat berbeda dari dokumen lama. Jika gap berdampak pada perubahan, laporkan sumber dan minta keputusan; panduan ini tidak mengesahkan perubahan sepihak.

## 5. Alur Kerja End-to-End

### 5.1 Penerimaan dan Batch

1. Form `/batches` memvalidasi `receiveFishSchema` dari shared. `species_id` harus spesies aktif; ukuran berasal dari `FISH_SIZES`; quantity 1–1.000.000 integer; modal berupa string desimal non-negatif maksimal dua desimal; sampel berat opsional.
2. `POST /fish-entries` memerlukan UUIDv4 `Idempotency-Key`. Service mengalokasikan sequence berdasarkan tanggal bisnis Jakarta, membuat satu `Batch` dan satu `IncomingFish` dalam transaksi ACID, lalu mencatat audit. Deferred constraint dan unique `batch_id` menjaga relasi 1:1.
3. Batch baru berstatus siklus hidup `active` dan readiness `BELUM_SIAP`. Perubahan readiness melalui `PATCH /batches/:id/sale-readiness` dilakukan Owner/Kepala Budidaya dan mencatat `batch_sale_readiness_histories`.
4. `GET /pos/catalog` hanya memasukkan batch `active`, `SIAP_JUAL`, dan stok hasil hitung > 0. `calculate_batch_stock` mengurangi receipt VOID dan sale yang belum VOID. Modul kematian belum memiliki tabel/service transaksi aktual, sehingga jangan klaim ada potongan kematian operasional.
5. Receiving VOID memakai endpoint terpisah, wajib reason, append-only, dan ditolak bila ada transaksi turunan sesuai guard database.

### 5.2 Kategori, Produk, Harga, dan Penyesuaian Stok

- Kategori menentukan `requires_batch`. Kategori batch menerima produk `BATCH_TRACKED`; kategori non-batch menerima produk `NON_BATCH`.
- Kode kategori dan SKU boleh dikosongkan pada schema create; backend membuat nilai unik dengan slug nama dan suffix, memakai fallback `KAT`/`PRD` jika slug kosong. Pengecekan memasukkan kode/SKU arsip agar tidak dipakai ulang.
- `BATCH_TRACKED`: spesies+ukuran wajib, unit `ekor`, `stock_quantity = null`; harga integer Rp1–Rp10.000.000. Satu kombinasi aktif spesies+ukuran tidak boleh ganda.
- `NON_BATCH`: species/size null, stok produk tersimpan, unit katalog, harga positif maksimal Rp10.000.000 dengan maksimal dua desimal.
- Kategori yang masih memiliki produk aktif tidak dapat diarsipkan (`CATEGORY_HAS_ACTIVE_PRODUCTS`). Produk tidak dapat dipindah/diaktifkan pada kategori arsip (`CATEGORY_INACTIVE`). Pengarsipan kategori/produk menggunakan `is_active`, bukan hard delete.
- `POST /pos/products/:product_id/stock-adjustments` hanya untuk produk NON_BATCH aktif. `RESTOCK` wajib delta positif; `CORRECTION` dapat positif atau negatif; delta tidak boleh nol setelah pembulatan 2 desimal dan stok akhir tidak boleh negatif. Mutasi mengunci row produk, memperbarui stok, dan menulis `UPDATE_PRODUCT` audit dengan before/delta/after/reason dalam transaksi.
- `/pos/prices` adalah adapter kompatibilitas V4.5: operasi create/update memetakan spesies+ukuran ke `products`/`product_categories`; jangan menghidupkan kembali `fish_sale_prices` sebagai sumber katalog baru.

### 5.3 POS, Pembayaran, Struk, dan VOID

1. Kasir mengambil katalog aktif. Produk BATCH_TRACKED menunjukkan agregat stok siap jual dan batch tersusun oldest-first; produk NON_BATCH menggunakan stok langsung.
2. Payload batch membawa `batch_allocations[{ batch_id, quantity }]`; total alokasi harus sama dengan quantity, allocation positif integer, batch unik, sesuai produk dan readiness. NON_BATCH membawa `quantity` positif maksimal dua desimal tanpa batch.
3. Harga yang diharapkan dikirim sebagai snapshot pembanding. Backend mengunci produk dan batch dengan `SELECT ... FOR UPDATE`, memeriksa ulang status/readiness/stok/harga, menghitung total dari item, lalu memeriksa pembayaran tunai penuh atau konfirmasi transfer.
4. Untuk request `items[]`, backend membuat satu sale row per batch allocation atau satu row per item NON_BATCH. Row-row dalam checkout yang sama menerima satu `checkout_group_id`; alokasi sequence harian berlaku per row. Semua row, audit, sequence, dan idempotency diselesaikan atomik.
5. POS menerima `cash`/`transfer` saja. Cash harus >= total; change dihitung server-side. Transfer wajib `transfer_confirmed: true`; tidak ada transfer reference.
6. Cetak dimulai setelah commit. UI aktual mendukung ESC/POS Web Bluetooth dan fallback print browser; kegagalan cetak tidak membatalkan sale. Receipt UI ditata untuk field resmi; klaim kompatibilitas perangkat fisik tetap menunggu GPOS-04.
7. VOID di `/pos/sales/:sale_id/void` menggunakan UUIDv4 key, mengunci produk/batch terkait, memeriksa semua row group belum VOID, lalu menambah `FishSaleVoid` dan audit untuk semua sale row. Histori asli tidak diubah; stok NON_BATCH dipulihkan melalui trigger, stok batch dihitung kembali.

## 6. Validasi, UI, dan Angka

Gunakan schema shared di frontend dan ulangi validasi di backend; jangan menjadikan validasi UI sebagai security boundary. Seluruh schema object mutation bersifat strict dan menolak field ekstra.

`<FormattedNumberInput />` di `apps/web/src/components/ui/formatted-number-input.tsx` adalah input teks terkontrol:

- UI menampilkan separator ribuan koma, misalnya `1,000,000.50`.
- Callback dan state parent tetap raw tanpa koma: `1000000.50`; titik desimal mentah dipertahankan ketika pengguna sedang mengetik, sesuai formatter.
- Koma adalah separator ribuan, bukan separator desimal. Jangan mengubah koma menjadi titik (`replace(",", ".")`). Titik `.` merupakan separator desimal.
- Gunakan `allowDecimal={false}` untuk quantity batch dan integer Rupiah BATCH_TRACKED; gunakan `allowDecimal` dengan `maxDecimals={2}` untuk modal, harga NON_BATCH, kuantitas NON_BATCH, cash, sampel berat, dan stock adjustment.
- Gunakan `allowNegative` hanya untuk koreksi stok (`CORRECTION`); RESTOCK tidak boleh negatif. State/reset dan payload tetap menggunakan bentuk raw yang diterima schema Zod.

UI utama berada pada `apps/web/src/app/(operational)/`: batch list/detail, POS kasir, harga/katalog, sales list/detail, audit, dan users. POS feature berada di `apps/web/src/features/pos/`: `v46-batch-readiness.tsx`, `v46-catalog-manager.tsx`, `v46-pos-catalog.tsx`, `v46-types.ts`. Komponen struk ada di `apps/web/src/components/pos-receipt-print.tsx`; formatter printer di `apps/web/src/lib/escpos-receipt.ts` dan `web-bluetooth-printer.ts`.

## 7. Guardrails untuk Agent dan Developer

### Urutan kerja lintas lapisan

1. Tetapkan satu Task ID, baca instruksi, PRD/Blueprint/ADR, dan kontrak terkait; periksa `git status` dan source aktual.
2. Ubah kontrak pada `@pfi/shared` dahulu bila memang perubahan schema/domain disetujui.
3. Implementasikan route, RBAC, validasi server, transaksi, persistence, audit, dan tests pada `@pfi/api`.
4. Implementasikan UI, loading/error states, schema validation, dan integrasi API pada `@pfi/web`.
5. Uji lapisan dan alur E2E yang relevan; laporkan fakta, gap, dan keputusan tertunda. Jangan mulai Task ID berikutnya dalam sesi yang sama.

### Transaksi, locking, audit, dan SQL

- Mutasi memakai transaksi ACID dan UUIDv4 `Idempotency-Key`; key scoped user+endpoint+key. Payload sama mengembalikan response cache; key sama dengan payload berbeda menghasilkan `409 IDEMPOTENCY_MISMATCH`. Hasil jaringan tidak pasti harus retry dengan key/payload yang sama.
- Sale dan mutasi batch mengunci row relevan memakai `SELECT ... FOR UPDATE`, kemudian memeriksa ulang stok/status/readiness/harga sebelum menulis.
- Sequence, sale/VOID, perubahan stok, audit wajib, dan penyelesaian idempotency harus satu transaksi sesuai kontrak. Audit gagal berarti transaksi bisnis rollback.
- Histori receipt, sale, VOID, readiness, dan audit append-only. Reversal dibuat sebagai row terpisah; jangan update/delete histori untuk koreksi.
- Gunakan SQL parameterized melalui Prisma. Hindari interpolasi nilai input; identifier dinamis harus berasal dari allowlist.
- `pg_advisory_xact_lock` mengembalikan PostgreSQL `void`, yang tidak cocok dipetakan Prisma sebagai scalar biasa. Gunakan pola CTE `WITH advisory_lock AS MATERIALIZED (SELECT pg_advisory_xact_lock(...)) SELECT true AS locked FROM advisory_lock` agar Prisma menerima hasil boolean dan lock hidup sampai akhir transaction.
- Jangan mengubah/menonaktifkan `batches_status_transition_guard`, `fish_sales_immutable`, append-only guard, computed-stock function, atau grants tanpa task dan approval yang tepat. Jangan menjalankan migration/reset/seed terhadap production.

### Keamanan dan scope

- JWT diverifikasi backend; actor id berasal dari JWT terverifikasi. RBAC selalu ditegakkan server, bukan hanya menyembunyikan UI.
- Gunakan role runtime least-privilege dan role migration terpisah. Jangan commit `.env`, kredensial, token, dump database, atau output sensitif.
- Jangan menambah role, mortality, supplier/PO, payment gateway, multi-batch receipt baru, accounting/CRM, atau fitur `OUT OF SCOPE` tanpa persetujuan Owner.
- Jika kontrak dan source konflik, catat keduanya serta dampaknya; jangan memilih diam-diam. Resolusi harus mengikuti hierarki sumber di `AGENTS.md` dan ADR terkait.

## 8. Verifikasi

Jalankan pemeriksaan yang sesuai perubahan; jangan melaporkan gate yang tidak dijalankan.

```bash
# TypeScript seluruh workspace
npm run typecheck

# Build gabungan atau per workspace
npm run build
npm run build --workspace @pfi/shared
npm run build --workspace @pfi/api
npm run build --workspace @pfi/web

# API unit/integration suites
npm run test --workspace @pfi/api -- --runInBand

# PostgreSQL V4.5 DB gate; hanya database test lokal pfi_test
RUN_V45_DB_TESTS=1 npm run test --workspace @pfi/api -- --runInBand

# Browser E2E web
npm run test:e2e --workspace @pfi/web --

# Gate source hygiene
npx prisma validate --schema apps/api/prisma/schema.prisma
git diff --check
```

Gunakan test yang paling sempit lebih dahulu. Script migrasi/test DB memiliki pembatas local `pfi_test`; jangan ubah target ke `pfi_db`, staging, atau production untuk cleanup test.

## 9. Dokumen Kanonik dan Catatan Terbuka

- [Instruksi agent](../AGENTS.md), [PRD](planning/prd.md), [arsitektur](planning/architecture.md), [implementation plan](planning/implementation_plan.md), dan [Master Blueprint](planning/master_blueprint_api_contract_pfi_main.md).
- [ADR 0001](adr/0001-monorepo-stack-and-list-contract.md), [ADR 0002](adr/0002-pos-gate-architecture.md), [ADR 0003](adr/0003-v46-catalog-and-sale-readiness.md), [kontrak API POS](pos-api-contract.md), serta [checklist UAT V4.6](adr/uat-v46-checklist.md).
- `FishSalePrice` masih ada dalam Prisma untuk kompatibilitas sejarah; katalog aktif V4.6 menggunakan `Product` dan `ProductCategory`.
- Status migrasi live, integritas fisik printer, dan penyelesaian gap normatif pada bagian 4 perlu diverifikasi/diputuskan terpisah. Panduan ini tidak mengklaim deployment atau dukungan perangkat telah diuji.
