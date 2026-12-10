# API Miamzy

[![tests](https://github.com/hisamist/web-service/actions/workflows/tests.yml/badge.svg)](https://github.com/hisamist/web-service/actions/workflows/tests.yml)

API de livraison de repas : TP « Diagnostiquer, puis construire » (Web services, chapitre 1).

Stack : **Bun + ElysiaJS + SQLite** (`bun:sqlite`). Contrat : [`openapi.yaml`](openapi.yaml) (OpenAPI 3.1, version 1.2.0).
Choix et raisons : [`DECISIONS.md`](DECISIONS.md). Preuves : [`preuves/`](preuves/).

## Lancer l'API

Prérequis : [Bun](https://bun.sh) 1.2 (la CI utilise 1.2.23).

```bash
bun install
bun run seed     # (re)crée miamzy.db : 20 restaurants, 200 plats, 200 utilisateurs, 5 000 commandes, 3 codes promo, 10 livreurs
bun run start    # http://localhost:3000/v1
```

Si le port 3000 est occupé : `PORT=3100 bun run start`. Autre fichier de base : `DB_PATH=autre.db bun run start`.

Une base créée avant l'étape 7 est mise à jour automatiquement au démarrage (colonnes du code promo ajoutées).

| Méthode | Route | Rôle |
|---|---|---|
| GET | `/v1/orders?limit=&cursor=` | Lister les commandes (20 par défaut, 50 au maximum, curseur `nextCursor`) |
| GET | `/v1/orders/{orderId}` | Consulter une commande |
| POST | `/v1/restaurants/{restaurantId}/orders` | Créer une commande (`promoCode` facultatif) → `201` |
| POST | `/v1/orders/{orderId}/payments` | Payer (en-tête `Idempotency-Key` obligatoire) → `201` |
| GET | `/v1/users/{userId}` | Profil public (`id`, `firstName`, `createdAt`) |
| PUT | `/v1/couriers/{courierId}/position` | Le livreur envoie (remplace) sa position → `200` ; 20 par minute et par livreur |
| GET | `/v1/couriers/{courierId}/position` | Lire la dernière position d'un livreur |

Codes promo de démo (seed) : `BIENVENUE10` (-10 %), `MOINS5` (-5 €), `NOEL2025` (expiré).
Toutes les routes : 100 requêtes par minute et par IP, puis `429` + `Retry-After` (sauf l'envoi de position : 20 par minute et par livreur).
Toutes les erreurs : Problem Details (`application/problem+json`).

## Lancer les tests

```bash
bun test
```

Une seule commande lance tous les tests (dossier `tests/`, un fichier par étape). Ils utilisent une base SQLite
en mémoire avec des données connues : ils ne touchent pas `miamzy.db` et n'ont besoin d'aucun serveur.

La **CI** ([`.github/workflows/tests.yml`](.github/workflows/tests.yml)) lance `bun test` à chaque push et à chaque
pull request (badge en haut de cette page).

### Le filet de sécurité (étape 8)

Six tests gardent chacun une protection. Chacun vérifie plus que le code de statut.

| # | Protection | Test | Vérifie aussi |
|---|---|---|---|
| 1 | Double paiement | `etape-4` › 1 | 3 réponses identiques (corps, en-têtes), **1 seul paiement en base** |
| 2 | Liste plafonnée | `etape-3` › 4 | exactement 50 éléments, `limit: 50` dans le corps, les 50 commandes les plus récentes |
| 3 | Profil sans fuite | `etape-5` › 2 | corps exact `{ id, firstName, createdAt }`, ni e-mail, ni téléphone, ni hash |
| 4 | 404 | `etape-2` › 8 | Problem Details `ORDER_NOT_FOUND`, `application/problem+json`, l'id dans `detail` |
| 5 | Limite de débit | `etape-6` › 2 | `429` Problem Details `RATE_LIMITED`, `RateLimit-Remaining: 0` |
| 6 | Sans code promo, comme avant | `etape-7` › 1 | exactement les 8 clés d'avant, colonnes promo à `NULL` en base |

Vérifier que chaque test devient **rouge** si on retire sa protection (le code est restauré à la fin) :

```bash
bun scripts/sabotage.js      # les 6 protections
bun scripts/sabotage.js 1    # seulement le double paiement
bun scripts/sabotage.js 1 --detail   # montre aussi la vraie sortie rouge de bun test
```

## Scripts

- `bun scripts/boucle-200.js [url]` : 200 requêtes, décompte des `200` et des `429` (étape 6).
- `bun scripts/sabotage.js [n] [--detail]` : retire une protection, vérifie que son test devient rouge, restaure (étape 8).
- `bun scripts/livreurs.js [url de base]` : deux livreurs simulés en même temps, l'un à 1/s, l'autre à 50/s, depuis la même IP (étape 9).
