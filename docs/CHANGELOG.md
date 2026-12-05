# CHANGELOG.md

All notable changes. Dates are build-session-relative (single working session).

## [Unreleased] — 360° viewer as generated standalone HTML (2026-12-05)

- **feat(3d): admin-selected product image → standalone HTML viewer file.**
  `src/lib/3d/viewerHtml.ts` composes the texture on the server (same placement
  maths as the admin preview), embeds it in a validated GLB and emits a
  self-contained page modelled on `Risheh_Artwork_3D_Viewer.html`. Stored in
  `product_3d_models.viewerHtml` (migration `20261205230000_3d_viewer_html`).
- `/3d-viewer/[modelId]` is now a route handler serving that HTML (PUBLISHED
  model + PUBLISHED product + Gold workshop only). Page has back button,
  rotate toggle, reset, fullscreen, buy link and a load-failure fallback.
- Admin rows get «صفحه HTML» / «دانلود فایل» (`/api/admin/3d-models/[id]/html`).
- fix(3d): glTF V coordinate flipped so artwork textures are upright.
- chore: removed unused legacy `Spin360` component.

## [0.16.2] — Postgres migration catch-up (fixes Docker/CI seed crash) (2026-12-03)

- **fix(db): new migration `20261203100000_plan_ladder_and_3d_studio`.**
  The v0.16.0 objects — `subscription_plans."order"` (ladder position),
  `plan_purchases` (seller plan purchases) and `product_3d_models` (Risheh
  3D Studio) — had only ever been created via `prisma db push` in the dev
  workflow; the versioned Postgres migrations never contained them. Docker,
  GitHub Actions and Vercel provision with `prisma migrate deploy`, so a
  fresh database lacked the objects and the demo seed crashed with
  `P2022: The column 'order' does not exist in the current database` on
  `prisma.subscriptionPlan.create()` (visible in the "Docker image & smoke
  test" job and in local `docker run`).
- Every statement is guarded (`ADD COLUMN IF NOT EXISTS`,
  `CREATE TABLE IF NOT EXISTS`, `duplicate_object` trap on FKs), so databases
  that already contain the objects (e.g. a Neon DB provisioned with `db push`)
  migrate cleanly instead of erroring.
- **Verified end-to-end against real PostgreSQL 16** (embedded binaries in the
  sandbox): fresh DB → `migrate deploy` applies all 6 migrations →
  `bun prisma/seed.ts` completes (8 users / 58 artworks / 4 plans ordered
  free=0→gold=3 / 2 plan purchases / 2 3D models) → app boots, `/api/health`
  200, homepage renders the Gold vitrine + published 3D model. Re-running the
  guarded SQL on a complete DB is a clean no-op.
- Action for existing deployments: none — `migrate deploy` (Vercel build /
  Docker entrypoint) picks the migration up automatically; data is untouched.
- Files: `prisma/migrations/20261203100000_plan_ladder_and_3d_studio/migration.sql` (new).

## [0.16.1] — 360° is a Gold-plan exclusive (2026-12-03)

- **fix(3d): the photo-turntable «نمای ۳۶۰ درجه» button no longer appears on
  every product.** It now renders only for artworks of GOLD-plan workshops and
  only while no published 3D model exists (once the real model is published,
  the volumetric viewer supersedes the photo turntable). Non-Gold products
  never show any 360° control; the deep-zoom button spans full width alone.
- **fix(3d): model generation eligibility tightened from Silver/Gold to
  Gold-only.** `ADVANCED_PLAN_IDS = ["gold"]`; server error message updated;
  admin studio picker locks every non-Gold workshop; the model URL is attached
  in the data layer only for gold sellers (defense in depth).
- Status: of the 54 published artworks, exactly 1 has a PUBLISHED 3D model
  (مرقع مناجات‌نامه — Gold workshop) and 1 sits in READY_FOR_REVIEW (فرش
  شکارگاه — Gold workshop). Models are made per-product in the admin studio;
  nothing is auto-generated or auto-published.
- Files: `src/risheh/views/ProductView.tsx`, `src/lib/3d/permissions.ts`,
  `src/lib/data.ts`, `src/risheh/views/AdminStudio3DSection.tsx`, docs.

## [0.16.0] — Seller-only membership ladder (buyable in-dashboard, admin-editable) + Risheh 3D Studio (2026-12-03)

### 1) Membership plans are a seller-only product

- **feat(plans): workshops buy/upgrade plans directly from their dashboard.**
  New `PlanPurchase` model + `purchasePlanAction` (`src/lib/actions/plans.ts`):
  ARTISAN-only, demo-gateway payment (clearly labeled), `PlanPurchase` row with
  amount/reference/expiry (bronze 3 / silver 6 / gold 12 months), `user.planId`
  switch, `SUBSCRIPTION` ledger debit, audit log, seller + admin notifications.
  Switching (down) to the free ladder is paymentless.
- **feat(plans): the admin owns the ladder itself.** `updatePlanAction` +
  `AdminPlansSection`: every plan's title/tag/price/unit/limits/support/
  discount/**feature list (one per line, ≤12)**/highlight/order editable from
  the admin panel; workshop purchases listed with totals for finance.
- **feat(plans): ladder order field.** `SubscriptionPlan.order` (free=0 …
  gold=3); every plans list is ordered `order asc, price asc` — free → gold.
- **feat(plans): richer per-tier features** (seed): bronze adds workshop
  discount-code creation + monthly sales report; silver adds the 360° model
  feature + occasion vitrines; gold adds 360° for all artworks + dedicated
  catalog page. The 3D perk is visually tagged (`view_in_ar`) in both the
  dashboard ladder and the admin editor.
- **feat(plans): buyers explicitly excluded.** Purchase action refuses
  non-ARTISAN roles with a clear message; the dashboard ladder is the only
  purchase surface; admin explainer states the buyer/seller split.
- **fix(shipping): «ارسال رایگان بیمه‌شده ریشه» is a one-time first-purchase
  gift, nothing else.** Removed the "plan holder" clause from
  `freeShippingEligible` (orders.ts) and `shippingFreeEligible` (data.ts);
  CartView note and ProductView guarantee line rewritten («هدیه یک‌باره برای
  نخستین خرید»). Plans never grant buyer shipping perks.
- **feat(dash): purchase history table** in the workshop dashboard (plan,
  amount, tracking ref, paid date, expiry).
- Files: `prisma/schema*.prisma` (+db push), `prisma/seed.ts` (order field,
  richer features, 2 demo purchases), `src/lib/actions/plans.ts` (new),
  `src/lib/actions/orders.ts`, `src/lib/data.ts`, `src/lib/types.ts`,
  `src/risheh/views/DashboardView.tsx` (`PlansSection`),
  `src/risheh/views/AdminPlansSection.tsx` (new), `src/risheh/views/AdminView.tsx`,
  `src/risheh/views/CartView.tsx`, `src/risheh/views/ProductView.tsx`.

### 2) Risheh 3D Studio — procedural 360° models for Silver/Gold products

- **feat(3d): offline procedural generator package** `python/risheh_3d`
  (Trimesh + NumPy + Pillow, zero paid APIs): 6 geometry generators
  (`framed` ★ reference reproduction with backing board, recessed textured
  panel, extruded beveled frame bars, optional medallion; `flat`; `plate`;
  `textile`; `pottery` lathe; `imported`), texture pipeline with aspect-safe
  letterboxing (artwork never stretched), GLB 2.0 exporter with named nodes +
  embedded textures + explicit PBR materials (`metallic=0` — trimesh's default
  renders black under model-viewer), glTF-top-down UV handling, structural GLB
  validator, CLI (`generate | validate | batch`) with failure reports and no
  empty files. All six generators smoke-tested; framed demo: 8 meshes / 424
  faces / 4 textures, VALID.
- **feat(3d): Colab batch notebook** `notebooks/Risheh_3D_Studio_Colab.ipynb`
  (install → photos → batch jobs → validate → download), free CPU runtime.
- **feat(3d): admin studio section** `استودیو مدل سه‌بعدی` in `#/admin`
  (`AdminStudio3DSection.tsx`): product picker locked to Silver/Gold
  workshops, generator params + live CLI/Colab command with copy, GLB upload
  → server-side signature+structure validation (`src/lib/3d/glb.ts`) →
  `READY_FOR_REVIEW` (or `FAILED` + stored report), real-model preview,
  approve → publish → unpublish lifecycle, reject with written reason, delete
  only for rejected/failed drafts, per-product version history — published
  versions are never overwritten or hard-deleted.
- **feat(3d): server-enforced gating.** `src/lib/3d/permissions.ts`
  (`checkProduct3dEligibility` — product's workshop must hold silver/gold) on
  every admin API route; ADMIN session required on all of them (list / upload /
  lifecycle / delete).
- **feat(3d): private storage adapter** `src/lib/3d/storage.ts` — GLBs live in
  `storage/3d-models/` outside the web root; served ONLY via
  `GET /api/3d-models/[id]/file`, which re-checks status per request:
  PUBLISHED → public, anything else → ADMIN-only (verified live: draft = 403,
  published = 200 `model/gltf-binary`). Interface ready for object-storage
  adapters on serverless hosts (R2 / Supabase free tiers documented).
- **feat(3d): storefront viewer** `src/components/3d/Product3DViewer.tsx`
  (model-viewer 4.0.0 via CDN — same runtime as the supplied reference HTML;
  poster, loading/slow/error states, auto-rotate + reset controls, RTL) +
  gold «نمای سه‌بعدی ۳۶۰ درجه» button on ProductView shown only when the
  artwork carries a PUBLISHED model (`ArtworkDTO.model3dUrl` from the public
  catalog query).
- **feat(3d): demo models seeded** — framed model of «مرقع مناجات‌نامه»
  (gold workshop) PUBLISHED and visible on the product page; textile model of
  the «شکارگاه» rug left READY_FOR_REVIEW to demo the review flow. GLBs in
  `prisma/seed-assets/`, copied into private storage by the seed.
- **docs**: `docs/3D_ARCHITECTURE.md` (system + data model + lifecycle +
  honesty rules + testing status) and `docs/3D_SETUP_FA.md` (Persian setup:
  CLI, Colab, admin workflow, storage options, migrations, self-check).
- Honest note: headless-CI Chromium (SwiftShader) cannot rasterize WebGL —
  the canvas stays dark in sandbox screenshots; the supplied reference HTML
  behaves identically in the same browser, so it is a sandbox artifact, not a
  product issue (viewer reports `loaded: true`, GLB fetch 200).

## [0.15.4] — Carousel fully responsive on phones (portrait banners + bottom copy) (2026-12-03)

- **fix(home): the banners were unreadable on phones.** The landscape
  1600×901 banners in a ~366×420 phone box kept only ~45% of their width
  under `object-cover` — subjects were cut, the bare app banner's baked copy
  shrank to an illegible sliver, and the copy overlay floated over nothing.
- **feat(home): phone-portrait banners.** A sharp script
  (`scripts/make-hero-portraits.mjs`) crops each banner's subject into a
  700×901 `hero-N-mobile.webp` (86–180 KB, q82). `<picture>` swaps the
  portrait source in below `sm` (`max-width: 639.98px`); md+/desktop keep
  the untouched landscape artwork (zero visual change there).
- **feat(home): bottom-anchored copy on phones.** Below `sm` the gradient
  flips to `bg-gradient-to-t` (dark from the bottom, taller bottom shade
  `h-56`) and the copy overlay anchors `justify-end` with `pb-16` so the
  subject stays visible above the text; from `sm` the old right-side
  landscape composition is restored.
- **fix(home): the bare app banner on phones.** Its baked copy only exists
  in the landscape file, so on phones the slide renders the standard React
  overlay (kicker/title/desc + CTA, `sm:hidden`), the floating pill CTA
  becomes `hidden sm:inline-flex` (no double buttons), and the whole-slide
  click still opens `#/app`.
- Verified headless: 390×844 — slides 1/5 fully composed, copy readable,
  CTA taps navigate (`#/categories/all`, `#/app`); 768×900 and 1440×900
  unchanged vs 0.15.2/0.15.3.
- Files: `src/components/storefront/HeroCarousel.tsx`,
  `src/risheh/views/HomeView.tsx`, `scripts/make-hero-portraits.mjs`,
  `public/assets/img/hero/hero-1..5-mobile.webp`.

## [0.15.3] — Carousel buttons fixed + app-install slide gets a real button (2026-12-03)

- **fix(home): every carousel button was dead — CTAs and progress dots never
  received their clicks.** The container took `setPointerCapture()` on every
  `pointerdown`; Chromium then retargets the following `click` to the capture
  target (the carousel container), so React never dispatched it to the slide
  CTA or the dots underneath. Capture is now taken only after the pointer has
  moved `DRAG_ACTIVATE = 10` px (`pressedRef` + `draggingRef` gate the drag),
  which makes a plain press/tap a normal click. Verified headless (Chromium):
  all five dots change slides, all five CTAs navigate
  (`#/categories/all`, `#/verify`, `#/blog`, `#/about`, `#/app`), drag still
  switches slides, right-click no longer starts a drag.
- **feat(home): the app-install slide (bare banner) now carries a visible gold
  CTA pill** («نصب اپلیکیشن ریشه») drawn in the banner's open copy space under
  the baked store badges, with the same entrance animation as the copy slides.
  The whole bare slide remains clickable. Its action changed from scrolling to
  the homepage `#app-install` card to **navigating to the dedicated app-install
  page `#/app`** (`target: "app"`; the unused `scrollTarget` mechanism was
  removed from `CarouselSlide`).
- Files: `src/components/storefront/HeroCarousel.tsx`,
  `src/risheh/views/HomeView.tsx`.

## [0.15.2] — Hero carousel redesign with hand-crafted banners (2026-12-03)

- **feat(home): full-colour painted banners replace the washed-out slides.**
  The five carousel slides now use purpose-crafted banners
  (`public/assets/img/hero/hero-1..5.webp`, converted from the supplied PNGs
  1672×941 → 1600×901 WebP q82, 2.3 MB → 153–200 KB each). Subject sits on
  the banner's left, Persian copy occupies the open dark-teal right side.
  Gradients were lightened so the artwork stays vibrant (old slides dimmed
  images to 35–55% opacity); the slide-1 framed-artwork duplicate was removed.
- **feat(home): Ken Burns + staggered copy entrance.** The active banner
  slowly zooms (`.hero-kenburns`, 8.5 s) and the kicker/headline/desc/CTA
  rise in with delays (`.hero-rise-1..4`, keyed remount per active slide).
  Both are neutralised by the existing global `prefers-reduced-motion` rule.
- **feat(home): `bare` banner slides.** `CarouselSlide.bare` renders no React
  copy overlay — used by the app-install slide whose banner carries its own
  baked-in Persian copy + store badges (no text duplication). The whole bare
  slide is one keyboard-reachable button (scrolls to `#app-install`); below
  `lg` the image anchors to `object-right` so the baked text never clips.
- Delivery for the client: `risheh-carousel-update.zip` — hero images folder +
  replacement files (`HeroCarousel.tsx`, `HomeView.tsx`) + CSS append snippet,
  verified on desktop and 390 px mobile.

## [0.15.1] — CI & Vercel fix: Postgres schema swap before migrate deploy / docker build / vercel-build (2026-12-03)

- **fix(ci): P1012 "the URL must start with the protocol `file:`".** The repo
  ships the SQLite (sandbox) schema as `prisma/schema.prisma`, but both the
  GitHub Actions "Lint & build" job and the Vercel build (`vercel-build`)
  connect with a `postgresql://` `DATABASE_URL` — `prisma generate` succeeded
  (it needs no URL) while `prisma migrate deploy` failed schema validation.
  The schema is now switched to the production Postgres edition
  (`cp prisma/schema.postgres.prisma prisma/schema.prisma`, the documented
  procedure in `docs/DEPLOY-POSTGRES-FA.md`) before generate/migrate in all
  three production paths: the CI Prisma step, the `vercel-build` npm script,
  and the Dockerfile builder stage (so the GHCR image also carries a postgres
  client — its entrypoint runs `migrate deploy` at boot). Local/sandbox runs
  are unaffected (they keep the SQLite schema + `file:` URL).
  Verified: `prisma validate --schema prisma/schema.postgres.prisma` passes
  with a postgres URL; the sqlite schema + postgres URL reproduces P1012.

## [0.15.0] — Plan ladder rework, homepage Vitrine, real certificate PDF, high-quality QR, auto-issued ownership cards, gated free shipping (2026-12-02)

### Added
- **feat(plans): free → gold ladder (requirement 1).** The subscription
  ladder is now `free (۰ تومان — ۵ اثر در هر ماه) → bronze (۱٬۵۰۰٬۰۰۰ / ۳ ماه)
  → silver (۲٬۷۰۰٬۰۰۰ / ۶ ماه) → gold (۴٬۸۰۰٬۰۰۰ / سالانه, نامحدود + ویترین)`.
  The «پلن پیشکسوتان و گنجینه ملی» plan is removed (seed + admin UI); admins
  see «رایگان» for zero-price plans. The artisan dashboard gained a full
  plans showcase (`data.plans`, loaded for ARTISAN sessions) with the current
  plan highlighted. Production DBs: `scripts/update-plans-production.mjs`
  (idempotent upsert + migrates `national` users to `gold`).
- **feat(home): «ویترین ریشه» (requirement 2).** New homepage section between
  featured products and app-install. Shows (a) published artworks of
  `planId === "gold"` workshops (SellerDTO now carries `planId`) and
  (b) artworks discounted ≥ 15% from `compareAtPrice` (any occasion), sorted
  strongest-discount-first, capped at 12. Cards carry a gold «استادکار پلن
  طلایی» badge and a «N٪ تخفیف ویژه» badge with strikethrough original price.
- **feat(certificate): real downloadable PDF (requirement 3).** The old
  print-to-PDF flow could yield an empty page (white-on-white text, dropped
  backgrounds, `position:fixed` clipping — browser-dependent). New
  `components/storefront/certificatePdf.ts` renders the certificate onto an
  offscreen canvas at A4-landscape print resolution (2339×1654, Vazirmatn
  webfont, native RTL shaping, artwork image + high-EC QR from the `qrcode`
  package) and embeds it full-bleed into a real PDF via jsPDF. The overlay's
  primary button is now «دانلود PDF کارت اصالت» (print kept as a secondary
  option). Verified: the generated PDF contains every field and its QR scans
  to the on-site verify URL.
- **feat(qr): scan quality (requirement 4).** `ArtworkQrBadge` renders at 2×
  display size (crisp downscale), EC level Q, quiet-zone margin, brighter
  chip (opacity 0.45 → 0.70, white bg 75%), product-page badge 72 → 96px.
  `ArtworkQrSolid` (certificate/verify) is EC level H, 2× supersampled.
  zbar-decodes at every supported display size without zooming.
- **feat(certificate): auto-issued ownership cards (requirement 5).** New
  `OwnershipCertificate` model (unique per order+artwork). `verifyDemoPaymentAction`
  creates one row per purchased item inside the payment transaction with
  buyer name/phone/city + order number + deterministic serial
  `RSH-CERT-<order>-NN` + artwork hologram. The buyer's orders list opens the
  certificate overlay pre-filled (buyer band added to `CertificateCard`);
  no manual input anywhere. Migration for Postgres:
  `prisma/migrations/20261202090000_ownership_certificates`.
- **feat(shipping): gated free insured shipping (requirement 6).**
  «ارسال رایگان بیمه‌شده ریشه» is now only for the buyer's FIRST successful
  purchase or plan holders. `data.shippingFreeEligible` (order-count query +
  `planId`) drives the cart UI (option removed + explanatory note for
  ineligible users, tipax pre-selected); `createOrderAction` re-validates
  server-side and rejects ineligible `free` requests. The `courier` ghost
  enum (priceless → ۰ تومان bug) was removed from the shipping schema.

### Changed
- `verifyAuthenticityAction` no longer uses `mode: "insensitive"` (SQLite
  sandbox compatibility + Prisma 6.19 typing); case-insensitivity is achieved
  by upper-casing the input and matching stored upper-case codes.
- Sandbox/preview Prisma datasource switched to SQLite
  (`db/custom.db`); the verbatim PostgreSQL/Neon datasource is preserved in
  `prisma/schema.postgres.prisma` (now including `OwnershipCertificate`).

## [0.14.0] — Phone auth, image-trust suite, 360° view, order-pipeline hardening (2026-11-29)

### Added
- **feat(auth): phone-identity accounts + demo OTP.** The mobile number
  (09XXXXXXXXX, unique) is now the login identity; email became optional
  contact info (`users.email` nullable + unique, additive migration
  `20261129120000_phone_identity_otp`). Registration is two-step:
  `requestRegisterOtpAction` (validates payload, checks the number is not yet
  registered, stores a hashed 6-digit code + payload snapshot, 5-min expiry,
  5-attempt cap) and `completeRegisterAction` (verifies the code, creates the
  user + session). Because no SMS provider is configured, the code is returned
  by the action and shown on screen in a clearly labeled gold «حالت نمایشی»
  box (per requirement 4). Login is strictly phone + password — unregistered
  numbers are rejected with a pointer to registration. Seeded demo accounts
  now carry phones: buyer `09120000002`, artisan `09120000001`, admin
  `09120000000` (password `risheh1403`).
- **feat(auth): guest gating.** Guests may browse the entire catalog but can
  no longer purchase or interact: `addToCartAction`, `createOrderAction` and
  `createReviewAction` all reject anonymous callers; the client redirects
  guests to `#/login` with a friendly toast on cart/favorite/review actions;
  the cart view shows a login-required banner for guests (items preserved).
- **feat(reviews):** buyers can post ratings + comments on published artworks
  (`createReviewAction`, login-only, rate-limited, artwork rating aggregate
  recomputed server-side); guests see a login prompt instead of the form.
- **feat(upload): smart image compression (trust #1).** `POST /api/upload`
  accepts JPEG/PNG/WebP/AVIF ≤ 15MB, auto-rotates (EXIF), downscales to
  1600px long edge and re-encodes to WebP quality 80 (sharp). The ORIGINAL
  file is stored outside the web root (`storage/private-uploads/`) and never
  served; only the processed WebP lands in `public/uploads/`. Artisan artwork
  form gained a «بارگذاری از دستگاه» button; `artworks.ts` accepts `/uploads/`
  paths.
- **feat(zoom): deep-zoom tile server + viewer (trust #2).** `GET /api/zoom`
  serves a 256px WebP tile pyramid cropped from the source with sharp; the
  source is capped at 2048px (`MAX_EDGE`) so full resolution can never leak —
  max zoom equals the protected source (requirement: «معادل ۲۰۰۰ تا ۲۵۰۰px»).
  New `DeepZoomViewer` overlay (pan, wheel, pinch, double-tap, buttons,
  native-level tile selection, content-sized edge tiles) opened from the
  product page button «بزرگ‌نمایی تکه‌تکه».
- **feat(qr): authenticity QR watermark (trust #3).** Every product image
  carries a faint QR chip (bottom-left, 45% opacity, white backing) encoding
  `<origin>/#/verify/<کد اثر>`; scanning opens the verify page with the
  product's full info card (image, title, artisan, description, price,
  «مشاهده صفحه محصول و خرید»). `VerifyView` accepts `#/verify/<code>` deep
  links and auto-runs the lookup.
- **feat(verify): digital authenticity card.** New `CertificateCard` +
  `CertificateOverlay` (palette-faithful, RTL) with unique artwork code,
  hologram code, artisan, origin, dimensions/materials, official valuation,
  issue date, signature area, big QR and site branding; «چاپ / دریافت PDF»
  prints only the card via `body.printing-certificate` CSS (A4 landscape).
  The card is previewed on the product page («کارت اصالت همراه سفارش») so
  buyers see exactly what they will receive.
- **feat(360): «نمای ۳۶۰ درجه» turntable viewer.** `Spin360` overlay on the
  product page — drag (pointer/touch) to spin through the artwork's gallery
  frames distributed around a virtual circle with a rotateY tilt inside each
  segment, auto-rotate toggle, angle counter; honestly labeled «نمایشی» until
  a dedicated frame set exists (requirement 7).
- **feat(carousel): autoplay progress bar.** The hero bottom bar keeps «no
  arrows» and gains a gold fill that animates over the 5s autoplay interval
  on the active dot (paused while hovered/dragged) plus a «۴/۵» counter.
- **feat(scripts):** `scripts/reprocess-images.mjs` — one-time bulk WebP
  optimization for existing images (in-place for WebP ≥ 8% saving, SQL printout
  for PNG/JPG siblings); `scripts/responsive-audit.sh` — overflow audit across
  360→1440px for all 14 views.

### Changed
- `User.email` is now nullable (unique); all audit actors and admin contact
  columns fall back `phone → email → name`. `SessionUser`/`SessionUserDTO`
  expose `phone`. Admin member-request/redemption tables show `userContact`.
- Cart actions no longer create guest carts (`ensureGuestKey` retired from
  cart/order actions); orders are buyer-linked by definition.
- Seed gives every demo user a unique mobile number; `phoneOtp` cleared on reseed.

### Verified
- Typecheck 0 errors, ESLint 0 errors, production build clean (routes:
  `/`, `/api/health`, `/api/vitals`, `/api/upload`, `/api/zoom`).
- E2E (agent-browser): register (OTP shown on screen) → login by phone →
  browse as guest (cart/favorite redirect to login) → add to cart →
  WELCOME-GIFT coupon (−۳۰۰٬۰۰۰) → checkout → demo payment SUCCESS →
  order visible with discount → admin pipeline advances PAID → PREPARING;
  360° + deep-zoom + QR deep-link `#/verify/RSH-9912` + certificate print
  overlay verified on desktop; overflow audit clean at 360/390/560/768/1024/1440.

## [0.13.0] — Dedicated app download page (#/app)
## [Unreleased] — Week 13 readiness (2026-11-27)
- fix(orders): atomic, idempotent payment finalization; guarded stock decrement in a
  single transaction; cancel-after-pay restores stock and reverses ledger entries.
- feat(checkout): server-authoritative discount codes at checkout (fixed + percent,
  caps, audience, per-user limit); `orders.discountCodeId` additive migration;
  cart coupon box now performs a real server check.
- fix(ledger): SALE/COMMISSION written from post-discount net shares (10% exact).
- fix(admin): ADMIN role now loads the shop-orders pipeline (was artisan-only).
- fix(ui): categories view syncs with header search; product view state resets per artwork;
  verify-page footer chips wrap at narrow widths; OTP tab input disabled (out of scope).
- docs(verifiy): honest M10 wording — in-app records, not an external lab certificate.
- chore(ts): 17 latent type errors fixed; tsconfig excludes examples/mini-services/scripts.

### Added
- `AppView` (`#/app`): a standalone download page for visitors who cannot scan the QR —
  hero with app icon + «نصب رایگان / بدون فروشگاه اپ / حجم کم» badges, a dark-teal
  download card (matching the homepage install card) whose PRIMARY action is the gold
  «دانلود برنامه» button, a live QR (encodes `<origin>/#/app` so scans land exactly on
  this page), six app-feature cards, three per-platform install-step cards
  (Android/iOS/desktop, Persian numerals), and a 3-item FAQ accordion.
- `lib/install-prompt.ts`: shared `beforeinstallprompt` store — the event is captured at
  module-import time (before any component mounts) and offered to all install surfaces
  via `useSyncExternalStore`; `consumeInstallEvent()` makes the one-shot prompt safe.
- Entry points to the page: «صفحه دانلود اپ» link in the homepage install section,
  «نصب اپلیکیشن» in the mobile drawer (after استعلام اصالت) and in the footer customer
  services column, plus a «نصب اپلیکیشن» shortcut in `manifest.webmanifest`.

### Changed
- `AppInstallSection` now uses the shared install store (an early browser prompt is no
  longer missed); download button behavior on `#/app`: native install dialog when the
  event exists, iOS Add-to-Home-Screen guide on iPhone UA, browser-menu manual guide
  as the click fallback otherwise.

### Fixed
- `HeroCarousel` reduced-motion check used `reducedMotion.current` on a boolean — the
  560ms transition never disabled for users preferring reduced motion.

## [0.12.0] — Launch-readiness: carousel, search 404, drawer UX, app install

### Added
- `HeroCarousel` (homepage): timed autoplay (5s, pauses on hover/focus/drag and when the
  tab is hidden), pointer/touch drag BOTH directions (LTR track inside the RTL page),
  clickable dots, NO arrows; five slides each promoting a different site section with its
  own curated image (store, authenticity verification, blog, about/ateliers, app install).
- `AppInstallSection` (homepage, `#app-install`): compact app card with icon, three key
  features and a REAL install path — native `beforeinstallprompt` prompt on Chromium,
  iOS Add-to-Home-Screen guide, installed-state pill, and a live QR code generated from
  the current origin (`qrcode.react`) so scanning it on any deployment opens the site on
  the visitor's phone and completes installation as a PWA.
- `NotFoundView` — branded 404 page used for (a) search queries with no matches in the
  database (CategoriesView), (b) unknown hash routes (RishehApp), (c) missing artworks
  (ProductView); always offers browse/home actions + category suggestions.
- Mobile drawer: search bar at the very top (directly above «خانه»), submits to
  `categories/all?q=` and closes the drawer.
- Drawer «سفارش‌ها و پیگیری» for signed-in users; ARTISAN gets «مدیریت آثار من».

### Changed
- Drawer is role-aware: «تخفیف‌ها و کدهای هدیه» and the desktop utility-bar «تخفیف‌ها»
  are hidden for guests (visible after ورود/ثبت‌نام); «پیشخوان مدیریت» shows only for
  ADMIN. `DiscountsView` itself now shows a login gate for guests (hooks-safe).
- Drawer links: taller tap targets (min-h-11, py-3) + Escape closes the drawer.

### Fixed
- Hydration mismatch on deep links (`#/product/x`, `#/login` reload): the hash router now
  renders the SSR-consistent «home» state first and adopts the real hash right after
  hydration — no React hydration error, server HTML is reused.
- Hero carousel slide backgrounds: slides were missing `relative`, so every slide's
  absolute background stacked on the track instead of its own slide — each slide now
  clips its own image (`relative overflow-hidden`); section slides show their image
  clearly (no luminosity blend), hero slide keeps the original treatment.
- `onPointerLeaveCapture` was an invalid React handler (pointerleave does not bubble) —
  autoplay-resume now rides the plain `onPointerLeave`.
- Inputs on phones are forced to 16px with `!important` — Tailwind cascade layers were
  letting `text-body-sm`/`text-[14px]` utilities defeat the base rule, so Safari still
  zoomed into search/login fields on focus.

## [0.11.0] — Installable mobile web app (PWA)

### Added
- Web app manifest, service worker (offline page + static asset cache), generated icons
  (192/512, maskable, apple-touch).
- `MobileTabBar`: app-style bottom navigation (خانه، دسته‌ها، علاقه‌مندی، سبد، حساب) below `md`.
- `PwaProvider`: install card (Android/Chromium + iOS Safari hint), offline banner.
- Safe-area support (`viewport-fit=cover`), 16px inputs on phones, touch-action tuning.
- Home categories became a swipeable row on phones; drawer gained «علاقه‌مندی‌ها».

## [0.10.1] — Responsive pass & category/CTA fixes

### Fixed
- Header is now `sticky` (was `fixed` + a 104px offset that was ~20px too short), so it no
  longer covers the category chip bar on `#/categories/*`.
- Category chips wrap on md+ (scroll with snap on phones) so «تابلو، نگارگری، خوشنویسی و نقاشی»
  is never clipped; `src/lib/categories.ts` guarantees all 8 canonical categories are present
  even if the local DB was seeded before the 8th existed.

### Changed
- `ProductCard`: redesigned «افزودن به سبد» CTA (full-width gradient button + gold icon bubble),
  price row on its own line, 2-line title clamp.
- Responsive: mobile search row in header, nav at `xl`, drawer lists all categories,
  fluid type/gutter tokens in `globals.css`, responsive headings on About/Blog/Contact/Verify/
  Login/Product, product purchase row wraps on phones, footer grid 1/2/4 columns, cart touch targets.

## [0.10.0] — Docker & CI/CD

### Added
- `Dockerfile` — multi-stage (deps → build → runner): Bun for lockfile-exact
  installs, production build on Node 22 with Next standalone output, non-root
  runtime (uid 1001), `HEALTHCHECK` on `/api/health`.
- Demo DB baked into the image: builder runs `prisma db push` + seed; pristine
  SQLite stored at `/opt/seed-db`; `docker/entrypoint.sh` restores it on first
  boot so `docker run` works out of the box from a fresh clone.
- `docker-compose.yml` — web service with named volume `risheh-db` (`/app/db`),
  healthcheck, `restart: unless-stopped`; commented Postgres service as the
  pre-staged datasource swap path.
- `.dockerignore` — secrets (`/.env*`) never enter the build context; sandbox
  artifacts, docs and stale runtime data excluded.
- `.github/workflows/ci.yml` — on push to `main` and PRs:
  - `quality`: `bun install --frozen-lockfile` → prisma generate + SQLite schema
    in `$RUNNER_TEMP` → `lint` → `build` (first place the production build is
    verified, since the dev sandbox cannot run `next build`).
  - `docker`: Buildx build with GHA cache → container smoke test (boot +
    `/api/health` polling) → publish `ghcr.io/<owner>/<repo>:latest` +
    `:sha-<sha>` on main (built-in `GITHUB_TOKEN`, no extra secrets).
- `/api/health` — DB-free liveness probe for Docker, Compose and CI.
- `package.json`: `db:seed` script.

### Changed
- Seed data moved into the repo: `prisma/seed-data/{catalog,asset_map}.json`
  (was: gitignored `risheh-source/refs/`) — `prisma/seed.ts` updated; seeding
  now works from a fresh GitHub clone.
- `docs/DEPLOYMENT.md`: §8 Docker, §9 CI/CD pipeline, honest-status header.

## [0.9.0] — Performance, loading UX & responsiveness pass

### Added
- Logo splash screen: `src/risheh/SplashScreen.tsx` + route-level `loading.tsx`
  (emblem + spinner ring, streamed from the HTML shell) and `ViewFallback.tsx`
  skeletons for lazily-loaded views.
- Code splitting: 10 heavy views dynamically imported (`RishehApp.tsx`).
- RUM: `web-vitals` (LCP/INP/CLS/TTFB/FCP) beacon → `src/app/api/vitals/route.ts`.
- TTL cache-aside for the public catalog with stampede protection and explicit
  invalidation on catalog-affecting writes (`src/lib/cache.ts`).
- `useDebouncedValue` hook (300 ms) applied to categories search.
- Optimistic favorites with rollback + error toast.
- `docs/PERFORMANCE.md`: full 31-item audit table, metrics, manual steps.

### Performance
- Images: 198 files JPEG/PNG → optimized WebP (31.6 MB → 13 MB, logo
  1.8 MB → 91 KB; hero kept at 1600px/q80). References in seed + refs JSONs
  rewritten; DB re-seeded; zero broken links (browser sweep).
- Icon font subsetted via official codepoints: Material Symbols 3.8 MB → 114 KB
  (liga ligatures preserved; sweep-verified in all views).
- `next.config.ts`: AVIF/WebP image formats, cache headers (fonts immutable 1y,
  images 30d+SWR, vitals no-store), `compress: true`.
- Data layer: cart filtered in DB (was: load all visitors' carts), artisan
  branch reads parallelized (6 sequential awaits → Promise.all), admin revenue
  via `aggregate(_sum)`, favorites `select` minimal.
- Prisma indexes: reviews(artworkId), favorites(artworkId),
  verification_events(recordId), lab_requests(sellerId, artworkId).
- Fonts preloaded (React 19 `preload()`), hero LCP images `fetchPriority=high`.

### Verified
- Lint 0 errors; browser E2E: splash, home desktop/mobile 390/768, product
  (dynamic chunk), categories search, admin panel (dynamic chunk + aggregate),
  optimistic favorite flow, sticky footer; zero image 404s; no horizontal
  overflow 360→1536px; TTFB 42 ms warm.

## [0.8.0] — Phases 0–8 complete (this build)

### Added
- Full Risheh application: 17 views (storefront, discovery, product, cart/checkout,
  demo payment gateway + results, auth, buyer/artisan dashboards, artwork CRUD,
  orders/shipping, finance/settlements, authenticity lab, public verification,
  admin operations, favorites) in a hash-routed SPA at `/`.
- Design system: both source palettes (M3 tonal + home brand), Vazirmatn +
  Material Symbols self-hosted, ornamental utilities (`.ornament-line`,
  `.persian-gold-gradient`, `.craft-shadow`, persian patterns), warm elevations.
- Data layer: 20 Prisma models; seed with verbatim source content (58 artworks,
  8 categories, 7 blog posts, 4 subscription plans, demo users/orders/ledger).
- Server Actions: auth (scrypt + httpOnly sessions), cart (guest + user),
  orders (server totals, stock checks, validated transitions), demo payment
  (server-issued authority, idempotent verification, ledger writes),
  artwork CRUD (ownership checks), admin ops (server role gate, audit log),
  public verification, contact/newsletter.
- Documentation system: CLAUDE.md, README, 11 docs/* files, docs/skill manifest,
  docs/reference (original contract), .env.example, .gitignore.
- Asset pipeline: 120 curated images (70 remote Stitch images downloaded),
  fonts, generated home-image map module.

### Fixed (during browser verification)
- Product view `artworkId` prop not destructured (runtime error).
- Next.js App Router clobbering hash URLs on `router.refresh()` — URL sync fix in
  the hash router.
- Payment result race for guests (loading state + server-verified in-memory result).
- Cart not cleared after successful payment; variant JSON rendered raw → chips.
- Nested `<button>` hydration error in blog grid.
- Missing/incorrect image assignments (hero rug gallery, vase image).

### Security
- scrypt password hashing, timing-safe compare, signed httpOnly sessions.
- Server-side role/ownership checks on every action; Zod validation everywhere.
- Rate limiting on auth/contact/newsletter/verification/settlement endpoints.
- No card/CVV storage (none collected); demo payment labeled explicitly.

### Known gaps (honest)
- Production build not yet run (sandbox constraint) — see HANDOFF.md.
- GitHub push / Vercel deploy not performed (user actions).
- No unit/E2E automated suites committed; OTP/email/uploads/providers absent
  (demo-labeled); in-memory rate limiter.

## [0.1.0] — Phase 0
- Archive audit, inventory, asset mapping, documentation bootstrap, scaffold.
