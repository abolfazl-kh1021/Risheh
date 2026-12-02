# CHANGELOG.md

All notable changes. Dates are build-session-relative (single working session).

## [0.15.1] — CI fix: Postgres schema swap before migrate deploy / docker build (2026-12-03)

- **fix(ci): P1012 "the URL must start with the protocol `file:`".** The repo
  ships the SQLite (sandbox) schema as `prisma/schema.prisma`, but the GitHub
  Actions "Lint & build" job connects with a `postgresql://` `DATABASE_URL` —
  `prisma generate` succeeded (it needs no URL) while `prisma migrate deploy`
  failed schema validation. The Prisma step now first switches to the
  production schema (`cp prisma/schema.postgres.prisma prisma/schema.prisma`,
  exactly the documented deploy procedure in `docs/DEPLOY-POSTGRES-FA.md`)
  before `prisma generate` + `prisma migrate deploy`. Same guard added to the
  Dockerfile builder stage, so the GHCR image also carries a postgres client
  (its entrypoint runs `migrate deploy` at boot). Local/sandbox runs are
  unaffected (they keep the SQLite schema + `file:` URL).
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
