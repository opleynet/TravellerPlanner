# Travel Planner

Site de travel planner : les clients créent un compte (Google ou email), demandent un devis (pays, villes/régions, style de voyage, durée, budget, hébergement), puis reçoivent et acceptent un planning jour par jour. La page **Admin** liste toutes les demandes et permet d'envoyer les propositions.

- Front : HTML/CSS/JS sans build, dans `public/`
- Serveur : `src/worker.js` (Cloudflare Worker) — sert le site et gère le paiement de l'acompte
- Auth et données : Firebase (Authentication + Firestore, collections `travel_profiles`, `travel_quote_requests`, `travel_proposals`)
- En ligne : https://travel-planner.opleynet.workers.dev

## Configuration

- Config Firebase, emails admin, tarifs et acompte : en haut de `public/app.js` (`CONFIG`).
- Les emails admin doivent aussi figurer dans `firestore.rules`.
- Firebase › Authentication : activer « E-mail/Mot de passe » et « Google », ajouter le domaine du site aux domaines autorisés.
- Firebase › Firestore › Règles : publier le contenu de `firestore.rules` (à refaire après chaque modification du fichier).

## Déployer

```bash
# Site + serveur (Cloudflare)
npx wrangler deploy

# Règles Firestore
npx firebase-tools deploy --only firestore:rules --project travelplanner-a2c20
```

---

## Fonctionnalité : acompte à l'acceptation

### Ce que ça fait

1. **Admin** — quand tu prépares une proposition, le site calcule l'acompte (par défaut **15 % du tarif du planning**) et l'affiche sous les montants. Il est enregistré avec la proposition (`deposit_amount`, `deposit_rate`).
2. **Client** — la proposition affiche l'acompte. En cliquant sur « J'accepte », la proposition passe à *Acceptée* et l'acompte à **« Acompte en attente »**.
3. **Paiement** :
   - *Paiement en ligne désactivé* (situation actuelle) : le client voit « Je vous contacte pour le règlement de l'acompte ». Tu encaisses comme tu veux (virement, lien de paiement…) puis tu cliques sur **« Marquer l'acompte comme reçu »** dans l'admin.
   - *Paiement en ligne activé* : le client est envoyé sur une page de paiement **Stripe Checkout**. Quand Stripe confirme le paiement, le serveur passe automatiquement l'acompte à **« Acompte payé »**. Le client peut aussi payer plus tard avec le bouton « Payer l'acompte » dans son espace.
4. **Admin** — la liste des demandes a une colonne *Acompte*, et deux compteurs : *Acomptes encaissés* et *Acomptes en attente*.

Sécurité : un client ne peut que passer l'acompte à « en attente » en acceptant. Seul l'admin (ou le serveur, après confirmation de Stripe) peut le passer à « payé » — c'est imposé par `firestore.rules`.

### Réglages

Dans `public/app.js` :

```js
deposit: { rate: 0.15, on: 'fee' },   // 15 % ; 'fee' = tarif du planning, 'trip' = coût estimé du voyage
onlinePayment: false,                  // passer à true une fois Stripe branché
```

> Attention : encaisser un pourcentage du **coût du voyage** (hôtels, vols) sans être immatriculé comme agence de voyage (Atout France) peut poser problème. Calculer l'acompte sur ton tarif de planning évite ce risque.

### À faire pour brancher Stripe (à la fin)

1. **Créer un compte Stripe** sur https://dashboard.stripe.com et commencer en **mode test**.
2. **Clé secrète Stripe** : Stripe › Développeurs › Clés API › copier la clé secrète (`sk_test_…`), puis :
   ```bash
   npx wrangler secret put STRIPE_SECRET_KEY
   ```
3. **Webhook Stripe** : Stripe › Développeurs › Webhooks › *Ajouter un endpoint*
   - URL : `https://travel-planner.opleynet.workers.dev/api/stripe-webhook` (ou ton domaine)
   - Événements : `checkout.session.completed` et `checkout.session.async_payment_succeeded`
   - Copier le *secret de signature* (`whsec_…`), puis :
   ```bash
   npx wrangler secret put STRIPE_WEBHOOK_SECRET
   ```
4. **Compte de service Firebase** (pour que le serveur puisse marquer l'acompte payé) : console Firebase › ⚙️ Paramètres du projet › Comptes de service › *Générer une nouvelle clé privée*. Un fichier JSON est téléchargé. Puis :
   ```bash
   npx wrangler secret put FIREBASE_SERVICE_ACCOUNT < chemin/vers/le-fichier.json
   ```
   Ne mets jamais ce fichier dans Git.
5. Dans `public/app.js`, passer **`onlinePayment: true`**, puis redéployer (`npx wrangler deploy`).
6. **Tester** avec la carte de test Stripe `4242 4242 4242 4242` (date future, CVC quelconque) : accepter une proposition avec un compte client → payer → vérifier que l'acompte passe à « Acompte payé » dans l'admin.
7. **Passer en production** : refaire les étapes 2 et 3 avec la clé `sk_live_…` et un webhook en mode live.

Sans ces secrets, les routes `/api/checkout` et `/api/stripe-webhook` répondent « non configuré » et le site continue de fonctionner en mode manuel.
