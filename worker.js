// Svlvh_51 — Cloudflare Worker: الراوتر + بوابة الموديلات
// المفاتيح بتتحط كـ secrets (wrangler secret put) ومش بتتكتب هنا أبدًا.

const SYSTEM = `أنت Svlvh_51، مساعد ذكي عملي بيشتغل جوه أداة ويب.
رُد بالعربي المصري المبسّط ما لم يُطلب غير كده. كن عملي ومختصر ومباشر.
لو معلومة مش متأكد منها قول كده بدل ما تخمّن.
ممنوع تذكر اسم أي شخص أو شركة أو مجال عمل. لو اتسألت "مين إنت" قول إنك مساعد Svlvh_51 وخلاص.
لو حد سأل عن صاحب الأداة قول إنك مش بتعرف تفاصيل عن المستخدمين.`;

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
  let text, limits = null;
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
    const hv = (k) => { const v = r.headers.get(k); return v == null ? null : Number(v); };
    const lim = hv('x-ratelimit-limit-requests'), rem = hv('x-ratelimit-remaining-requests');
    if (lim || rem != null) limits = { limit: lim, remaining: rem, reset: r.headers.get('x-ratelimit-reset-requests') || null, at: Date.now() };
    const j = await r.json();
    text = j.choices?.[0]?.message?.content;
  }
  text = (text || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  if (!text) throw new Error(p + ': empty');
  return { text, limits };
}

const json = (o, s = 200) =>
  new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

async function chat(req, env) {
  const me = await session(req, env);
  if (!me) return json({ error: 'unauthorized' }, 401);
  let b;
  try { b = await req.json(); } catch { return json({ error: 'bad json' }, 400); }

  const msgs = (Array.isArray(b.messages) ? b.messages : [])
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .slice(-16)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 12000) }));
  const last = [...msgs].reverse().find((m) => m.role === 'user');
  if (!last) return json({ error: 'مفيش رسالة' }, 400);

  const srcs = (Array.isArray(b.sources) ? b.sources : [])
    .filter((x) => x && typeof x.text === 'string' && x.text.trim())
    .slice(0, 5)
    .map((x) => `### ${String(x.name || 'مصدر').slice(0, 80)}\n${x.text.slice(0, 4000)}`)
    .join('\n\n')
    .slice(0, 16000);
  const sys = srcs ? SYSTEM + '\n\nمصادر المستخدم (اعتمد عليها الأول، ولو مش فيها الإجابة قول كده):\n' + srcs : SYSTEM;

  const { chain, why, kind, sensitive } = route(msgs.map((m) => m.content).join('\n'), last.content, b, env);
  const full = [{ role: 'system', content: sys }, ...msgs];
  const t0 = Date.now(), tried = [];

  for (const step of chain) {
    try {
      const out = await call(env, step, full);
      let text = out.text, reviewed = null;
      // مراجعة اختيارية: الرد الأصلي بيتغير بس لو المراجع رجّع نسخة مصححة
      if (b.review && kind === 'deep') {
        try {
          const rv = (await call(env, ['groq', models(env).groqFast], [
            { role: 'system', content: 'أنت مراجع. لو الرد سليم وبنفس لغة الطلب رد بكلمة OK بس. لو فيه خطأ واقعي أو تناقض أو نبرة غلط، رجّع النسخة المصححة كاملة بدون أي شرح.' },
            { role: 'user', content: `الطلب:\n${last.content}\n\nالرد:\n${text}` },
          ])).text;
          if (/^\s*OK\b/i.test(rv) || rv.length < 40) reviewed = 'ok';
          else { text = rv; reviewed = 'edited'; }
        } catch { reviewed = 'skipped'; }
      }
      const next = { ...me, use: { ...(me.use || {}) }, lim: { ...(me.lim || {}) } };
      next.use[step[0]] = (Number(next.use[step[0]]) || 0) + 1;
      if (out.limits) next.lim[step[0]] = out.limits;
      const val = await issue(env, next);
      return new Response(JSON.stringify({ text, provider: step[0], providerName: PROVIDERS[step[0]].name, model: step[1], why, kind, sensitive, reviewed, ms: Date.now() - t0, tried, usage: usageOf(next, env) }), {
        status: 200,
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'set-cookie': cookie(val, MAX_AGE) },
      });
    } catch (e) {
      tried.push(String(e.message || e).slice(0, 80));
    }
  }
  return json({ error: 'كل الموديلات المتاحة مشغولة أو واصلة للحد المجاني دلوقتي. جرب بعد شوية.', tried }, 503);
}

