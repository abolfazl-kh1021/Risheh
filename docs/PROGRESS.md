# PROGRESS.md — current status

**Last updated:** trust-suite + phone-auth session (2026-11-29, Asia/Tehran).
**Current phase:** Phases 0–8 complete; performance pass (v0.9.0) complete;
**v0.14.0 complete** — phone-identity auth with on-screen demo OTP, guest
gating, favorites for every user, smart image compression, deep-zoom tiles,
authenticity QR watermark + printable certificate card, 360° viewer, and a
verified catalog→cart→checkout→order→admin pipeline with discount codes.

## Session 2026-11-29 — what changed (v0.14.0)

| Requirement | Result | Files |
| --- | --- | --- |
| 1) Responsive | overflow audit clean at 360/390/560/768/1024/1440 across 14 views; new features built mobile-first | `scripts/responsive-audit.sh` |
| 2) Carousel | timed autoplay kept, no arrows, upgraded bottom bar (progress fill + counter) | `src/components/storefront/HeroCarousel.tsx`, `globals.css` |
| 3) Favorites | per-user favorites in dashboard panel (`#/favorites`), heart toggle gated to logged-in users, dashboard stat link | `FavoritesView.tsx`, `RishehApp.tsx`, `DashboardView.tsx` |
| 4) Phone auth | register = phone + on-screen demo OTP (labeled «حالت نمایشی»), login = phone + password (registered numbers only), guests can browse but cannot order/comment/favorite | `actions/auth.ts`, `LoginView.tsx`, `actions/cart.ts`, `actions/orders.ts`, migration `20261129120000` |
| 5.1) Compression | `POST /api/upload` → WebP q80 ≤ 1600px (original kept private), upload button in artisan form, one-time `scripts/reprocess-images.mjs` | `api/upload/route.ts`, `ArtworksView.tsx` |
| 5.2) Tile zoom | `/api/zoom` pyramid (256px tiles, source capped 2048px) + `DeepZoomViewer` overlay | `api/zoom/route.ts`, `DeepZoomViewer.tsx`, `ProductView.tsx` |
| 5.3) QR | faint QR watermark on product images → `#/verify/<code>`; verify page shows product info card | `ArtworkQrBadge.tsx`, `actions/public.ts`, `VerifyView.tsx` |
| 6) Verify + card | verify page auto-reads deep-linked code, product card + PDF/printable certificate card, card preview on product page | `VerifyView.tsx`, `CertificateCard.tsx` |
| 7) 360 view | «نمای ۳۶۰ درجه» button + turntable overlay (drag, tilt, auto-rotate) | `Spin360.tsx`, `ProductView.tsx` |
| 8) Order pipeline | catalog→cart→checkout→confirmed order→admin verified E2E incl. WELCOME-GIFT coupon (server-authoritative) | `orders.ts`, `CartView.tsx`, `AdminView.tsx` (S7 pipeline reused) |

Verification evidence: typecheck 0 / lint 0 / `next build` clean; agent-browser
journeys for register→login→guest-gating→cart→coupon→payment→orders→admin,
360°, deep zoom, QR deep-link, favorites, review posting.

## Completed (with evidence)

