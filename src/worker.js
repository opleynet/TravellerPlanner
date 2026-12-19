// Worker Cloudflare du Travel Planner.
// - Sert le site statique (dossier public/, via le binding ASSETS).
// - /api/checkout        : crée la page de paiement Stripe de l'acompte.
// - /api/stripe-webhook  : reçoit la confirmation de Stripe et marque l'acompte « payé » dans Firestore.
//
// Variables (wrangler.jsonc › vars) : FIREBASE_PROJECT_ID
// Secrets (npx wrangler secret put …) : STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, FIREBASE_SERVICE_ACCOUNT
// Sans ces secrets, les routes /api répondent 503 et le site garde l'acompte « en attente ».

const PROPOSALS = 'travel_proposals';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname === '/api/checkout' && request.method === 'POST') return await checkout(request, env, url);
      if (url.pathname === '/api/stripe-webhook' && request.method === 'POST') return await stripeWebhook(request, env);
      if (url.pathname.startsWith('/api/')) return json({ error: 'Introuvable' }, 404);
    } catch (err) {
      console.error(err);
      return json({ error: 'Erreur serveur' }, 500);
    }
    return env.ASSETS.fetch(request);
  },
};

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

// ───────────── Paiement de l'acompte ─────────────
async function checkout(request, env, url) {
  if (!env.STRIPE_SECRET_KEY) return json({ error: "Le paiement en ligne n'est pas encore activé." }, 503);
  const idToken = (request.headers.get('authorization') || '').replace(/^Bearer /, '');
  const { proposal_id } = await request.json().catch(() => ({}));
  if (!idToken || !proposal_id || !/^[A-Za-z0-9]+$/.test(proposal_id)) return json({ error: 'Requête invalide' }, 400);

  // Lecture avec le jeton du client : Firestore applique les règles,
  // donc seule une personne propriétaire de la proposition peut la lire.
  const res = await fetch(firestoreDoc(env, proposal_id), { headers: { authorization: 'Bearer ' + idToken } });
  if (!res.ok) return json({ error: 'Proposition introuvable' }, res.status === 404 ? 404 : 403);
  const p = fromFirestore((await res.json()).fields || {});
  if (p.client_response !== 'acceptee' || p.deposit_status !== 'en_attente') return json({ error: "Aucun acompte n'est à régler pour cette proposition." }, 409);
  const amountCents = Math.round(Number(p.deposit_amount || 0) * 100);
  if (amountCents < 50) return json({ error: "Montant d'acompte invalide" }, 409);

  const origin = url.origin;
  const form = new URLSearchParams({
    mode: 'payment',
    'line_items[0][quantity]': '1',
    'line_items[0][price_data][currency]': 'eur',
    'line_items[0][price_data][unit_amount]': String(amountCents),
    'line_items[0][price_data][product_data][name]': `Acompte – ${p.title || 'Planning de voyage'}`.slice(0, 250),
    'metadata[proposal_id]': proposal_id,
    'metadata[request_id]': String(p.request_id || ''),
    'payment_intent_data[metadata][proposal_id]': proposal_id,
    success_url: `${origin}/?paiement=ok#/espace/${p.request_id}`,
    cancel_url: `${origin}/?paiement=annule#/espace/${p.request_id}`,
    locale: 'fr',
  });
  const stripe = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + env.STRIPE_SECRET_KEY, 'content-type': 'application/x-www-form-urlencoded' },
    body: form,
  });
  const session = await stripe.json();
  if (!stripe.ok) { console.error(session); return json({ error: 'Le paiement est indisponible pour le moment.' }, 502); }
  return json({ url: session.url });
}

// ───────────── Confirmation Stripe ─────────────
async function stripeWebhook(request, env) {
  if (!env.STRIPE_WEBHOOK_SECRET || !env.FIREBASE_SERVICE_ACCOUNT) return json({ error: 'Non configuré' }, 503);
  const payload = await request.text();
  if (!(await validStripeSignature(payload, request.headers.get('stripe-signature') || '', env.STRIPE_WEBHOOK_SECRET))) {
    return json({ error: 'Signature invalide' }, 400);
  }
  const event = JSON.parse(payload);
  if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
    const s = event.data.object;
    const proposalId = s.metadata?.proposal_id;
    if (proposalId && s.payment_status === 'paid') {
      const token = await googleAccessToken(env);
      const fields = {
        deposit_status: 'paye',
        deposit_paid_at: new Date().toISOString(),
        deposit_method: 'stripe',
        deposit_paid_amount: s.amount_total / 100,
        stripe_session_id: s.id,
      };
      const mask = Object.keys(fields).map(k => 'updateMask.fieldPaths=' + k).join('&');
      const res = await fetch(`${firestoreDoc(env, proposalId)}?${mask}&currentDocument.exists=true`, {
        method: 'PATCH',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify({ fields: toFirestore(fields) }),
      });
      if (!res.ok) { console.error(await res.text()); return json({ error: 'Écriture Firestore impossible' }, 500); }
    }
  }
  return json({ received: true });
}

async function validStripeSignature(payload, header, secret) {
  const parts = Object.fromEntries(header.split(',').map(kv => kv.split('=')).map(([k, ...v]) => [k, v.join('=')]));
  const t = parts.t;
  const signatures = header.split(',').filter(kv => kv.startsWith('v1=')).map(kv => kv.slice(3));
  if (!t || !signatures.length) return false;
  if (Math.abs(Date.now() / 1000 - Number(t)) > 300) return false; // 5 minutes de tolérance
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${payload}`));
  const expected = [...new Uint8Array(mac)].map(b => b.toString(16).padStart(2, '0')).join('');
  return signatures.some(sig => timingSafeEqual(sig, expected));
}
function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ───────────── Firestore (API REST) ─────────────
const firestoreDoc = (env, id) =>
  `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/${PROPOSALS}/${id}`;

function fromFirestore(fields) {
  const val = v => {
    if ('stringValue' in v) return v.stringValue;
    if ('integerValue' in v) return Number(v.integerValue);
    if ('doubleValue' in v) return v.doubleValue;
    if ('booleanValue' in v) return v.booleanValue;
    if ('nullValue' in v) return null;
    if ('arrayValue' in v) return (v.arrayValue.values || []).map(val);
    if ('mapValue' in v) return fromFirestore(v.mapValue.fields || {});
    return undefined;
  };
  return Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, val(v)]));
}
function toFirestore(obj) {
  const val = v => {
    if (v === null || v === undefined) return { nullValue: null };
    if (typeof v === 'string') return { stringValue: v };
    if (typeof v === 'boolean') return { booleanValue: v };
    if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    return { stringValue: String(v) };
  };
  return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, val(v)]));
}

// Jeton d'accès Google à partir du compte de service Firebase (JWT signé RS256).
async function googleAccessToken(env) {
  const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
  const now = Math.floor(Date.now() / 1000);
  const b64url = data => btoa(typeof data === 'string' ? data : String.fromCharCode(...new Uint8Array(data)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({
    iss: sa.client_email, scope: 'https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600,
  }));
  const pem = sa.private_key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(pem), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${header}.${claims}`));
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${header}.${claims}.${b64url(sig)}` }),
  });
  const out = await res.json();
  if (!res.ok) throw new Error('Jeton Google refusé : ' + JSON.stringify(out));
  return out.access_token;
}