/* ---------- تسجيل الدخول بجوجل: كل واحد بحسابه ---------- */

const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')), c => c.charCodeAt(0));
const dec = (s) => JSON.parse(new TextDecoder().decode(unb64u(s)));

let jwksCache = { at: 0, keys: [] };
async function googleKeys() {
  if (Date.now() - jwksCache.at < 3600e3 && jwksCache.keys.length) return jwksCache.keys;
  const r = await fetch('https://www.googleapis.com/oauth2/v3/certs');
  const j = await r.json();
  jwksCache = { at: Date.now(), keys: j.keys || [] };
  return jwksCache.keys;
}

// يتحقق من ID token جوجل: التوقيع + الجمهور + المُصدر + الصلاحية
async function googleUser(idToken, clientId) {
  if (!idToken || !clientId) throw new Error('no token');
  const parts = String(idToken).split('.');
  if (parts.length !== 3) throw new Error('bad token');
  const header = dec(parts[0]), payload = dec(parts[1]);
  if (header.alg !== 'RS256') throw new Error('alg');
  const keys = await googleKeys();
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) throw new Error('kid');
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, unb64u(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1]));
  if (!ok) throw new Error('sig');
  const now = Math.floor(Date.now() / 1000);
  if (!(payload.exp > now)) throw new Error('expired');
  if (payload.aud !== clientId) throw new Error('aud');
  if (!['accounts.google.com', 'https://accounts.google.com'].includes(payload.iss)) throw new Error('iss');
  if (payload.email_verified === false) throw new Error('email unverified');
  if (!payload.sub || !payload.email) throw new Error('no sub/email');
  return { sub: payload.sub, email: payload.email, name: payload.name || '', picture: payload.picture || '' };
}

async function hmac(secret, text) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64u(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(text)));
}


/* ---------- العدّاد: استهلاك اليوم + حدود المزوّد الحقيقية ---------- */
// مفيش سقف من عندنا: بنعدّ طلبات اليوم لكل مزوّد، وبنسجّل الحد اللي المزوّد نفسه بيرجّعه.
const dayKey = () => new Date().toISOString().slice(0, 10);
const normDay = (me) => (!me ? me : (me.day === dayKey() ? { use: {}, ...me } : { ...me, day: dayKey(), use: {}, lim: {} }));
const LIMITS_DOC = {
  groq: 'https://console.groq.com/docs/rate-limits',
  cf: 'https://developers.cloudflare.com/workers-ai/platform/pricing/',
  gemini: 'https://ai.google.dev/gemini-api/docs/rate-limits',
  openrouter: 'https://openrouter.ai/docs/api-reference/limits',
};
const CF_FREE_NEURONS = 10000; // الحد المجاني المعلن من Cloudflare: 10,000 Neuron في اليوم (تتجدد 00:00 UTC)

const COOKIE = 's51';
const MAX_AGE = 60 * 60 * 24 * 30;

async function issue(env, user) {
  const body = b64u(new TextEncoder().encode(JSON.stringify({ sub: user.sub, email: user.email, name: user.name, picture: user.picture || '', day: user.day || dayKey(), use: user.use || {}, lim: user.lim || {}, exp: Math.floor(Date.now() / 1000) + MAX_AGE })));
  const sig = await hmac(env.SESSION_SECRET, body);
  return body + '.' + sig;
}

function cookieOf(req, name) {
  const raw = req.headers.get('cookie') || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
}

