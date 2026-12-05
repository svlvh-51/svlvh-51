# Svlvh_51 — تشغيل النسخة الحقيقية

الهيكل:
  worker.js          الراوتر وبوابة الموديلات (Cloudflare Worker)
  wrangler.toml      إعدادات النشر
  public/index.html  الواجهة

الخطوات (مرة واحدة):
1) نصّب Node.js، وبعدين من داخل المجلد ده:
     npm install -g wrangler
     wrangler login
2) المفاتيح (كل أمر هيطلب منك تلصق القيمة):
     wrangler secret put APP_PASSCODE        # كلمة سر من اختيارك، هتتسأل عليها في الواجهة أول مرة
     wrangler secret put GROQ_API_KEY        # من console.groq.com
     wrangler secret put GEMINI_API_KEY      # من aistudio.google.com
     wrangler secret put OPENROUTER_API_KEY  # اختياري، من openrouter.ai
3) جرّب محليًا:   wrangler dev
4) انشر:          wrangler deploy
   هيدّيك رابط زي https://svlvh-51.<اسمك>.workers.dev — افتحه من الموبايل وأضفه للشاشة الرئيسية.

مهم:
- في Groq: Settings > Data Controls > فعّل Zero Data Retention قبل ما تبعت شغل عملاء.
- أسماء الموديلات في أول worker.js (دالة models). لو موديل اتشال عند المزوّد غيّر الاسم هناك.
- لو Workers AI رجّع 403 أو 5035 يبقى الموديل ده محتاج Workers Paid: غيّر CF_MODEL لموديل أصغر.
