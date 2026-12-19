import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js';
import {
  getAuth, onAuthStateChanged, GoogleAuthProvider, signInWithPopup, signInWithEmailAndPassword,
  createUserWithEmailAndPassword, updateProfile, sendPasswordResetEmail, sendEmailVerification, signOut,
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js';
import {
  getFirestore, doc, getDoc, setDoc, addDoc, updateDoc, collection, query, where, orderBy, getDocs, writeBatch,
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';

// ───────────── Configuration ─────────────
const CONFIG = {
  brand: 'Travel Planner',
  // Configuration web de votre projet Firebase (Console Firebase › Paramètres du projet › Vos applications)
  firebase: {
    apiKey: 'AIzaSyDKiBGRYSNIwZWEziXobw-MhZJexveVBMA',
    authDomain: 'travelplanner-a2c20.firebaseapp.com',
    projectId: 'travelplanner-a2c20',
    storageBucket: 'travelplanner-a2c20.firebasestorage.app',
    messagingSenderId: '860595301251',
    appId: '1:860595301251:web:8bb386396287c840fc64b6',
  },
  // Emails administrateurs (à garder identiques à ceux de firestore.rules)
  adminEmails: ['opleynet@gmail.com'],
  // Tarifs affichés sur la page d'accueil (modifiables)
  pricing: { base: 190, perDay: 20, baseDays: 7 },
  // Acompte demandé quand le client accepte une proposition.
  // on: 'fee' = sur le tarif du planning, 'trip' = sur le coût estimé du voyage.
  deposit: { rate: 0.15, on: 'fee' },
  // Paiement en ligne de l'acompte via Stripe (voir README). Tant que c'est false,
  // l'acompte reste « en attente » et vous le marquez reçu à la main dans l'admin.
  onlinePayment: false,
};

const fbApp = initializeApp(CONFIG.firebase);
const auth = getAuth(fbApp);
auth.languageCode = 'fr';
const fs = getFirestore(fbApp);
const T = { profiles: 'travel_profiles', requests: 'travel_quote_requests', proposals: 'travel_proposals' };
const now = () => new Date().toISOString();
const rows = snap => snap.docs.map(d => ({ id: d.id, ...d.data() }));
const byDateDesc = (a, b) => String(b.created_at).localeCompare(String(a.created_at));
const app = document.getElementById('app');
const nav = document.getElementById('nav');
document.getElementById('year').textContent = new Date().getFullYear();
document.getElementById('brand-name').textContent = CONFIG.brand;
document.querySelectorAll('.brand-footer').forEach(e => (e.textContent = CONFIG.brand));

let session = null;
let profile = null;

const STYLES = [
  ['villes', '🏙️ Villes'], ['campagne', '🌾 Campagne'], ['trail', '🥾 Trail / randonnée'],
  ['plage', '🏖️ Plage'], ['montagne', '⛰️ Montagne'], ['culture', '🏛️ Culture & musées'],
  ['gastronomie', '🍷 Gastronomie'], ['nature', '🦒 Nature & faune'], ['road_trip', '🚗 Road trip'],
  ['detente', '🧘 Détente'],
];
const HOTELS = [
  ['camping', 'Camping / refuge'], ['auberge', 'Auberge de jeunesse'], ['chambre_hote', "Chambre d'hôtes"],
  ['hotel_2_3', 'Hôtel 2-3★'], ['hotel_4', 'Hôtel 4★'], ['hotel_5', 'Hôtel 5★ / luxe'],
  ['location', 'Location (appartement, maison)'], ['insolite', 'Insolite (lodge, cabane…)'],
];
const PACES = [['tranquille', 'Tranquille'], ['equilibre', 'Équilibré'], ['intense', 'Intense']];
const DEPOSIT = { en_attente: 'Acompte en attente', paye: 'Acompte payé' };
const depositFor = (fee, tripCost) => {
  const base = CONFIG.deposit.on === 'trip' ? tripCost : fee;
  return base ? Math.round(Number(base) * CONFIG.deposit.rate * 100) / 100 : 0;
};
const eur2 = n => (n == null || n === '' ? '—' : new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(n));
const depositBadge = p => (p.deposit_status ? `<span class="status s-dep-${esc(p.deposit_status)}">${esc(DEPOSIT[p.deposit_status] || p.deposit_status)}</span>` : '');

// Ouvre le paiement Stripe de l'acompte (si le paiement en ligne est activé).
async function payDeposit(proposalId) {
  if (!CONFIG.onlinePayment) return false;
  const token = await auth.currentUser.getIdToken();
  const res = await fetch('/api/checkout', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
    body: JSON.stringify({ proposal_id: proposalId }),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok || !out.url) throw new Error(out.error || 'Le paiement est indisponible pour le moment.');
  location.href = out.url;
  return true;
}

const STATUS = {
  nouvelle: 'Nouvelle', en_cours: 'En cours', proposee: 'Proposition envoyée',
  acceptee: 'Acceptée', refusee: 'Refusée', archivee: 'Archivée',
};
const label = (list, key) => (list.find(([k]) => k === key) || [, key || '—'])[1];

// ───────────── Utilitaires ─────────────
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const eur = n => (n == null || n === '' ? '—' : new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(n));
const fdate = d => (d ? new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const statusBadge = s => `<span class="status s-${esc(s)}">${esc(STATUS[s] || s)}</span>`;
const loading = () => (app.innerHTML = '<div class="loading"><span class="spinner"></span></div>');

function toast(msg, isError = false) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = 'show' + (isError ? ' error' : '');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (t.className = ''), 3800);
}
function fail(err) {
  console.error(err);
  toast(err?.message || 'Une erreur est survenue', true);
}
const go = hash => { if (location.hash === hash) route(); else location.hash = hash; };

// ───────────── Authentification ─────────────
// session garde la forme { user: { id, email } } utilisée partout dans le site.
async function loadProfile() {
  profile = null;
  if (!session) return;
  const u = auth.currentUser;
  const ref = doc(fs, T.profiles, u.uid);
  const snap = await getDoc(ref);
  let data = snap.exists() ? snap.data() : null;
  if (!data) {
    data = { email: u.email, full_name: u.displayName || null, phone: null, created_at: now() };
    await setDoc(ref, data);
  }
  const isAdmin = !!u.emailVerified && CONFIG.adminEmails.map(e => e.toLowerCase()).includes((u.email || '').toLowerCase());
  profile = { id: u.uid, ...data, is_admin: isAdmin };
}

let firstAuth = true;
let signingUp = false; // l'inscription crée le profil elle-même, puis redirige
onAuthStateChanged(auth, async u => {
  const wasSignedIn = !!session;
  session = u ? { user: { id: u.uid, email: u.email } } : null;
  if (signingUp) return;
  try { await loadProfile(); } catch (e) { fail(e); }
  renderNav();
  if (firstAuth) { firstAuth = false; return route(); }
  if (u && !wasSignedIn) return goAfterLogin();
  if (!u && wasSignedIn) return go('#/');
  route();
});

function renderNav() {
  const h = location.hash || '#/';
  const a = (href, text) => `<a href="${href}" class="${h.startsWith(href) && href !== '#/' ? 'active' : ''}">${text}</a>`;
  let html = a('#/', 'Accueil');
  if (session) {
    html += a('#/demande', 'Demander un devis') + a('#/espace', 'Mon espace');
    if (profile?.is_admin) html += a('#/admin', 'Admin');
    html += `<button class="link" id="logout">Déconnexion</button>`;
  } else {
    html += a('#/connexion', 'Connexion') + `<a href="#/demande" class="btn small">Demander un devis</a>`;
  }
  nav.innerHTML = html;
  document.getElementById('logout')?.addEventListener('click', async () => { await signOut(auth); toast('À bientôt !'); });
}

// ───────────── Routeur ─────────────
async function route() {
  renderNav();
  window.scrollTo(0, 0);
  const [, path = '', id] = (location.hash || '#/').match(/^#\/([^/]*)\/?(.*)$/) || [];
  try {
    await (async () => { switch (path) {
      case '': return viewHome();
      case 'connexion': return viewAuth();
      case 'demande': return requireAuth() && viewRequestForm(decodeURIComponent(id || ''));
      case 'espace': return requireAuth() && (id ? viewMyRequest(id) : viewMySpace());
      case 'admin': return requireAdmin() && (id ? viewAdminRequest(id) : viewAdmin());
      default: return viewHome();
    } })();
  } catch (e) {
    fail(e);
    const denied = e?.code === 'permission-denied';
    app.innerHTML = `<div class="card empty"><h2>${denied ? 'Accès refusé par la base de données' : 'Une erreur est survenue'}</h2><p>${denied ? "Les règles Firestore ne sont pas encore publiées ou n'autorisent pas cette action." : esc(e?.message || '')}</p><a class="btn" href="#/">Retour à l'accueil</a></div>`;
  }
}
function requireAuth() {
  if (session) return true;
  sessionStorage.setItem('after_login', location.hash);
  viewAuth('Connectez-vous ou créez un compte pour demander votre devis.');
  return false;
}
function requireAdmin() {
  if (!requireAuth()) return false;
  if (profile?.is_admin) return true;
  app.innerHTML = `<div class="empty"><h2>Accès réservé</h2><p>Cette page est réservée à l'administrateur.</p><a class="btn" href="#/">Retour à l'accueil</a></div>`;
  return false;
}
window.addEventListener('hashchange', route);

// ───────────── Accueil ─────────────
// Photos Unsplash (licence Unsplash : usage libre, crédit apprécié).
const IMG = (id, w = 1600) => `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=${w}&q=70`;
const PHOTOS = {
  hero: '1507525428034-b723cf961d3e',     // plage au coucher du soleil
  japon: '1526481280693-3bfa7568e0f3',    // pagode Chureito et mont Fuji
  usa: '1494783367193-149034c05e8f',      // route vers les montagnes, Ouest américain
  mer: '1535262412227-85541e910204',      // lagon et îles
  fuji: '1578637387939-43c525550085',
  nyc: '1496588152823-86ff7695e68f',
  palm: '1603477849227-705c424d1d80',
};
const DESTINATIONS = [
  { key: 'japon', country: 'Japon', kicker: 'Asie', title: 'Japon', text: 'Temples de Kyoto, néons de Tokyo, onsen et sentiers du Kumano Kodo.', tags: ['Villes', 'Culture', 'Trail'] },
  { key: 'usa', country: 'États-Unis', kicker: 'Amérique du Nord', title: 'États-Unis', text: 'Road trip dans l’Ouest, parcs nationaux, New York et la côte californienne.', tags: ['Road trip', 'Nature', 'Villes'] },
  { key: 'mer', country: '', kicker: 'Îles & océans', title: 'Mer & îles', text: 'Lagons, plages sauvages et snorkeling : Polynésie, Grèce, Maldives, Açores…', tags: ['Plage', 'Détente', 'Nature'] },
];

function viewHome() {
  const { base, perDay, baseDays } = CONFIG.pricing;
  app.innerHTML = `
  <section class="hero-photo bleed" style="background-image:linear-gradient(180deg,rgba(8,30,40,.15) 0%,rgba(8,30,40,.55) 70%,rgba(8,30,40,.75) 100%),url('${IMG(PHOTOS.hero, 2000)}')">
    <div class="hero-inner">
      <span class="eyebrow">Travel planner indépendant</span>
      <h1>Du Japon à l’Ouest américain, jusqu’au bout de la mer.</h1>
      <p class="lead">Vous rêvez, je planifie. Un itinéraire jour par jour, pensé selon vos envies, votre rythme et votre budget.</p>
      <div class="row" style="margin-top:28px">
        <a class="btn sun" href="#/demande">Demander mon devis gratuit</a>
        <a class="btn glass" href="#destinations">Voir les destinations</a>
      </div>
      <div class="hero-stats">
        <div><b>72 h</b><span>pour recevoir votre planning</span></div>
        <div><b>100 %</b><span>sur mesure</span></div>
        <div><b>0 €</b><span>pour le devis</span></div>
      </div>
    </div>
  </section>

  <section class="section" id="destinations">
    <span class="eyebrow dark">Inspirations</span>
    <h2>Trois horizons que j’adore préparer</h2>
    <div class="dest-grid">
      ${DESTINATIONS.map(d => `
      <a class="dest-card" href="#/demande/${encodeURIComponent(d.country)}" style="background-image:linear-gradient(180deg,rgba(0,0,0,0) 35%,rgba(5,20,30,.85) 100%),url('${IMG(PHOTOS[d.key], 900)}')">
        <span class="dest-kicker">${d.kicker}</span>
        <h3>${d.title}</h3>
        <p>${d.text}</p>
        <div class="chips">${d.tags.map(t => `<span class="chip light">${t}</span>`).join('')}</div>
        <span class="dest-cta">Planifier ce voyage →</span>
      </a>`).join('')}
    </div>
  </section>

  <section class="section" id="comment">
    <span class="eyebrow dark">Comment ça marche</span>
    <h2>Votre voyage en trois étapes</h2>
    <div class="steps">
      <div class="step"><div class="step-num">01</div><h3>Vous racontez</h3><p class="muted">Pays, durée, budget, hébergement, style : villes, campagne, trail, plage… En 3 minutes.</p></div>
      <div class="step"><div class="step-num">02</div><h3>Je dessine</h3><p class="muted">Un itinéraire jour par jour : étapes, hébergements conseillés, activités, transports et budget estimé.</p></div>
      <div class="step"><div class="step-num">03</div><h3>Vous partez</h3><p class="muted">Vous validez depuis votre espace, je peaufine, et il ne reste plus qu’à boucler la valise.</p></div>
    </div>
  </section>

  <section class="mosaic bleed" aria-hidden="true">
    <div style="background-image:url('${IMG(PHOTOS.fuji, 900)}')"><span>Mont Fuji</span></div>
    <div style="background-image:url('${IMG(PHOTOS.nyc, 900)}')"><span>New York</span></div>
    <div style="background-image:url('${IMG(PHOTOS.palm, 900)}')"><span>Lagons</span></div>
  </section>

  <section class="section">
    <span class="eyebrow dark">Tous les styles</span>
    <h2>Le voyage qui vous ressemble</h2>
    <div class="chips" style="margin-top:16px">${STYLES.map(([, l]) => `<span class="chip">${l}</span>`).join('')}</div>
  </section>

  <section class="section">
    <span class="eyebrow dark">Tarifs</span>
    <h2>Simple et transparent</h2>
    <div class="grid cols-2" style="margin-top:20px">
      <div class="card price-card">
        <h3>Itinéraire sur mesure</h3>
        <div class="price">à partir de ${eur(base)}</div>
        <p class="muted">Pour un voyage jusqu'à ${baseDays} jours, puis ${eur(perDay)} par jour supplémentaire. Le devis est gratuit et sans engagement. Un acompte de ${Math.round(CONFIG.deposit.rate * 100)} % confirme la commande.</p>
      </div>
      <div class="card">
        <h3>Ce qui est inclus</h3>
        <ul class="checks">
          <li>Planning jour par jour détaillé</li>
          <li>Sélection d'hébergements selon votre budget</li>
          <li>Activités, randonnées, adresses et transports</li>
          <li>Estimation du coût total du voyage</li>
          <li>Ajustements après votre retour</li>
        </ul>
      </div>
    </div>
  </section>

  <section class="cta-band bleed" style="background-image:linear-gradient(90deg,rgba(8,30,40,.85),rgba(8,30,40,.35)),url('${IMG(PHOTOS.mer, 2000)}')">
    <div class="hero-inner">
      <h2>Prêt à larguer les amarres ?</h2>
      <p>Créez votre compte en un clic avec Google ou par email, et décrivez votre voyage.</p>
      <a class="btn sun" href="#/demande">Commencer ma demande</a>
    </div>
  </section>`;
}

// ───────────── Connexion / inscription ─────────────
const GOOGLE_SVG = `<svg viewBox="0 0 48 48"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2c-2 1.5-4.5 2.4-7.2 2.4-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>`;

function viewAuth(message) {
  if (session && !message) return go(profile?.is_admin ? '#/admin' : '#/espace');
  let mode = 'login';
  const render = () => {
    app.innerHTML = `
    <div class="auth-split">
      <div class="auth-photo" style="background-image:linear-gradient(180deg,rgba(8,30,40,.1),rgba(8,30,40,.7)),url('${IMG(PHOTOS.fuji, 1000)}')">
        <div><span class="eyebrow">Votre prochain voyage</span><p>« Le monde est un livre, et ceux qui ne voyagent pas n’en lisent qu’une page. »</p></div>
      </div>
      <div class="card">
        <h2>${mode === 'login' ? 'Connexion' : mode === 'signup' ? 'Créer un compte' : 'Mot de passe oublié'}</h2>
        ${message ? `<p class="notice">${esc(message)}</p>` : ''}
        ${mode !== 'reset' ? `
        <button class="btn block google-btn" id="google">${GOOGLE_SVG} Continuer avec Google</button>
        <div class="divider">ou par email</div>` : ''}
        <form id="auth-form">
          ${mode === 'signup' ? `<div class="field"><label for="name">Nom complet</label><input id="name" type="text" required autocomplete="name"></div>` : ''}
          <div class="field"><label for="email">Email</label><input id="email" type="email" required autocomplete="email"></div>
          ${mode !== 'reset' ? `<div class="field"><label for="password">Mot de passe</label><input id="password" type="password" required minlength="8" autocomplete="${mode === 'signup' ? 'new-password' : 'current-password'}">${mode === 'signup' ? '<div class="hint">8 caractères minimum</div>' : ''}</div>` : ''}
          <button class="btn block" type="submit">${mode === 'login' ? 'Se connecter' : mode === 'signup' ? 'Créer mon compte' : 'Recevoir le lien'}</button>
        </form>
        <p class="muted" style="text-align:center;margin-bottom:0">
          ${mode === 'login'
            ? `Pas encore de compte ? <a href="#" data-mode="signup">Créer un compte</a><br><a href="#" data-mode="reset">Mot de passe oublié ?</a>`
            : `Déjà un compte ? <a href="#" data-mode="login">Se connecter</a>`}
        </p>
      </div>
    </div>`;
    app.querySelectorAll('[data-mode]').forEach(el => el.addEventListener('click', e => { e.preventDefault(); mode = el.dataset.mode; render(); }));
    document.getElementById('google')?.addEventListener('click', async () => {
      try { await signInWithPopup(auth, new GoogleAuthProvider()); }
      catch (err) { if (err.code !== 'auth/popup-closed-by-user') fail(authError(err)); }
    });
    document.getElementById('auth-form').addEventListener('submit', async e => {
      e.preventDefault();
      const btn = e.target.querySelector('button[type=submit]');
      btn.disabled = true;
      const email = document.getElementById('email').value.trim();
      const password = document.getElementById('password')?.value;
      try {
        if (mode === 'login') {
          await signInWithEmailAndPassword(auth, email, password);
        } else if (mode === 'signup') {
          const full_name = document.getElementById('name').value.trim();
          signingUp = true;
          const cred = await createUserWithEmailAndPassword(auth, email, password);
          await updateProfile(cred.user, { displayName: full_name });
          await setDoc(doc(fs, T.profiles, cred.user.uid), { email, full_name: full_name || null, phone: null, created_at: now() });
          sendEmailVerification(cred.user).catch(() => {});
          signingUp = false;
          await loadProfile(); renderNav();
          toast('Compte créé ! Un email de vérification vous a été envoyé.');
          goAfterLogin();
        } else {
          await sendPasswordResetEmail(auth, email).catch(err => { if (err.code !== 'auth/user-not-found') throw err; });
          toast('Si un compte existe, un email vous a été envoyé.');
          mode = 'login'; render();
        }
      } catch (err) { signingUp = false; fail(authError(err)); btn.disabled = false; }
    });
  };
  render();
}
function goAfterLogin() {
  const next = sessionStorage.getItem('after_login');
  sessionStorage.removeItem('after_login');
  go(next || (profile?.is_admin ? '#/admin' : '#/espace'));
}
function authError(err) {
  const msg = {
    'auth/invalid-credential': 'Email ou mot de passe incorrect',
    'auth/wrong-password': 'Email ou mot de passe incorrect',
    'auth/user-not-found': 'Email ou mot de passe incorrect',
    'auth/email-already-in-use': 'Un compte existe déjà avec cet email',
    'auth/weak-password': 'Mot de passe trop faible (8 caractères minimum)',
    'auth/invalid-email': 'Adresse email invalide',
    'auth/too-many-requests': 'Trop de tentatives, réessayez dans quelques minutes',
    'auth/popup-blocked': 'La fenêtre Google a été bloquée par le navigateur',
    'auth/unauthorized-domain': "Ce domaine n'est pas autorisé dans Firebase (Authentication › Paramètres › Domaines autorisés)",
  }[err?.code];
  return msg ? new Error(msg) : err;
}

// ───────────── Formulaire de demande ─────────────
function viewRequestForm(prefillCountry = '') {
  app.innerHTML = `
  <h1>Demander un devis</h1>
  <p class="muted">Plus vous êtes précis, plus la proposition sera adaptée. Gratuit et sans engagement.</p>
  <form id="req" class="card stack" style="margin-top:20px">
    <div class="form-2">
      <div class="field"><label for="country">Pays de destination *</label><input id="country" type="text" required placeholder="ex. Japon, Islande, Pérou" value="${esc(prefillCountry)}"></div>
      <div class="field"><label for="regions">Villes ou régions souhaitées</label><input id="regions" type="text" placeholder="ex. Kyoto, Alpes japonaises (optionnel)"></div>
    </div>

    <div class="field"><label>Type de voyage (plusieurs choix possibles) *</label>
      <div class="check-grid">${STYLES.map(([k, l]) => `<label><input type="checkbox" name="styles" value="${k}"> ${l}</label>`).join('')}</div>
    </div>

    <div class="form-3">
      <div class="field"><label for="days">Nombre de jours *</label><input id="days" type="number" min="1" max="365" required value="10"></div>
      <div class="field"><label for="start">Date de départ</label><input id="start" type="date"></div>
      <div class="field"><label>&nbsp;</label><label style="font-weight:400;display:flex;gap:8px;align-items:center;margin-top:10px"><input id="flex" type="checkbox"> Dates flexibles</label></div>
    </div>

    <div class="form-3">
      <div class="field"><label for="adults">Adultes *</label><input id="adults" type="number" min="1" value="2" required></div>
      <div class="field"><label for="children">Enfants</label><input id="children" type="number" min="0" value="0"></div>
      <div class="field"><label for="budget">Budget total (€)</label><input id="budget" type="number" min="0" step="50" placeholder="ex. 4000"></div>
    </div>
    <div class="field"><label style="font-weight:400;display:flex;gap:8px;align-items:center"><input id="flights" type="checkbox"> Mon budget inclut les vols</label></div>

    <div class="field"><label>Type d'hébergement *</label>
      <div class="radio-row">${HOTELS.map(([k, l], i) => `<label><input type="radio" name="hotel" value="${k}" ${i === 3 ? 'checked' : ''}> ${l}</label>`).join('')}</div>
    </div>

    <div class="field"><label>Rythme</label>
      <div class="radio-row">${PACES.map(([k, l], i) => `<label><input type="radio" name="pace" value="${k}" ${i === 1 ? 'checked' : ''}> ${l}</label>`).join('')}</div>
    </div>

    <div class="field"><label for="notes">Vos envies, contraintes, niveau de randonnée…</label>
      <textarea id="notes" placeholder="ex. Nous aimons marcher (20 km/jour max), pas de voiture, voyage de noces…"></textarea></div>

    <div class="form-2">
      <div class="field"><label for="phone">Téléphone (optionnel)</label><input id="phone" type="tel" value="${esc(profile?.phone || '')}" autocomplete="tel"></div>
      <div class="field"><label for="fullname">Votre nom</label><input id="fullname" type="text" value="${esc(profile?.full_name || '')}" autocomplete="name"></div>
    </div>

    <div class="row"><span class="spacer"></span><button class="btn" type="submit">Envoyer ma demande</button></div>
  </form>`;

  document.getElementById('req').addEventListener('submit', async e => {
    e.preventDefault();
    const styles = [...document.querySelectorAll('input[name=styles]:checked')].map(i => i.value);
    if (!styles.length) return toast('Choisissez au moins un type de voyage', true);
    const btn = e.target.querySelector('button[type=submit]');
    btn.disabled = true;
    const v = id => document.getElementById(id).value.trim();
    const num = id => (v(id) === '' ? null : Number(v(id)));
    try {
      const full_name = v('fullname'), phone = v('phone');
      if (full_name !== (profile?.full_name || '') || phone !== (profile?.phone || '')) {
        await updateDoc(doc(fs, T.profiles, session.user.id), { full_name: full_name || null, phone: phone || null });
        await loadProfile();
      }
      await addDoc(collection(fs, T.requests), {
        user_id: session.user.id,
        user_name: profile?.full_name || null, user_email: session.user.email, user_phone: profile?.phone || null,
        status: 'nouvelle', created_at: now(), updated_at: now(),
        country: v('country'), regions: v('regions') || null, styles,
        days: num('days'), start_date: v('start') || null, flexible_dates: document.getElementById('flex').checked,
        adults: num('adults'), children: num('children') ?? 0, budget: num('budget'),
        budget_includes_flights: document.getElementById('flights').checked,
        hotel_type: document.querySelector('input[name=hotel]:checked')?.value,
        pace: document.querySelector('input[name=pace]:checked')?.value,
        notes: v('notes') || null,
      });
      toast('Demande envoyée ! Vous recevrez une proposition dans votre espace.');
      go('#/espace');
    } catch (err) { fail(err); btn.disabled = false; }
  });
}

// ───────────── Espace client ─────────────
async function viewMySpace() {
  loading();
  const uid = session.user.id;
  const [reqSnap, propSnap] = await Promise.all([
    getDocs(query(collection(fs, T.requests), where('user_id', '==', uid))),
    getDocs(query(collection(fs, T.proposals), where('user_id', '==', uid))),
  ]);
  const props = rows(propSnap);
  const data = rows(reqSnap).sort(byDateDesc).map(r => ({ ...r, proposals: props.filter(p => p.request_id === r.id) }));
  app.innerHTML = `
  <div class="row"><div><h1 style="margin-bottom:4px">Mon espace</h1><p class="muted" style="margin:0">Bonjour ${esc(profile?.full_name || session.user.email)} 👋</p></div>
  <span class="spacer"></span><a class="btn" href="#/demande">Nouvelle demande</a></div>
  <h2 style="margin-top:32px">Mes demandes</h2>
  ${data.length ? `<div class="list">${data.map(r => `
    <a class="card req-item" href="#/espace/${r.id}" style="text-decoration:none">
      <div><h3 style="margin:0">${esc(r.country)} · ${r.days} jours</h3>
      <div class="req-meta">Demandé le ${fdate(r.created_at)} · ${r.styles.map(s => esc(label(STYLES, s))).join(', ')}${r.proposals.length ? ` · <b>${r.proposals.length} proposition${r.proposals.length > 1 ? 's' : ''}</b>` : ''}</div></div>
      ${statusBadge(r.status)}
    </a>`).join('')}</div>`
    : `<div class="card empty"><p>Vous n'avez pas encore de demande.</p><a class="btn" href="#/demande">Demander mon premier devis</a></div>`}`;
}

function requestFacts(r) {
  return `<dl class="facts">
    <dt>Destination</dt><dd>${esc(r.country)}${r.regions ? ` · ${esc(r.regions)}` : ''}</dd>
    <dt>Style</dt><dd>${r.styles.map(s => esc(label(STYLES, s))).join(', ') || '—'}</dd>
    <dt>Durée</dt><dd>${r.days} jours</dd>
    <dt>Départ</dt><dd>${fdate(r.start_date)}${r.flexible_dates ? ' (flexible)' : ''}</dd>
    <dt>Voyageurs</dt><dd>${r.adults} adulte${r.adults > 1 ? 's' : ''}${r.children ? `, ${r.children} enfant${r.children > 1 ? 's' : ''}` : ''}</dd>
    <dt>Budget</dt><dd>${eur(r.budget)} ${r.budget != null ? (r.budget_includes_flights ? '(vols inclus)' : '(hors vols)') : ''}</dd>
    <dt>Hébergement</dt><dd>${esc(label(HOTELS, r.hotel_type))}</dd>
    <dt>Rythme</dt><dd>${esc(label(PACES, r.pace))}</dd>
  </dl>
  ${r.notes ? `<h3 style="margin-top:18px">Envies et contraintes</h3><pre class="notes">${esc(r.notes)}</pre>` : ''}`;
}

function renderItinerary(days) {
  if (!Array.isArray(days) || !days.length) return '';
  return `<div class="itinerary">${days.map((d, i) => `
    <div class="it-day"><h4>Jour ${esc(d.day || i + 1)}${d.title ? ` · ${esc(d.title)}` : ''}</h4>
    ${d.place || d.lodging ? `<div class="where">${d.place ? `📍 ${esc(d.place)}` : ''}${d.place && d.lodging ? ' · ' : ''}${d.lodging ? `🛏️ ${esc(d.lodging)}` : ''}</div>` : ''}
    ${d.description ? `<p>${esc(d.description)}</p>` : ''}</div>`).join('')}</div>`;
}

function renderProposal(p, { forClient }) {
  const canRespond = forClient && !p.client_response;
  const dep = p.deposit_amount || 0;
  const depositLine = dep ? `<div style="margin-left:24px"><span class="muted">Acompte (${Math.round((p.deposit_rate ?? CONFIG.deposit.rate) * 100)} %)</span><div class="money">${eur2(dep)}</div></div>` : '';
  return `<div class="proposal" data-pid="${p.id}">
    <div class="row"><h3 style="margin:0">${esc(p.title)}</h3><span class="spacer"></span><span class="muted">${fdate(p.created_at)}</span></div>
    <div class="row" style="margin:10px 0">
      <div><span class="muted">Tarif du planning</span><div class="money">${eur(p.fee)}</div></div>
      <div style="margin-left:24px"><span class="muted">Coût estimé du voyage</span><div class="money">${eur(p.estimated_trip_cost)}</div></div>
      ${depositLine}
    </div>
    ${p.message ? `<pre class="notes">${esc(p.message)}</pre>` : ''}
    <div style="margin-top:16px">${renderItinerary(p.itinerary)}</div>
    ${p.client_response ? `<p>Réponse du client : ${statusBadge(p.client_response)} ${depositBadge(p)} ${p.client_comment ? `<br><span class="muted">« ${esc(p.client_comment)} »</span>` : ''}</p>` : ''}
    ${p.deposit_status === 'paye' && p.deposit_paid_at ? `<p class="muted">Acompte reçu le ${fdate(p.deposit_paid_at)}${p.deposit_method ? ` (${esc(p.deposit_method === 'stripe' ? 'paiement en ligne' : p.deposit_method)})` : ''}.</p>` : ''}
    ${forClient && p.deposit_status === 'en_attente' ? `<div class="notice">${CONFIG.onlinePayment
      ? `Pour confirmer votre voyage, réglez l'acompte de <b>${eur2(dep)}</b>. <button class="btn small" data-pay style="margin-left:8px">Payer l'acompte</button>`
      : `Merci ! Je vous contacte très vite pour le règlement de l'acompte de <b>${eur2(dep)}</b>, qui confirme votre voyage.`}</div>` : ''}
    ${!forClient && p.deposit_status === 'en_attente' ? `<button type="button" class="btn light small" data-mark-paid>Marquer l'acompte comme reçu</button>` : ''}
    ${canRespond ? `<div class="card" style="background:#faf6ef;box-shadow:none">
      <label for="cm-${p.id}">Un commentaire ou une modification souhaitée ?</label>
      <textarea id="cm-${p.id}" style="min-height:70px"></textarea>
      ${dep ? `<p class="hint">En acceptant, un acompte de ${eur2(dep)} vous sera demandé pour confirmer le voyage.</p>` : ''}
      <div class="row" style="margin-top:12px"><button class="btn" data-respond="acceptee">J'accepte cette proposition</button><button class="btn danger" data-respond="refusee">Je refuse</button></div>
    </div>` : ''}
  </div>`;
}

async function viewMyRequest(id) {
  loading();
  const snap = await getDoc(doc(fs, T.requests, id)).catch(() => null);
  if (!snap?.exists()) { app.innerHTML = `<div class="empty">Demande introuvable. <a href="#/espace">Retour</a></div>`; return; }
  const r = { id: snap.id, ...snap.data() };
  r.proposals = rows(await getDocs(query(collection(fs, T.proposals), where('request_id', '==', id), where('user_id', '==', session.user.id)))).sort(byDateDesc);
  app.innerHTML = `
  <a class="back" href="#/espace">← Mes demandes</a>
  <div class="row"><h1 style="margin:0">${esc(r.country)} · ${r.days} jours</h1>${statusBadge(r.status)}</div>
  <div class="grid cols-2" style="margin-top:20px;align-items:start">
    <div class="card"><h2>Ma demande</h2>${requestFacts(r)}</div>
    <div class="card"><h2>Propositions</h2>
      ${r.proposals.length ? r.proposals.map(p => renderProposal(p, { forClient: true })).join('')
        : `<p class="muted">Votre demande a bien été reçue. Vous recevrez ici votre proposition de planning, en général sous 72 h.</p>`}
    </div>
  </div>`;
  app.querySelectorAll('[data-respond]').forEach(btn => btn.addEventListener('click', async () => {
    const box = btn.closest('.proposal');
    const response = btn.dataset.respond;
    if (response === 'refusee' && !confirm('Refuser cette proposition ?')) return;
    btn.disabled = true;
    const prop = r.proposals.find(p => p.id === box.dataset.pid);
    const needsDeposit = response === 'acceptee' && prop?.deposit_amount > 0;
    try {
      const batch = writeBatch(fs);
      const upd = { client_response: response, client_comment: box.querySelector('textarea').value.trim() || null };
      if (needsDeposit) upd.deposit_status = 'en_attente';
      batch.update(doc(fs, T.proposals, box.dataset.pid), upd);
      batch.update(doc(fs, T.requests, id), { status: response, updated_at: now() });
      await batch.commit();
    } catch (err) { btn.disabled = false; return fail(err); }
    toast(response === 'acceptee' ? 'Merci ! Proposition acceptée.' : 'Réponse enregistrée.');
    if (needsDeposit) { try { if (await payDeposit(box.dataset.pid)) return; } catch (err) { fail(err); } }
    viewMyRequest(id);
  }));
  app.querySelectorAll('[data-pay]').forEach(btn => btn.addEventListener('click', async () => {
    btn.disabled = true;
    try { await payDeposit(btn.closest('.proposal').dataset.pid); } catch (err) { fail(err); btn.disabled = false; }
  }));
}

// ───────────── Admin ─────────────
let adminFilter = 'actives';
const withClient = r => ({ ...r, profiles: { full_name: r.user_name, email: r.user_email, phone: r.user_phone } });
async function viewAdmin() {
  loading();
  const [reqSnap, propSnap] = await Promise.all([
    getDocs(query(collection(fs, T.requests), orderBy('created_at', 'desc'))),
    getDocs(collection(fs, T.proposals)),
  ]);
  const props = rows(propSnap);
  const data = rows(reqSnap).map(r => withClient({ ...r, proposals: props.filter(p => p.request_id === r.id) }));
  const count = s => data.filter(r => r.status === s).length;
  const allProps = data.flatMap(r => r.proposals);
  const revenue = allProps.filter(p => p.client_response === 'acceptee').reduce((s, p) => s + Number(p.fee || 0), 0);
  const depositsPaid = allProps.filter(p => p.deposit_status === 'paye').reduce((s, p) => s + Number(p.deposit_amount || 0), 0);
  const depositsWaiting = allProps.filter(p => p.deposit_status === 'en_attente').length;
  const filters = { actives: 'À traiter', tout: 'Toutes', ...STATUS };
  const shown = data.filter(r => adminFilter === 'tout' ? true : adminFilter === 'actives' ? ['nouvelle', 'en_cours'].includes(r.status) : r.status === adminFilter);

  app.innerHTML = `
  <h1>Demandes clients</h1>
  <div class="kpis">
    <div class="kpi"><b>${count('nouvelle')}</b><span>Nouvelles</span></div>
    <div class="kpi"><b>${count('en_cours')}</b><span>En cours</span></div>
    <div class="kpi"><b>${count('proposee')}</b><span>En attente du client</span></div>
    <div class="kpi"><b>${count('acceptee')}</b><span>Acceptées</span></div>
    <div class="kpi"><b>${eur(revenue)}</b><span>Chiffre d'affaires accepté</span></div>
    <div class="kpi"><b>${eur2(depositsPaid)}</b><span>Acomptes encaissés</span></div>
    <div class="kpi"><b>${depositsWaiting}</b><span>Acomptes en attente</span></div>
  </div>
  <div class="tabs">${Object.entries(filters).map(([k, l]) => `<button data-f="${k}" class="${adminFilter === k ? 'active' : ''}">${l}</button>`).join('')}</div>
  ${shown.length ? `<div class="table-wrap"><table class="admin">
    <thead><tr><th>Reçue le</th><th>Client</th><th>Destination</th><th>Durée</th><th>Budget</th><th>Style</th><th>Statut</th><th>Acompte</th></tr></thead>
    <tbody>${shown.map(r => `<tr class="clickable" data-id="${r.id}">
      <td>${fdate(r.created_at)}</td>
      <td>${esc(r.profiles?.full_name || '—')}<br><span class="muted">${esc(r.profiles?.email || '')}</span></td>
      <td><b>${esc(r.country)}</b>${r.regions ? `<br><span class="muted">${esc(r.regions)}</span>` : ''}</td>
      <td>${r.days} j · ${r.adults + r.children} pers.</td>
      <td>${eur(r.budget)}</td>
      <td>${r.styles.map(s => esc(label(STYLES, s))).join(', ')}</td>
      <td>${statusBadge(r.status)}</td>
      <td>${r.proposals.map(depositBadge).filter(Boolean).join(' ') || '—'}</td></tr>`).join('')}</tbody></table></div>`
    : `<div class="card empty">Aucune demande dans cette catégorie.</div>`}`;
  app.querySelectorAll('[data-f]').forEach(b => b.addEventListener('click', () => { adminFilter = b.dataset.f; viewAdmin(); }));
  app.querySelectorAll('tr[data-id]').forEach(tr => tr.addEventListener('click', () => go('#/admin/' + tr.dataset.id)));
}

function suggestedFee(days) {
  const { base, perDay, baseDays } = CONFIG.pricing;
  return base + Math.max(0, days - baseDays) * perDay;
}

async function viewAdminRequest(id) {
  loading();
  const snap = await getDoc(doc(fs, T.requests, id));
  if (!snap.exists()) { app.innerHTML = `<div class="empty">Demande introuvable. <a href="#/admin">Retour</a></div>`; return; }
  const r = withClient({ id: snap.id, ...snap.data() });
  r.proposals = rows(await getDocs(query(collection(fs, T.proposals), where('request_id', '==', id)))).sort(byDateDesc);
  if (r.status === 'nouvelle') {
    await updateDoc(doc(fs, T.requests, id), { status: 'en_cours', updated_at: now() });
    r.status = 'en_cours';
  }
  const c = r.profiles || {};
  app.innerHTML = `
  <a class="back" href="#/admin">← Toutes les demandes</a>
  <div class="row"><h1 style="margin:0">${esc(r.country)} · ${r.days} jours</h1>${statusBadge(r.status)}<span class="spacer"></span>
    <label for="status" style="margin:0">Statut</label>
    <select id="status" style="width:auto">${Object.entries(STATUS).map(([k, l]) => `<option value="${k}" ${k === r.status ? 'selected' : ''}>${l}</option>`).join('')}</select>
  </div>
  <div class="grid cols-2" style="margin-top:20px;align-items:start">
    <div class="stack">
      <div class="card"><h2>Client</h2><dl class="facts">
        <dt>Nom</dt><dd>${esc(c.full_name || '—')}</dd>
        <dt>Email</dt><dd>${c.email ? `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : '—'}</dd>
        <dt>Téléphone</dt><dd>${c.phone ? `<a href="tel:${esc(c.phone)}">${esc(c.phone)}</a>` : '—'}</dd>
        <dt>Reçue le</dt><dd>${fdate(r.created_at)}</dd></dl></div>
      <div class="card"><h2>Demande</h2>${requestFacts(r)}</div>
      ${r.proposals.length ? `<div class="card"><h2>Propositions envoyées</h2>${r.proposals.map(p => renderProposal(p, { forClient: false })).join('')}</div>` : ''}
    </div>
    <form class="card" id="proposal-form">
      <h2>${r.proposals.length ? 'Nouvelle proposition' : 'Préparer le planning'}</h2>
      <div class="field"><label for="p-title">Titre *</label><input id="p-title" type="text" required value="${esc(`${r.country} en ${r.days} jours`)}"></div>
      <div class="form-2">
        <div class="field"><label for="p-fee">Tarif du planning (€)</label><input id="p-fee" type="number" min="0" step="5" value="${suggestedFee(r.days)}"><div class="hint">Suggéré : ${eur(suggestedFee(r.days))}${r.budget ? ` · 10 % du budget = ${eur(r.budget * 0.1)}` : ''}</div></div>
        <div class="field"><label for="p-cost">Coût estimé du voyage (€)</label><input id="p-cost" type="number" min="0" step="50" value="${r.budget ?? ''}"></div>
      </div>
      <p class="hint" id="p-deposit"></p>
      <div class="field"><label for="p-msg">Message au client</label><textarea id="p-msg" placeholder="Bonjour, voici ma proposition…"></textarea></div>
      <h3>Itinéraire jour par jour</h3>
      <div id="days"></div>
      <div class="row" style="margin-top:12px">
        <button type="button" class="btn light small" id="add-day">+ Ajouter un jour</button>
        <button type="button" class="btn light small" id="fill-days">Créer les ${r.days} jours</button>
      </div>
      <div class="row" style="margin-top:24px"><span class="spacer"></span><button class="btn" type="submit">Envoyer au client</button></div>
    </form>
  </div>`;

  app.querySelectorAll('[data-mark-paid]').forEach(btn => btn.addEventListener('click', async () => {
    if (!confirm("Confirmer que l'acompte a bien été reçu ?")) return;
    btn.disabled = true;
    try {
      await updateDoc(doc(fs, T.proposals, btn.closest('.proposal').dataset.pid), { deposit_status: 'paye', deposit_paid_at: now(), deposit_method: 'manuel' });
      toast('Acompte marqué comme reçu');
      viewAdminRequest(id);
    } catch (err) { fail(err); btn.disabled = false; }
  }));

  document.getElementById('status').addEventListener('change', async e => {
    try { await updateDoc(doc(fs, T.requests, id), { status: e.target.value, updated_at: now() }); }
    catch (err) { return fail(err); }
    toast('Statut mis à jour');
    viewAdminRequest(id);
  });

  const daysBox = document.getElementById('days');
  const draftKey = 'draft_' + id;
  const addDay = (d = {}) => {
    const n = daysBox.children.length + 1;
    const div = document.createElement('div');
    div.className = 'day-editor';
    div.innerHTML = `
      <div class="row"><b class="day-num">Jour ${n}</b><span class="spacer"></span>
        <button type="button" class="btn light small" data-up title="Monter">↑</button>
        <button type="button" class="btn light small" data-down title="Descendre">↓</button>
        <button type="button" class="btn danger small" data-del>Supprimer</button></div>
      <div class="form-2" style="margin-top:10px">
        <div class="field"><label>Titre</label><input type="text" data-k="title" placeholder="ex. Arrivée à Tokyo"></div>
        <div class="field"><label>Lieu</label><input type="text" data-k="place" placeholder="ex. Shinjuku"></div>
      </div>
      <div class="field"><label>Hébergement</label><input type="text" data-k="lodging" placeholder="ex. Hôtel Gracery (≈ 120 €/nuit)"></div>
      <div class="field" style="margin:0"><label>Programme</label><textarea data-k="description" style="min-height:80px" placeholder="Activités, transports, conseils…"></textarea></div>`;
    div.querySelectorAll('[data-k]').forEach(i => (i.value = d[i.dataset.k] || ''));
    div.querySelector('[data-del]').onclick = () => { div.remove(); renumber(); saveDraft(); };
    div.querySelector('[data-up]').onclick = () => { div.previousElementSibling?.before(div); renumber(); saveDraft(); };
    div.querySelector('[data-down]').onclick = () => { div.nextElementSibling?.after(div); renumber(); saveDraft(); };
    daysBox.append(div);
  };
  const renumber = () => [...daysBox.children].forEach((d, i) => (d.querySelector('.day-num').textContent = `Jour ${i + 1}`));
  const collectDays = () => [...daysBox.children].map((d, i) => {
    const o = { day: i + 1 };
    d.querySelectorAll('[data-k]').forEach(inp => (o[inp.dataset.k] = inp.value.trim()));
    return o;
  });
  const form = document.getElementById('proposal-form');
  const saveDraft = () => localStorage.setItem(draftKey, JSON.stringify({
    title: form.querySelector('#p-title').value, fee: form.querySelector('#p-fee').value,
    cost: form.querySelector('#p-cost').value, msg: form.querySelector('#p-msg').value, days: collectDays(),
  }));
  form.addEventListener('input', saveDraft);
  const showDeposit = () => {
    const n = v => (v === '' ? null : Number(v));
    const dep = depositFor(n(form.querySelector('#p-fee').value), n(form.querySelector('#p-cost').value));
    document.getElementById('p-deposit').textContent = `Acompte demandé au client à l'acceptation : ${eur2(dep)} (${Math.round(CONFIG.deposit.rate * 100)} % ${CONFIG.deposit.on === 'trip' ? 'du coût du voyage' : 'du tarif du planning'}).`;
  };
  form.addEventListener('input', showDeposit);

  const draft = JSON.parse(localStorage.getItem(draftKey) || 'null');
  if (draft) {
    form.querySelector('#p-title').value = draft.title; form.querySelector('#p-fee').value = draft.fee;
    form.querySelector('#p-cost').value = draft.cost; form.querySelector('#p-msg').value = draft.msg;
    draft.days.forEach(addDay);
  } else addDay();
  showDeposit();

  document.getElementById('add-day').onclick = () => { addDay(); saveDraft(); };
  document.getElementById('fill-days').onclick = () => { while (daysBox.children.length < r.days) addDay(); saveDraft(); };

  form.addEventListener('submit', async e => {
    e.preventDefault();
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    const num = v => (v === '' ? null : Number(v));
    const days = collectDays().filter(d => d.title || d.place || d.lodging || d.description);
    try {
      const batch = writeBatch(fs);
      batch.set(doc(collection(fs, T.proposals)), {
        request_id: id, user_id: r.user_id, created_at: now(), client_response: null, client_comment: null,
        deposit_rate: CONFIG.deposit.rate, deposit_on: CONFIG.deposit.on,
        deposit_amount: depositFor(num(form.querySelector('#p-fee').value), num(form.querySelector('#p-cost').value)),
        deposit_status: null,
        title: form.querySelector('#p-title').value.trim(),
        message: form.querySelector('#p-msg').value.trim() || null,
        fee: num(form.querySelector('#p-fee').value), estimated_trip_cost: num(form.querySelector('#p-cost').value),
        itinerary: days,
      });
      batch.update(doc(fs, T.requests, id), { status: 'proposee', updated_at: now() });
      await batch.commit();
      localStorage.removeItem(draftKey);
      toast('Proposition envoyée au client');
      viewAdminRequest(id);
    } catch (err) { fail(err); btn.disabled = false; }
  });
}

// ───────────── Démarrage ─────────────
// Le premier appel d'onAuthStateChanged affiche la page.
// Retour de la page de paiement Stripe (?paiement=ok ou ?paiement=annule).
{
  const params = new URLSearchParams(location.search);
  const pay = params.get('paiement');
  if (pay) {
    setTimeout(() => toast(pay === 'ok'
      ? "Paiement reçu, merci ! La confirmation de l'acompte peut prendre quelques secondes."
      : "Paiement annulé. Vous pouvez régler l'acompte plus tard depuis votre espace.", pay !== 'ok'), 600);
    history.replaceState(null, '', location.pathname + location.hash);
  }
}
if (CONFIG.firebase.apiKey === 'A_REMPLIR') {
  app.innerHTML = `<div class="card empty"><h2>Configuration manquante</h2><p>Renseignez la configuration Firebase dans app.js.</p></div>`;
}
