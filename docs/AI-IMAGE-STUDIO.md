# ریشه — راه‌اندازی پردازش غیرهم‌زمان تصاویر محصول

این پیاده‌سازی برای محیط واقعی از این مسیر استفاده می‌کند:

1. Next.js روی Vercel فقط مجوز کوتاه‌عمر آپلود می‌سازد.
2. مرورگر فروشنده فایل اصلی را مستقیم با HTTP PUT به یک bucket خصوصی در Cloudflare R2 می‌فرستد.
3. Next.js شناسه‌ی تصویر را در PostgreSQL ثبت می‌کند و یک job کوچک در Redis قرار می‌دهد.
4. Worker روی Railway job را می‌خواند، فایل اصلی را از R2 می‌گیرد و به FastAPI می‌فرستد.
5. FastAPI با rembg/U2Net سوژه را جدا می‌کند و پس‌زمینه‌ی استودیویی خنثی می‌سازد؛ کانواس خروجی 1600×1600 و WebP بدون اتلاف است و RGB خود محصول به‌صورت عمدی color-grade یا sharpen نمی‌شود.
6. Worker خروجی WebP را در R2 ذخیره می‌کند و وضعیت تصویر را به READY_FOR_REVIEW تغییر می‌دهد.
7. مدیر در «استودیوی تصاویر هوشمند» عکس اصلی و خروجی را کنار هم می‌بیند و می‌تواند خروجی، اصل یا هیچ‌کدام را تایید کند.
8. مسیر عمومی تصویر فقط بعد از تایید مدیر، نسخه‌ی انتخاب‌شده را با URL امضاشده‌ی کوتاه‌عمر در اختیار بازدیدکنندگان قرار می‌دهد.

## متغیرهای محیطی

### Vercel (Project → Settings → Environment Variables)

- DATABASE_URL: آدرس pooled PostgreSQL.
- DIRECT_DATABASE_URL: آدرس مستقیم PostgreSQL برای migration.
- AUTH_SECRET: راز نشست‌های سایت.
- R2_ACCOUNT_ID
- R2_BUCKET_NAME
- R2_ACCESS_KEY_ID
- R2_SECRET_ACCESS_KEY
- REDIS_REST_URL
- REDIS_REST_TOKEN
- IMAGE_STUDIO_TOKEN (همان secret در هر سه سرویس: Vercel، FastAPI و Worker)
- IMAGE_STUDIO_QUEUE_KEY (اختیاری؛ باید با مقدار Worker یکسان باشد، پیش‌فرض در کد یکسان است)

در Vercel نیازی به IMAGE_STUDIO_URL یا REDIS_URL نیست؛ درخواست پردازش از خود Vercel اجرا نمی‌شود و Redis از REST API فراخوانی می‌شود.
REDIS_REST_URL/TOKEN باید به همان Redis database اشاره کند که REDIS_URL در Worker به آن متصل است.

### Railway — سرویس‌ها

از GitHub repo همین پروژه دو سرویس پردازشی و یک سرویس Redis بساز. نکته‌ی مهم: سرویس‌های `image-studio` و `image-worker` باید در **یک Railway project و یک environment یکسان** باشند تا آدرس خصوصی `.railway.internal` بین آن‌ها resolve شود.

**1) image-studio**
- Source repository: Risheh GitHub repository
- Build → Dockerfile path (Railway service variable): `RAILWAY_DOCKERFILE_PATH=python/image_studio/Dockerfile`
- No public domain is required; leave the service on private networking.
- Service variables: IMAGE_STUDIO_TOKEN و U2NET_HOME=/models
- یک Volume پایدار به مسیر /models متصل کن تا مدل U2Net در هر redeploy دوباره دانلود نشود.
- سرویس را عمومی نکن؛ Worker باید از Railway private networking به آن دسترسی داشته باشد.

**2) image-worker**
- Source repository: Risheh GitHub repository
- Build → Dockerfile path (Railway service variable): `RAILWAY_DOCKERFILE_PATH=python/image_studio/Dockerfile`
- Start command: `python worker.py` (this overrides the Dockerfile CMD)
- No public domain is required.
- Variables: REDIS_URL, IMAGE_STUDIO_URL, IMAGE_STUDIO_TOKEN, APP_BASE_URL, R2_ACCOUNT_ID, R2_BUCKET_NAME, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY.
- Optional queue tuning variables: IMAGE_STUDIO_QUEUE_KEY, IMAGE_STUDIO_QUEUE_GROUP, IMAGE_STUDIO_MAX_ATTEMPTS (default 3), IMAGE_STUDIO_RECLAIM_IDLE_MS (default 1800000 / 30 minutes).
- مقدار IMAGE_STUDIO_URL را آدرس خصوصی سرویس FastAPI قرار بده، برای مثال http://image-studio.railway.internal:8000.
- مقدار APP_BASE_URL را آدرس اصلی سایت روی Vercel قرار بده.
- هر replica یک job را در هر زمان پردازش می‌کند. برای ظرفیت بیشتر می‌توان تعداد replica را زیاد کرد.

