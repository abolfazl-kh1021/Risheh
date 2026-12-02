# HANDOFF.md — continue from here

New session? Read `CLAUDE.md` first, then `PROGRESS.md`, then this file, then inspect
the code paths named below. Do not restart completed work.

## 0. Session 2026-12-02 (v0.15.0) — start here

Requirements 1-6 of the client (plan ladder / homepage Vitrine / certificate
PDF / QR quality / auto-filled cards / gated free shipping) are implemented
and browser-verified. Details in `CHANGELOG.md` §0.15.0.

1. **Plans** — ladder is free(5 اثر/ماه) → bronze → silver → gold; the
   «پیشکسوتان و گنجینه ملی» plan is gone. Admin plans section + new artisan
   dashboard showcase. Production refresh: `node scripts/update-plans-production.mjs`
   (idempotent; migrates `national` users to `gold`).
2. **Vitrine** — homepage section (`HomeView`, id `vitrine`): gold-plan works
   + ≥15%-discounted works; `SellerDTO.planId` added.
3. **Certificate PDF** — `certificatePdf.ts` canvas→jsPDF (real file, never
   blank). Overlay buttons: دانلود PDF (primary) + چاپ (secondary).
4. **QR** — 2× supersampled canvases, EC Q (badge) / H (solid), quiet zone;
   product badge 96px.
5. **Auto cards** — `OwnershipCertificate` rows created in the payment tx;
   orders list opens pre-filled overlay (buyer band); Postgres migration
   `20261202090000_ownership_certificates` + `schema.postgres.prisma`.
6. **Free shipping** — first paid order OR plan holder only; UI filter +
   server re-validation in `createOrderAction`; `courier` ghost enum removed.

Sandbox note: this preview ran SQLite (`db/custom.db`); restore the Neon
datasource from `prisma/schema.postgres.prisma` for production deploys.

---

## 0. Session 2026-11-29 (v0.14.0) — start here

What was delivered this session (details in `docs/FEATURES-2026-11-29.md` +
`CHANGELOG.md` §0.14.0):

1. **Phone-identity auth** — login = phone + password (registered numbers only);
   registration = two-step with a 6-digit OTP that is **shown on screen** in a
   labeled demo box (no SMS provider). Schema: `User.phone @unique`,
   `User.email` now optional; new `PhoneOtp` model; migration
   `prisma/migrations/20261129120000_phone_identity_otp`. Demo accounts:
   `09120000000` (admin) / `09120000001` (artisan) / `09120000002` (buyer),
   password `risheh1403`.
2. **Guest gating** — guests browse everything but cannot add to cart, order,
   review or favorite (enforced server-side; UI redirects to login).
3. **Favorites** — `#/favorites` per user, wired in header/drawer/dashboard.
4. **Image-trust suite** — `/api/upload` (sharp → WebP q80 ≤1600px, originals
   private under `storage/private-uploads/`), `/api/zoom` (256px tile pyramid,
   source capped at 2048px), `DeepZoomViewer`, faint **QR watermark** on product
   images linking to `#/verify/<code>`, `CertificateCard`/`CertificateOverlay`
   (print-to-PDF), certificate preview on the product page, one-time
   `scripts/reprocess-images.mjs`.
5. **360° viewer** — `Spin360` overlay from the product page.
6. **Order pipeline** — catalog→cart→coupon→checkout→payment→orders→admin
   verified E2E with the real discount engine.

Deploy checklist (on the real Neon DB):
```bash
bun run db:migrate:deploy   # additive migration 20261129120000
bun run build
# optionally: bun scripts/reprocess-images.mjs   (one-time image optimization)
```
If existing users lack `phone`, fill `users.phone` for them (they cannot log in
by phone otherwise). Give `public/uploads` + `storage/private-uploads` persistent
storage in production.

## 1. State snapshot

