# Travel Planner

Site de travel planner : les clients créent un compte (Google ou email), demandent un devis (pays, villes/régions, style de voyage, durée, budget, hébergement), puis reçoivent et acceptent un planning jour par jour. La page **Admin** liste toutes les demandes et permet d'envoyer les propositions.

- Front : HTML/CSS/JS sans build, dans `public/`
- Auth et données : Firebase (Authentication + Firestore, collections `travel_profiles`, `travel_quote_requests`, `travel_proposals`)
- Hébergement : Cloudflare Workers (assets statiques) — https://travel-planner.opleynet.workers.dev

## Configuration

- Config Firebase et emails admin : en haut de `public/app.js` (`CONFIG`).
- Les emails admin doivent aussi figurer dans `firestore.rules`.
- Firebase › Authentication : activer « E-mail/Mot de passe » et « Google », ajouter le domaine du site aux domaines autorisés.

## Déployer

```bash
# Site (Cloudflare)
npx wrangler deploy

# Règles Firestore
npx firebase-tools deploy --only firestore:rules --project travelplanner-a2c20
```