**3) Redis**
- یک Redis سازگار با Redis Streams ایجاد کن (برای نمونه Upstash Redis یا Redis در Railway).
- آدرس REST و token را به Vercel بده؛ آدرس TCP/TLS همان دیتابیس را به Worker بده.
- اگر Redis در Railway ساخته شده، برای Next.js روی Vercel باید آدرس TCP/TLS قابل دسترس عمومی و امن آن را استفاده کنی؛ استفاده از Upstash به‌خاطر REST API برای Vercel ساده‌تر است.

## Cloudflare R2 و CORS

- یک bucket خصوصی با نام دلخواه بساز.
- یک S3 API token با مجوز Object Read & Write فقط برای همان bucket بساز.
- Account ID، Access Key ID، Secret Access Key و نام bucket را در محیط‌های بالا ثبت کن.
- CORS bucket را طوری تنظیم کن که فقط دامنه‌های واقعی سایت اجازه‌ی PUT داشته باشند؛ مجازها: فقط PUT؛ headerهای مجاز: Content-Type؛ header پاسخ قابل‌خواندن: ETag. درخواست HEAD از Vercel به R2 است و به CORS مرورگر مربوط نیست.
- نمونه‌ی policy برای دامنه‌ی سایت و localhost توسعه (دامنه‌ها را با دامنه‌های واقعی خودت جایگزین کن):

```json
[
  {
    "AllowedOrigins": ["https://YOUR-DOMAIN.COM", "http://localhost:3000"],
    "AllowedMethods": ["PUT"],
    "AllowedHeaders": ["Content-Type"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
```
- برای Preview و دریافت تصویر لازم نیست bucket را public کنی، چون سایت URLهای امضاشده می‌سازد.

## دیتابیس

Migration با نام 20261204190000_image_studio_assets باید روی PostgreSQL اجرا شود. پس از push شاخه به GitHub، در Vercel build pipeline فعلی prisma migrate deploy اجرا می‌شود. در محیط لوکال SQLite، bunx prisma db push بعد از انتخاب schema محلی را اجرا کن.

## اجرای لوکال با Docker Compose

1. مقادیر R2 و IMAGE_STUDIO_TOKEN را در فایل .env قرار بده.
2. اجرا کن:

\`\`\`bash
docker compose -f docker-compose.yml -f docker-compose.image-studio.yml up --build -d
\`\`\`

3. وضعیت سرویس‌ها:

\`\`\`bash
docker compose -f docker-compose.yml -f docker-compose.image-studio.yml ps
docker compose -f docker-compose.yml -f docker-compose.image-studio.yml logs -f image-worker
\`\`\`

در اجرای اولین job، مدل U2Net داخل volume دانلود می‌شود و ممکن است شروع اولین پردازش طولانی‌تر باشد.

## وضعیت‌ها و حفظ اصالت اثر

- UPLOADING → QUEUED → PROCESSING → READY_FOR_REVIEW
- مدیر می‌تواند PROCESSED یا ORIGINAL را تایید کند؛ در این صورت وضعیت APPROVED می‌شود.
- تصمیم رد، وضعیت REJECTED ایجاد می‌کند.
- Worker با Redis Streams و consumer group کار می‌کند؛ پیام تا پایان موفق پردازش ACK نمی‌شود و پیام‌های باقی‌مانده در حالت pending پس از ۳۰ دقیقه توسط worker دیگری قابل claim هستند. خطاهای پردازش حداکثر سه بار retry می‌شوند؛ پس از آن FAILED ثبت می‌شود. در صورت شکست پردازش، مدیر می‌تواند عکس اصلی را مستقیماً بررسی و به‌عنوان fallback تایید کند.
- فایل اصلی همیشه در مسیر خصوصی R2 باقی می‌ماند. RGB محصول به‌صورت عمدی تغییر رنگ، افزایش کنتراست یا شارپ‌سازی نمی‌شود؛ خروجی فقط ماسک جداسازی، تغییر اندازه‌ی متناسب و ترکیب روی پس‌زمینه را انجام می‌دهد. چون مدل segmentation ممکن است در لبه‌ها خطا کند، بررسی مدیر قبل از انتشار الزامی است.
- تنها مسیر نمایش عمومی برای assetهای APPROVED باز است. آثار دارای asset تاییدنشده از انتشار نهایی منع می‌شوند.

## محدودیت قبل از انتشار

کد و زیرساخت را می‌توان در PR بررسی کرد؛ اما تا زمانی که secrets و سرویس‌های Vercel/Railway/Cloudflare ساخته و تنظیم نشده باشند، پردازش ابری اجرا نمی‌شود. تست end-to-end در محیط واقعی نیز باید پس از وارد کردن credentials انجام شود.