- Phases 0–8 done (audit → foundation → storefront → auth → seller → cart/payment →
  authenticity/finance → admin → quality pass). Phase 9 (GitHub/Vercel) documented,
  not executed. Phase 10 docs written. v0.14.0 (2026-11-29) done — see §0.
- Working app: Next.js 16 dev server on :3000, Prisma/PostgreSQL (local test DB in
  the sandbox; Neon in production), lint clean, production build clean.

## 2. Exact next actions (in order)

### A. Production build (do first)
```bash
cd /home/z/my-project
bun run build        # must pass outside the auto-dev sandbox; fix anything surfaced
bun run lint         # keep 0 errors
```
Expected outcome: `.next/` production build succeeds. If `next build` warns about
client components using server imports, check `src/lib/actions/*` (`"use server"` at
top) and `src/lib/db.ts` usage stays server-side.

### B. GitHub + Vercel (user account actions — never fabricate URLs)
Follow `docs/DEPLOYMENT.md` §2 verbatim (git init → push; Vercel import; env vars
`AUTH_SECRET` + `DATABASE_URL`; smoke-test deployed routes). Record the real URLs in
this file afterwards.

### C. Optional hardening (prioritized)
1. Route split for SEO: convert `src/risheh/views/*` to `app/**/page.tsx` routes
   (components are already isolated; the shared shell moves to `app/layout.tsx`;
   keep `RishehApp` only as a transition shim or delete it after split).
2. Tests: add Vitest for `src/lib/fa.ts`, actions validation logic, and the order
   transition map; add Playwright for checkout + verify journeys (scripts exist in
   TESTING.md §5).
3. DB: move to Postgres (`DATABASE_URL`), add migrations (`prisma migrate dev`),
   replace `db:push` in scripts.
4. Replace the demo payment adapter with a real gateway (server-to-server verify) —
   keep the demo adapter behind an env flag until then.

## 3. Files to inspect for each task

| Task | Files |
| --- | --- |
| Any UI change | `src/risheh/views/*`, `src/components/**`, design contract `docs/DESIGN_SYSTEM.md` |
| Data/business logic | `src/lib/actions/*` (all mutations), `src/lib/data.ts` (read pass), `prisma/schema.prisma` |
| Auth/session | `src/lib/session.ts` (scrypt, cookies, guest key, rate limiter) |
| Payment flow | `src/lib/actions/orders.ts` (create/verify/transition), `src/risheh/views/PaymentView.tsx`, `src/risheh/views/CartView.tsx` |
| Hash routing / Next sync | `src/risheh/router.ts` (critical: `history.replaceState` sync — do not remove) |
| Seed/demo data | `prisma/seed.ts`, `risheh-source/refs/catalog.json` + `asset_map.json` |
| Tokens/styles | `src/app/globals.css` |

## 4. Demo credentials (seeded)

`buyer@risheh.ir` / `artisan@risheh.ir` / `admin@risheh.ir` — password `risheh1403`
(shown in the login UI, labeled demo). Reset data with `bun prisma/seed.ts`.

## 5. Environment variables

See `.env.example`. Currently used: `DATABASE_URL`, `AUTH_SECRET` (optional in demo —
a documented fallback exists; REQUIRED in production).

## 6. Known bugs / limitations

- OTP login tab intentionally disabled (no SMS provider) with honest notice.
- Uploads limited to the curated local image library (no storage provider).
- Newsletter/contact only store data; no outbound email (responses state this).
- `risheh-source/` (extracted archive + refs) is dev material, git-ignored.
- Unit tests not configured; production build not yet run (env constraint).
- Mobile drawer focus trap not implemented (Escape/backdrop close work).

## 7. Decisions you must not silently change

- Two-palette design fidelity (brand palette on home, M3 elsewhere) — see DECISIONS.md D3.
- Demo labeling wording («شبیه‌سازی — پول واقعی جابه‌جا نمی‌شود») — required by the contract.
- Server-side authorization and totals — never move to the client.
- Hash router URL sync hack — removing it reintroduces the refresh-clobber bug.