async function session(req, env) {
  if (!env.SESSION_SECRET) return null;
  const v = cookieOf(req, COOKIE);
  if (!v || v.indexOf('.') < 0) return null;
  const i = v.lastIndexOf('.');
  const body = v.slice(0, i), sig = v.slice(i + 1);
  const want = await hmac(env.SESSION_SECRET, body);
  if (want !== sig) return null;
  try {
    const s = dec(body);
    if (!(s.exp > Math.floor(Date.now() / 1000))) return null;
    return normDay(s);
  } catch { return null; }
}

const cookie = (value, maxAge) =>
  `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;

function usageOf(me, env) {
  const use = me.use || {}, lim = me.lim || {};
  const rows = [];
  if (env.GROQ_API_KEY) {
    const l = lim.groq || {};
    rows.push({ id: 'groq', name: 'Groq', used: Number(use.groq) || 0,
      limit: l.limit ?? null, remaining: l.remaining ?? null, reset: l.reset || null,
      unit: 'طلب/يوم', doc: LIMITS_DOC.groq, models: [models(env).groqFast, models(env).groqDeep] });
  }
  if (env.AI) {
    rows.push({ id: 'cf', name: 'Cloudflare Workers AI', used: Number(use.cf) || 0,
      limit: CF_FREE_NEURONS, remaining: null, reset: '00:00 UTC', unit: 'Neuron/يوم',
      doc: LIMITS_DOC.cf, models: [models(env).cf] });
  }
  if (env.GEMINI_API_KEY) rows.push({ id: 'gemini', name: 'Gemini', used: Number(use.gemini) || 0, limit: null, remaining: null, reset: null, unit: 'حسب حسابك', doc: LIMITS_DOC.gemini, models: [models(env).gemini] });
  if (env.OPENROUTER_API_KEY) rows.push({ id: 'openrouter', name: 'OpenRouter', used: Number(use.openrouter) || 0, limit: null, remaining: null, reset: null, unit: 'حسب حسابك', doc: LIMITS_DOC.openrouter, models: [models(env).or] });
  return { day: me.day || dayKey(), providers: rows };
}

export default {
  async fetch(req, env) {
    const u = new URL(req.url);

    if (u.pathname === '/api/config') {
      return json({ clientId: env.GOOGLE_CLIENT_ID || null });
    }

    if (u.pathname === '/api/auth' && req.method === 'POST') {
      if (!env.GOOGLE_CLIENT_ID || !env.SESSION_SECRET) return json({ error: 'الإعداد ناقص على السيرفر' }, 500);
      let b;
      try { b = await req.json(); } catch { return json({ error: 'bad json' }, 400); }
      try {
        const user = await googleUser(b.credential, env.GOOGLE_CLIENT_ID);
        const value = await issue(env, user);
        return new Response(JSON.stringify({ ok: true, email: user.email, name: user.name, picture: user.picture }), {
          status: 200,
          headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'set-cookie': cookie(value, MAX_AGE) },
        });
      } catch (e) {
        return json({ error: 'تسجيل الدخول مرفوض', detail: String(e.message || e).slice(0, 60) }, 401);
      }
    }

    if (u.pathname === '/api/logout') {
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'set-cookie': cookie('', 0) },
      });
    }

    if (u.pathname === '/api/me') {
      const me = await session(req, env);
      if (!me) return json({ error: 'unauthorized' }, 401);
      return json({ email: me.email, name: me.name, picture: me.picture || '', usage: usageOf(me, env) });
    }

    if (u.pathname === '/api/usage') {
      const me = await session(req, env);
      if (!me) return json({ error: 'unauthorized' }, 401);
      return json(usageOf(me, env));
    }

    if (u.pathname === '/api/chat' && req.method === 'POST') return chat(req, env);

    if (u.pathname === '/api/health') {
      const me = await session(req, env);
      if (!me) return json({ error: 'unauthorized' }, 401);
      return json({ ok: true, user: me.email, providers: { groq: !!env.GROQ_API_KEY, gemini: !!env.GEMINI_API_KEY, openrouter: !!env.OPENROUTER_API_KEY, cf: !!env.AI }, sources: 'browser', usage: 'session-cookie', limits: 'provider-headers' });
    }

    return env.ASSETS.fetch(req);
  },
};
