# Svlvh_51

مساعد شغل على Cloudflare Workers، مجاني بالكامل، عربي RTL وموبايل أولًا.

## الهيكل
```
worker.js          الراوتر + تسجيل الدخول بجوجل + عدّاد الاستهلاك (Cloudflare Worker)
wrangler.toml      إعدادات النشر (assets + Workers AI + أسماء الموديلات)
public/index.html  الواجهة كاملة (ملف واحد، من غير أي build)
```

## الدخول
مفيش كلمة سر مشتركة. كل واحد بيدخل بحساب جوجل بتاعه:
- الواجهة بتستخدم Google Identity Services وتاخد ID token.
- الـ Worker بيتحقق من التوقيع والجمهور (aud) والمُصدر (iss) والصلاحية، وبعدين بيصدر كوكي جلسة موقّع بـ HMAC.
- الاسم والصورة في صفحة «حسابي» جايين من حساب جوجل نفسه.
- أي زائر من غير جلسة بياخد 401 على كل مسارات /api/* وبيشوف شاشة تسجيل الدخول.

## الإعداد مرة واحدة
1) على Google Cloud: اعمل OAuth Client من نوع Web، وحط الـ origin بتاع الـ Worker
   (مثال: https://svlvh-51.<subdomain>.workers.dev) في Authorized JavaScript origins.
2) المفاتيح (كل أمر هيطلب منك تلصق القيمة):
```
wrangler secret put GROQ_API_KEY        # من console.groq.com (مجاني)
wrangler secret put GOOGLE_CLIENT_ID    # الـ Client ID بتاع OAuth
wrangler secret put SESSION_SECRET      # أي نص عشوائي طويل، بيتغير يخرج كل الناس
```
   اختياري: GEMINI_API_KEY و OPENROUTER_API_KEY — لو موجودين بيدخلوا في سلسلة الراوتر.
3) جرّب محليًا: wrangler dev — وانشر: wrangler deploy.

## الموديلات
أسماؤها في [vars] جوه wrangler.toml: GROQ_FAST و GROQ_DEEP و CF_MODEL.
لو مزوّد شال موديل، غيّر الاسم هناك وانشر تاني. مفيش أي موديل مدفوع.

## العدّاد والاستهلاك
- مفيش سقف من عندنا ومفيش أي حاجة مدفوعة.
- بنعدّ طلبات اليوم لكل مزوّد في كوكي الجلسة الموقّع.
- حدود المزوّد بتتقرا من رد المزوّد نفسه (هيدرز x-ratelimit-* بتاعة Groq)،
  وحدود Cloudflare المجانية معلنة: 10,000 Neuron في اليوم (تتجدد 00:00 UTC).
- صفحة «حسابي» بتعرض الاستهلاك مع لينك لصفحة حدود كل مزوّد.

## المصادر
الرفع بيتم في المتصفح: نص، PDF (بيتقرا بـ pdf.js)، وصور بالاسم.
الملفات بتتخزن في localStorage لكل حساب جوجل على حدة (المفتاح s51src:<email>)،
وبتتبعت مع السؤال نفسه؛ مفيش ملفات متخزنة على السيرفر.

## الخصوصية
- مفيش محادثات محفوظة على السيرفر (الشات في الذاكرة بس).
- المساعد مبيعرفش هوية المستخدم ومبيكتبش أي اسم أو بيانات شخصية في ردوده.
- المساحات (Spaces) والقوالب محايدة، مفيش أي بيانات عمل جاهزة.

## ملاحظات
- في Groq: فعّل Zero Data Retention من Settings > Data Controls قبل شغل حساس.
- الواجهة ملف واحد بدون build؛ أي تعديل في public/index.html بيتنشر مع wrangler deploy.
