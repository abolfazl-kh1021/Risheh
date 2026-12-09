# راه‌اندازی موتور سه‌بعدی خصوصی ریشه با Google Colab

## معماری

- **ریشه / Vercel:** ثبت درخواست توسط ادمین، کنترل مجوز محصول Gold، صف PostgreSQL و APIهای احراز هویت‌شده.
- **Google Colab:** اجرای دستی یک Notebook خصوصی؛ دریافت یک کار از صف، دانلود تصویر از API خصوصی، اجرای محلی وزن‌های Stable Fast 3D روی GPU همین Runtime.
- **Hugging Face Hub:** فقط منبع دانلود وزن‌های gated مدل است؛ عکس محصول برای inference به Space عمومی ارسال نمی‌شود.
- **ImageKit:** ذخیره فایل GLB با پرچم Private File و مسیر اختصاصی هر محصول.
- **بازبینی:** مدل با وضعیت READY_FOR_REVIEW به پنل مدیریت برمی‌گردد؛ انتشار همچنان با تأیید مدیر انجام می‌شود.

Notebook در مسیر \`colab/Risheh_Private_Stable_Fast_3D.ipynb\` قرار دارد.

## راه‌اندازی اولیه

### 1) دسترسی مدل

1. با یک حساب رایگان Hugging Face وارد شوید.
2. صفحه مدل را باز کنید: https://huggingface.co/stabilityai/stable-fast-3d
3. درخواست دسترسی به مدل gated را ثبت و مجوز آن را بپذیرید.
4. یک توکن با سطح Read ایجاد کنید: https://huggingface.co/settings/tokens

نیازی به Hugging Face PRO برای دانلود وزن‌های مدل نیست؛ اما پذیرش دسترسی gated و توکن Read لازم است.

### 2) Secrets در Colab

در Notebook، بخش Secrets را باز کنید و موارد زیر را اضافه کنید. برای هرکدام گزینه notebook access را فعال کنید.

| نام Secret | مقدار |
|---|---|
| \`RISHEH_BASE_URL\` | آدرس کامل HTTPS نسخه Preview یا Production ریشه |
| \`RISHEH_AGENT_TOKEN\` | همان مقدار Secret در متغیر \`IMAGE_STUDIO_AGENT_TOKEN\` در Vercel |
| \`VERCEL_AUTOMATION_BYPASS\` | فقط برای Preview محافظت‌شده؛ secret ساخته‌شده در Vercel Deployment Protection |
| \`HF_TOKEN\` | توکن Read حساب Hugging Face با دسترسی مدل Stable Fast 3D |

**نکته مهم برای Preview محافظت‌شده:** همان مقدار `VERCEL_AUTOMATION_BYPASS` را علاوه بر Colab Secrets، در Vercel → Project → Settings → Environment Variables نیز با همین نام و Target فقط `Preview` ذخیره کنید. این متغیر به تابع سرور ریشه اجازه می‌دهد هنگام نیاز، فایل‌های ایستای `/assets/img/` یا `/uploads/` را از همان Deployment دریافت کند. پس از افزودن یا تغییر متغیر Vercel، Preview را Redeploy کنید. مقدار `RISHEH_AGENT_TOKEN` در Colab همچنان باید با `IMAGE_STUDIO_AGENT_TOKEN` در Vercel برابر باشد.

توکن‌ها را در سلول‌ها یا فایل Notebook ننویسید. فایل نمونه Notebook در GitHub کد اجرایی دارد و هیچ Secret در آن قرار ندارد؛ با این حال اگر مخزن عمومی باشد، کد آن قابل مشاهده است. برای داشتن نسخهٔ کاری خصوصی، پس از باز کردن در Colab از `File → Save a copy in Drive` کپی شخصی بسازید و دسترسی Drive را روی `Restricted` نگه دارید. اگر بعداً از Production استفاده می‌کنید، \`RISHEH_BASE_URL\` را به دامنه Production تغییر دهید و Secret مربوط به bypass را حذف کنید؛ توکن Production نباید به توکن Preview وابسته باشد.

### 3) تنظیم Vercel و ImageKit

در محیط هدف Vercel باید این متغیرها دارای مقدار واقعی باشند:

- \`IMAGE_STUDIO_AGENT_TOKEN\`
- \`IMAGEKIT_PUBLIC_KEY\`
- \`IMAGEKIT_PRIVATE_KEY\`
- \`IMAGEKIT_URL_ENDPOINT\`

نام متغیرها به‌تنهایی کافی نیست؛ مقادیر معتبر لازم‌اند. برای Preview، مقادیر باید در Target مربوط به Preview نیز تنظیم شده باشند. Automation Bypass فقط از دروازه Deployment Protection عبور می‌کند؛ API ریشه همچنان توکن مستقل عامل را اعتبارسنجی می‌کند.

### 4) اجرای Notebook

1. Notebook را در Google Colab باز کنید.
2. از \`Runtime → Change runtime type\` نوع GPU را انتخاب کنید.
3. سلول نصب را اجرا کنید. مخزن رسمی و وابستگی‌های همان مخزن نصب می‌شوند.
4. سلول Secrets و آماده‌سازی مدل را اجرا کنید. این مرحله دسترسی HF، GPU و Secrets را بررسی می‌کند.
5. سلول آزمون اتصال را اجرا کنید. باید وضعیت صف‌های ریشه را ببینید.
6. در پنل مدیریت ریشه، محصول منتشرشده متعلق به فروشنده Gold و تصویر مناسب را انتخاب و درخواست تولید را ثبت کنید.
7. سلول آخر Notebook را اجرا کنید. هر بار اجرای آن فقط **یک درخواست** را دریافت و پردازش می‌کند.
8. پس از پیام موفقیت، به استودیو سه‌بعدی پنل مدیریت برگردید، GLB را بررسی کنید و در صورت رضایت تأیید و منتشر کنید.

برای پردازش درخواست بعدی، سلول آخر را دوباره دستی اجرا کنید. Notebook هنگام inference heartbeat می‌فرستد تا lease کار در صف منقضی نشود.

## منابع و اجرای مدل

کد inference از مخزن رسمی Stability AI استفاده می‌کند و اجرای محلی با فرمان مستندشده \`python run.py\` انجام می‌شود. پیش‌فرض رسمی مدل حدود ۶ گیگابایت VRAM برای یک تصویر مصرف می‌کند. Notebook در GPUهای فاقد BF16، فقط نوع autocast را به FP16 تغییر می‌دهد تا روی GPUهایی مانند T4 سازگارتر باشد؛ بقیه منطق inference از مخزن رسمی می‌آید.

- Source: https://github.com/Stability-AI/stable-fast-3d
- Model: https://huggingface.co/stabilityai/stable-fast-3d
- Colab limits: https://research.google.com/colaboratory/faq.html

## محدودیت‌ها

- Colab رایگان GPU، زمان اجرا یا ظرفیت ثابت تضمین نمی‌کند. ممکن است GPU در دسترس نباشد، Runtime قطع شود یا وابستگی‌های بالادستی مدل تغییر کنند.
- این پیاده‌سازی یک پردازش تعاملی با اجرای دستی سلول است، نه سرویس دائمی یا Worker پس‌زمینه. از آن به‌عنوان endpoint عمومی یا پردازشگر ۲۴/۷ استفاده نکنید.
- یک عکس فقط بازسازی تخمینی هندسه و بافت را می‌دهد. پشت و بخش‌های پنهان محصول استنباط می‌شوند.
- اگر خروجی از سقف ۲۵ مگابایت بیشتر باشد، سایت آن را نمی‌پذیرد. Texture resolution در Notebook روی ۱۰۲۴ است و می‌توان آن را برای کاهش حجم به ۵۱۲ تغییر داد.
- اگر درخواست در مرحله‌ای قطع شود، ممکن است در وضعیت PROCESSING بماند تا lease سی‌دقیقه‌ای منقضی شود؛ سپس از پنل مدیر Retry کنید.

## امنیت

- هر Runtime شناسه عامل موقت و یکتا می‌گیرد؛ APIها با \`IMAGE_STUDIO_AGENT_TOKEN\` و شناسه عامل احراز هویت می‌شوند.
- عکس فقط از endpoint خصوصی احراز هویت‌شده دریافت می‌شود.
- آپلود GLB از مجوز ImageKit کوتاه‌عمر استفاده می‌کند و فایل با \`isPrivateFile=true\` ذخیره می‌شود.
- ریشه فایل را با API تکمیل، از نظر مسیر، پسوند، اندازه، نوع و خصوصی بودن دوباره بررسی می‌کند.
- هیچ HF Token یا ImageKit Private Key در Notebook ذخیره نمی‌شود؛ فقط در Colab Secrets و Vercel Secrets نگهداری می‌شوند.

## مجوز مدل

Stable Fast 3D تحت Stability AI Community License عرضه می‌شود. پیش از استفاده تجاری در ریشه، متن جاری مجوز را بخوانید، شرایط ثبت استفاده تجاری و حد درآمد آن را رعایت کنید و الزامات attribution / notice را انجام دهید. سقف درآمدی مجوز جایگزین بررسی حقوقی شرایط دیگر نیست.  
License: https://github.com/Stability-AI/stable-fast-3d/blob/main/LICENSE.md

در رابط استودیوی سه‌بعدی، عبارت «Powered by Stability AI» درج شده است. در صورت توزیع بخشی از مواد Stability AI یا مشتقات آن، فایل Notice و سایر تعهدات مجوز نیز باید رعایت شوند.