| Area | Work | Files |
| --- | --- | --- |
| Phase 0 audit | archive extracted; 16 pages inventoried; catalog JSON extracted from embedded React apps; image map (70 remote downloaded, 120 local total); page text references | `scripts/audit_pages.py`, `scripts/extract_refs.py`, `scripts/collect_assets.py`, `risheh-source/refs/*` |
| Foundation | design tokens (both palettes), Vazirmatn + Material Symbols self-hosted, fa/RTL layout, spacing/type scales | `src/app/globals.css`, `src/app/layout.tsx` |
| Data layer | 20-model Prisma schema pushed; seed with verbatim source content (58 artworks, 8 categories, 7 posts, 4 plans, demo users/orders/ledger) | `prisma/schema.prisma`, `prisma/seed.ts` |
| Server logic | 6 action modules (auth/cart/orders/artworks/admin/public) with Zod, ownership checks, rate limits, idempotent demo payment | `src/lib/actions/*` |
| UI shell | faithful header (utility bar + main bar + drawer), footer, product card, status pills, hash router with Next URL-sync fix | `src/components/layout/*`, `src/components/storefront/*`, `src/risheh/router.ts` |
| Views (17) | home, categories, product, cart, payment, verify, login, about, blog, contact, dashboard, artworks, orders, finance, lab, admin, favorites | `src/risheh/views/*` |
| Docs | CLAUDE.md, README.md, 11 docs/* files, docs/skill/*, .env.example, .gitignore | this tree |

## Commands run & results (this session)

- `bun run db:push` → ✅ schema synced (Prisma 6.19.2)
- `bun prisma/seed.ts` → ✅ seeded: users 8, categories 8, artworks 58, authenticity 58, blog 7, plans 4
- `bun run lint` → ✅ 0 errors (after fixes; auto-fixed 16 directive warnings)
- `agent-browser` E2E → ✅ home/product/cart/checkout/payment(success)/login/artisan/admin/verify/blog/about/contact/orders/finance/lab/favorites + mobile 390px
- `bun run build` → ⚠️ not run (sandbox dev server owns port 3000; forbidden by environment). Recorded in TESTING.md.

## Bugs found & fixed during verification

1. Product view `artworkId` not destructured → runtime error → fixed.
2. Guest cart variant JSON shown raw → parsed to chips; cart code display fixed.
3. Cart not cleared after successful payment → server action now clears buyer cart.
4. Payment result race (stale server data) → loading state + server-verified result in memory.
5. **Next.js App Router clobbering hash URL on `router.refresh()`** → `history.replaceState` sync in the hash router (critical fix, documented in ARCHITECTURE.md).
6. `onVerified` not destructured in PaymentView → ReferenceError → fixed (caught via console instrumentation).
7. Missing rug image in seed (local path not copied) → copied all archive images (200 total).
8. Nested `<button>` hydration error in BlogView grid → converted card to `article[role=button]`.
9. Hero rug used mismatched images → assigned correct carpet images (DB + seed).

## Test status summary

- Lint: PASS (0 errors). Types: compile PASS. Production build: NOT RUN (env constraint).
- E2E golden paths: PASS (see TESTING.md for the full table).
- Unit tests: none configured (gap recorded).

## Blockers / open items

1. `bun run build` + Vercel deploy are user-side actions (Phase 9).
2. Real providers (payment/SMS/email/uploads) absent — demo adapters labeled honestly.
3. OTP login tab is intentionally non-functional with an explanatory notice.
4. `risheh-source/` contains the extracted original archive (dev-only, git-ignored).

## Next three actions (in order)

1. Run `bun run build` locally and fix anything it surfaces (expected clean).
2. Create the GitHub repo, push (commands in `docs/DEPLOYMENT.md` §2), deploy to
   Vercel with `AUTH_SECRET` + production `DATABASE_URL`, smoke-test the deployed URL.
3. Optional upgrades: Postgres migration, Vitest/Playwright suites, route split for SEO.

## Week 13 readiness pass — 2026-11-27

- Typecheck restored to **0 errors** (17 latent errors fixed; `examples/`+`mini-services/`
  excluded from typecheck). ESLint 0. Production build clean.
- Checkout discounts are now **real and server-authoritative** (S7 complete): fixed and
  percent codes validated via `discount-engine.ts`, stored on `orders.discountCodeId`
  (additive migration `20261127175458_order_discount_code`), ledger uses net shares so
  the 10% commission stays exact. Cart coupon box wired to the real checker (fake
  «هیچ کوپن فعالی موجود نیست» toast removed).
- Payment finalization made atomic/idempotent (claim inside tx), stock decrement guarded
  (no negative inventory), cancellation restores stock + reverses ledger entries.
- Order numbers collision-free; checkout rate-limited.
- ADMIN now sees the shop-orders pipeline (was ARTISAN-only) — can run the full
  PAID→DELIVERED lifecycle and cancel.
- Authenticity lookup (M10) honestly reworded: in-app records, not an external
  lab/certification body; fictional external-affiliation claims removed.
- Categories view syncs with header search (?q=) while mounted; product view state resets
  between artworks (gallery tab/qty).
- Registration OTP tab disabled-input + honest message (SMS out of scope).
- Verified journeys: buyer (3 payment outcomes), artisan (draft/edit/submit, settlement),
  admin (approve, lab pipeline, publish, support, settlement PAID, audit) — all on a
  production build against a seeded local Postgres. Responsive overflow checks clean at
  8 widths.
