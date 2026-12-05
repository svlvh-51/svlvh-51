// Svlvh_51 — Cloudflare Worker: الراوتر + بوابة الموديلات
// المفاتيح بتتحط كـ secrets (wrangler secret put) ومش بتتكتب هنا أبدًا.

const SYSTEM = `أنت Svlvh_51، مساعد شغل لمصمم جرافيك ومسوّق في مصر.
رُد بالعربي المصري المبسّط ما لم يُطلب غير كده. كن عملي ومختصر.
لو معلومة مش متأكد منها قول كده بدل ما تخمّن.`;

// safe = مسموح يستقبل بيانات الشغل الحساسة (حسب قاعدتك: Cloudflare وGroq بس)
const PROVIDERS = {
  groq:       { url: 'https://api.groq.com/openai/v1/chat/completions', key: 'GROQ_API_KEY', safe: true, name: 'Groq' },
  gemini:     { url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', key: 'GEMINI_API_KEY', safe: false, name: 'Gemini' },
  openrouter: { url: 'https://openrouter.ai/api/v1/chat/completions', key: 'OPENROUTER_API_KEY', safe: false, name: 'OpenRouter' },
  cf:         { safe: true, name: 'Cloudflare AI' },
};

// أسماء الموديلات في مكان واحد. غيّرها من هنا أو من متغيرات البيئة لما تتغير عند المزوّد.
const models = (env) => ({
  groqFast: env.GROQ_FAST || 'llama-3.3-70b-versatile',
  groqDeep: env.GROQ_DEEP || 'openai/gpt-oss-120b',
  gemini:   env.GEMINI_MODEL || 'gemini-2.5-flash',
  or:       env.OR_MODEL || 'openai/gpt-oss-20b:free',
  cf:       env.CF_MODEL || '@cf/meta/llama-3.1-8b-instruct',
});

// كاشف البيانات الحساسة: أرقام تليفون، إيميلات، وكلمات العملاء والعقود. عدّل الكلمات على شغلك.
const SENSITIVE = /\+?\d[\d\s-]{8,}\d|[\w.+-]+@[\w-]+\.[\w.]+|عميل|عملاء|فاتورة|عقد|client|invoice|contract/i;
const CODE = /كود|code|html|css|javascript|python|regex|sql/i;
const DEEP = /تحليل|منافس|بريف|خطة|استراتيجي|بايير|جمهور|brief|analy/i;

function route(allText, lastText, opts, env) {
  const m = models(env);
  const sensitive = opts.protect !== false && SENSITIVE.test(allText);
  let kind = 'quick', why = 'سؤال سريع', chain;
  if (CODE.test(lastText)) {
    kind = 'code'; why = 'مهمة كود';
    chain = [['groq', m.groqDeep], ['groq', m.groqFast], ['cf', m.cf], ['gemini', m.gemini], ['openrouter', m.or]];
  } else if (lastText.length > 1500 || DEEP.test(lastText)) {
    kind = 'deep'; why = 'تحليل ومحتاج تفكير أعمق';
    chain = [['gemini', m.gemini], ['groq', m.groqDeep], ['openrouter', m.or], ['cf', m.cf]];
  } else {
    chain = [['groq', m.groqFast], ['cf', m.cf], ['gemini', m.gemini], ['openrouter', m.or]];
  }
  if (sensitive) {
    chain = chain.filter(([p]) => PROVIDERS[p].safe);
    why += ' · بيانات حساسة: Groq وCloudflare بس';
  }
  return { chain, why, kind, sensitive };
}

async function call(env, [p, model], messages) {
  let text;
  if (p === 'cf') {
    if (!env.AI) throw new Error('cf: no AI binding');
    const r = await env.AI.run(model, { messages, max_tokens: 1024 });
    text = r.response ?? r.result?.response;
  } else {
    const P = PROVIDERS[p], key = env[P.key];
    if (!key) throw new Error(p + ': no key');
    const r = await fetch(P.url, {
      method: 'POST',
      signal: AbortSignal.timeout(28000),
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key, 'x-title': 'Svlvh_51' },
      body: JSON.stringify({ model, messages, temperature: 0.7, max_tokens: 2048 }),
    });
    if (!r.ok) throw new Error(p + ': ' + r.status);
    const j = await r.json();
    text = j.choices?.[0]?.message?.content;
  }
  text = (text || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  if (!text) throw new Error(p + ': empty');
  return text;
}

const json = (o, s = 200) =>
  new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

async function chat(req, env) {
  if (!env.APP_PASSCODE) return json({ error: 'APP_PASSCODE مش متضبط على الـ Worker' }, 500);
  if (req.headers.get('x-app-key') !== env.APP_PASSCODE) return json({ error: 'unauthorized' }, 401);
  let b;
  try { b = await req.json(); } catch { return json({ error: 'bad json' }, 400); }

  const msgs = (Array.isArray(b.messages) ? b.messages : [])
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .slice(-16)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 12000) }));
  const last = [...msgs].reverse().find((m) => m.role === 'user');
  if (!last) return json({ error: 'مفيش رسالة' }, 400);

  const { chain, why, kind, sensitive } = route(msgs.map((m) => m.content).join('\n'), last.content, b, env);
  const full = [{ role: 'system', content: SYSTEM }, ...msgs];
  const t0 = Date.now(), tried = [];

  for (const step of chain) {
    try {
      let text = await call(env, step, full), reviewed = null;
      // مراجعة اختيارية: الرد الأصلي بيتغير بس لو المراجع رجّع نسخة مصححة
      if (b.review && kind === 'deep') {
        try {
          const rv = await call(env, ['groq', models(env).groqFast], [
            { role: 'system', content: 'أنت مراجع. لو الرد سليم وبنفس لغة الطلب رد بكلمة OK بس. لو فيه خطأ واقعي أو تناقض أو نبرة غلط، رجّع النسخة المصححة كاملة بدون أي شرح.' },
            { role: 'user', content: `الطلب:\n${last.content}\n\nالرد:\n${text}` },
          ]);
          if (/^\s*OK\b/i.test(rv) || rv.length < 40) reviewed = 'ok';
          else { text = rv; reviewed = 'edited'; }
        } catch { reviewed = 'skipped'; }
      }
      return json({ text, provider: step[0], providerName: PROVIDERS[step[0]].name, model: step[1], why, kind, sensitive, reviewed, ms: Date.now() - t0, tried });
    } catch (e) {
      tried.push(String(e.message || e).slice(0, 80));
    }
  }
  return json({ error: 'كل الموديلات المتاحة مشغولة أو واصلة للحد المجاني دلوقتي. جرب بعد شوية.', tried }, 503);
}

export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    if (u.pathname === '/api/chat' && req.method === 'POST') return chat(req, env);
    if (u.pathname === '/api/health') {
      if (req.headers.get('x-app-key') !== env.APP_PASSCODE) return json({ error: 'unauthorized' }, 401);
      return json({ ok: true, providers: { groq: !!env.GROQ_API_KEY, gemini: !!env.GEMINI_API_KEY, openrouter: !!env.OPENROUTER_API_KEY, cf: !!env.AI } });
    }
    return env.ASSETS.fetch(req);
  },
};

