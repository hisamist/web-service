# DEMO — API Miamzy

Pour chaque résultat attendu des étapes 1 à 8 (et 9 en bonus) : la commande à lancer et ce qu'on doit voir.
Les explications, c'est nous qui les donnons pendant la démo.

## Avant la démo

Terminal 1 (WSL) :

```bash
cd ~/projects/web-service
bun run seed                 # base neuve : 5 000 commandes, 3 codes promo, 10 livreurs
PORT=3100 bun run start      # laisser tourner
```

Terminal 2 (WSL), à garder pour toutes les commandes ci-dessous :

```bash
cd ~/projects/web-service
B=http://localhost:3100/v1
```

> **Limite de débit (étape 6)** : 100 requêtes par minute par IP. Si une commande répond `429` sans qu'on
> le veuille, attendre le nombre de secondes de `Retry-After` ou redémarrer le serveur (Ctrl+C, puis
> `PORT=3100 bun run start`). Les commandes de l'étape 6 se lancent **juste après un redémarrage**.

---

## Étape 1 — Les cinq routes qui marchent

### 1.1 Les 5 routes répondent conformément au contrat

```bash
curl -si "$B/orders?limit=3"
```
- `200 OK`, `Content-Type: application/json`
- `{"data":[…3 commandes…],"limit":3,"nextCursor":"…"}` ; chaque commande : `id`, `restaurantId`, `status`, `totalCents`, `currency`, `createdAt`

```bash
curl -si $B/orders/1
```
- `200 OK` ; `items` avec `menuItemId`, `name`, `quantity`, `unitPriceCents` ; `totalCents` en centimes ; `createdAt` en ISO UTC (`…Z`)

```bash
curl -si -X POST $B/restaurants/3/orders -H "Content-Type: application/json" \
  -d '{"userId":42,"items":[{"menuItemId":21,"quantity":2},{"menuItemId":22,"quantity":1}]}'
```
- **`201 Created`** (pas 200), en-tête `Location: /v1/orders/<id>`
- `"status":"pending"`, `"totalCents":1294` (2 × 302 + 690, calculé par le serveur)

```bash
ID=$(curl -s -X POST $B/restaurants/3/orders -H "Content-Type: application/json" \
  -d '{"userId":42,"items":[{"menuItemId":21,"quantity":1}]}' | grep -o '"id":[0-9]*' | head -1 | cut -d: -f2)
curl -si -X POST $B/orders/$ID/payments -H "Content-Type: application/json" \
  -H "Idempotency-Key: demo-1-$ID" -d '{"method":"card"}'
```
- `201 Created` ; `"orderId":<ID>`, `"amountCents":302`, `"status":"succeeded"`

```bash
curl -si $B/users/1
```
- `200 OK` ; seulement `id`, `firstName`, `createdAt`

### 1.2 Aucun verbe dans les URL, tout sous une version

```bash
curl -si $B/../orders
curl -si http://localhost:3100/getOrders
```
- les deux : `404` (Problem Details `NOT_FOUND`) : rien n'existe hors de `/v1`
- les 5 routes : `GET /v1/orders`, `GET /v1/orders/{id}`, `POST /v1/restaurants/{id}/orders`, `POST /v1/orders/{id}/payments`, `GET /v1/users/{id}` (voir `openapi.yaml`)

### 1.3 Au moins 20 restaurants et 5 000 commandes

```bash
bun -e 'import { Database } from "bun:sqlite"; const d = new Database(process.env.DB_PATH ?? "miamzy.db");
for (const t of ["restaurants", "orders"]) console.log(t, d.query(`SELECT COUNT(*) AS n FROM ${t}`).get().n);'
```
- `restaurants 20` et `orders 5000` (ou plus, si des commandes ont été créées pendant la démo)

### 1.4 Créer une commande renvoie 201

→ la commande `POST /restaurants/3/orders` du 1.1 : **`HTTP/1.1 201 Created`**.

---

## Étape 2 — Des erreurs qui disent la vérité

### 2.1 Commande inexistante → 404

```bash
curl -si $B/orders/999999
```
- `404 Not Found`, `Content-Type: application/problem+json`
- `{"type":"/problems/order-not-found","title":"Commande introuvable","status":404,"detail":"La commande 999999 n'existe pas.","code":"ORDER_NOT_FOUND"}`

### 2.2 Panier vide → 422 avec un message qui dit quoi corriger

```bash
curl -si -X POST $B/restaurants/3/orders -H "Content-Type: application/json" -d '{"userId":42,"items":[]}'
```
- `422 Unprocessable Entity`, `application/problem+json`, `"code":"VALIDATION_FAILED"`
- `"detail":"Corrigez la requête : items doit contenir au moins 1 plat."`, `"errors":[{"field":"items",…}]`

### 2.3 JSON malformé → 4xx, jamais 500

```bash
curl -si -X POST $B/restaurants/3/orders -H "Content-Type: application/json" -d '{ "userId": 42, '
```
- `400 Bad Request`, `application/problem+json`, `"code":"MALFORMED_JSON"`

### 2.4 Toutes les erreurs ont la même forme (y compris celles de l'étape 1)

```bash
curl -s $B/orders/abc; echo
curl -s -X PUT $B/orders/1; echo
```
- `400 INVALID_ID` puis `405 METHOD_NOT_ALLOWED` : mêmes champs `type`, `title`, `status`, `detail`, `code` que 2.1, 2.2 et 2.3

---

## Étape 3 — Une liste qui ne déborde jamais

### 3.1 Sans paramètre, une page (pas toutes les commandes)

```bash
curl -s $B/orders | grep -o '"id":[0-9]*' | wc -l
curl -s $B/orders | grep -o '"limit":[0-9]*\|"nextCursor":"[^"]*"'
```
- `20` éléments ; `"limit":20` et un `nextCursor`

### 3.2 Le client peut demander la page suivante

```bash
C=$(curl -s "$B/orders?limit=3" | grep -o '"nextCursor":"[^"]*"' | cut -d'"' -f4)
curl -s "$B/orders?limit=3" | grep -o '"id":[0-9]*' | tr '\n' ' '; echo
curl -s "$B/orders?limit=3&cursor=$C" | grep -o '"id":[0-9]*' | tr '\n' ' '; echo
```
- page 1 : les 3 commandes les plus récentes ; page 2 : les 3 suivantes (ID décroissants, sans trou ni doublon)

### 3.3 Demander 100 000 éléments ne renvoie jamais plus que le maximum

```bash
curl -s "$B/orders?limit=100000" | grep -o '"id":[0-9]*' | wc -l
curl -s "$B/orders?limit=100000" | grep -o '"limit":[0-9]*'
```
- `50` éléments ; `"limit":50` (la limite réellement appliquée)

### 3.4 La requête SQL ne lit que la page demandée

```bash
grep -n "LIMIT ?" src/app.js
bun test tests/etape-3.test.js -t "SQL"
```
- `… ORDER BY id DESC LIMIT ?` dans le code ; 2 tests verts (jamais plus de 51 lignes lues ; `EXPLAIN QUERY PLAN` sur la clé primaire)
- la requête SQL est copiée dans `DECISIONS.md` (étape 3)

---

## Étape 4 — Un paiement qu'on peut rejouer

### 4.1 Même paiement 3 fois, même clé → 1 seul paiement en base, 3 réponses identiques

```bash
ID=$(curl -s -X POST $B/restaurants/3/orders -H "Content-Type: application/json" \
  -d '{"userId":42,"items":[{"menuItemId":22,"quantity":1}]}' | grep -o '"id":[0-9]*' | head -1 | cut -d: -f2)
K=demo-4-$ID
for i in 1 2 3; do curl -s -w "  ← HTTP %{http_code}\n" -X POST $B/orders/$ID/payments \
  -H "Content-Type: application/json" -H "Idempotency-Key: $K" -d '{"method":"card"}'; done
ID=$ID bun -e 'import { Database } from "bun:sqlite";
console.table(new Database(process.env.DB_PATH ?? "miamzy.db").query("SELECT * FROM payments WHERE order_id = ?").all(Number(process.env.ID)))'
```
- 3 lignes identiques `{…}  ← HTTP 201` (même `id` de paiement, même `createdAt`)
- la table `payments` : **une seule ligne** pour cette commande

### 4.2 Une autre clé → un nouveau paiement

```bash
ID2=$(curl -s -X POST $B/restaurants/3/orders -H "Content-Type: application/json" \
  -d '{"userId":42,"items":[{"menuItemId":22,"quantity":1}]}' | grep -o '"id":[0-9]*' | head -1 | cut -d: -f2)
curl -si -X POST $B/orders/$ID2/payments -H "Content-Type: application/json" \
  -H "Idempotency-Key: demo-4-autre-$ID2" -d '{"method":"card"}'
```
- `201 Created` avec un **nouvel** `id` de paiement

### 4.3 Sans clé → refusé avec un message clair

```bash
curl -si -X POST $B/orders/2/payments -H "Content-Type: application/json" -d '{"method":"card"}'
```
- `400 Bad Request`, `"code":"IDEMPOTENCY_KEY_REQUIRED"`, `"detail":"L'en-tête Idempotency-Key est obligatoire pour payer une commande."`

### 4.4 Échec en cours de route : pas de paiement fantôme

```bash
bun test tests/etape-4.test.js -t "Échec en cours de route|Trois envois simultanés"
```
- 2 tests verts : panne simulée → `500`, ni paiement ni clé en base, le nouvel essai réussit ; 3 envois simultanés → 1 seul paiement

---

## Étape 5 — Un profil sans fuite

### 5.1 La table users contient email, phone et le mot de passe haché

```bash
bun -e 'import { Database } from "bun:sqlite";
console.table(new Database(process.env.DB_PATH ?? "miamzy.db").query("PRAGMA table_info(users)").all().map(c => ({ colonne: c.name, type: c.type })))'
```
- colonnes `id`, `first_name`, **`email`**, **`phone`**, **`password_hash`**, `created_at`

### 5.2 La route profil n'en renvoie aucun

```bash
curl -si $B/users/1
```
- `200 OK` ; exactement `{"id":1,"firstName":"…","createdAt":"…"}` : ni `email`, ni `phone`, ni `password_hash`

### 5.3 Aucune autre route ne renvoie un utilisateur complet

```bash
grep -rnE "FROM users" src/
grep -rnE "SELECT \*" src/
bun test tests/etape-5.test.js
```
- 2 requêtes sur `users`, toutes deux avec des colonnes nommées ; les `SELECT *` ne portent que sur `orders` et `order_items`
- 6 tests verts (dont : colonne ajoutée → réponse identique ; aucune des routes ne renvoie e-mail, téléphone ou hash)

---

## Étape 6 — Un compteur à l'entrée

**Redémarrer le serveur juste avant** (Ctrl+C dans le terminal 1, puis `PORT=3100 bun run start`).

### 6.1 Au-delà de la limite → 429, avec le temps à attendre

```bash
bun scripts/boucle-200.js http://127.0.0.1:3100/v1/orders/1
```
- `Décompte par code HTTP : { "200": 100, "429": 100 }`
- `Premier 429 à la requête n° 101`, `Retry-After : <1 à 60> s`, `Content-Type : application/problem+json`, `code: "RATE_LIMITED"`

### 6.2 Un client bloqué ne bloque pas les autres

```bash
curl -s -o /dev/null -w "IP 127.0.0.1 : %{http_code}\n" --interface 127.0.0.1 http://127.0.0.1:3100/v1/orders/1
curl -s -o /dev/null -w "IP 127.0.0.2 : %{http_code}\n" --interface 127.0.0.2 http://127.0.0.1:3100/v1/orders/1
```
- `IP 127.0.0.1 : 429` (le client de la boucle, bloqué) et `IP 127.0.0.2 : 200` (un autre client)
- à lancer dans la même minute que la boucle du 6.1 ; sinon le compteur de 127.0.0.1 est déjà reparti

### 6.3 Une requête rejetée n'atteint jamais la base

```bash
bun test tests/etape-6.test.js -t "n'atteint jamais la base|avant la lecture du corps"
```
- 2 tests verts : aucune requête SQL ni commande créée pour une requête refusée ; JSON malformé → `429` et non `400` (le compteur passe avant tout)

### 6.4 Et sur 3 serveurs ?

```bash
grep -n "Q5 – Sur 3 serveurs" DECISIONS.md
```
- notre réponse dans le journal de décisions (Redis commun ou passerelle Nginx/Caddy ; aujourd'hui un serveur → limite dans l'API)

---

## Étape 7 — Une évolution sans casse

**Si le serveur répond `429`, le redémarrer.**

### 7.1 La création accepte un code promo et le prix en tient compte / sans code, comme avant

```bash
P='"userId":42,"items":[{"menuItemId":174,"quantity":2},{"menuItemId":171,"quantity":1}]'
curl -s -X POST $B/restaurants/18/orders -H "Content-Type: application/json" -d "{$P}"; echo; echo
curl -s -X POST $B/restaurants/18/orders -H "Content-Type: application/json" -d "{$P,\"promoCode\":\"BIENVENUE10\"}"; echo
```
- sans code : `"totalCents":5159`, **les 8 champs d'avant seulement**
- avec code : `"totalCents":4644`, plus `"promoCode":"BIENVENUE10"`, `"subtotalCents":5159`, `"discountCents":515` (ajoutés à la fin)

### 7.2 Aucun champ existant renommé ni supprimé ; code invalide

```bash
curl -s $B/orders/1; echo
curl -s -X POST $B/restaurants/18/orders -H "Content-Type: application/json" -d "{$P,\"promoCode\":\"NOEL2025\"}"; echo
```
- une ancienne commande : toujours les mêmes champs (`id`, `restaurantId`, `userId`, `status`, `items`, `totalCents`, `currency`, `createdAt`)
- code expiré : `422`, `"code":"PROMO_CODE_INVALID"`, `"detail":"Le code promo NOEL2025 a expiré le 2025-12-31T23:59:59Z : retirez-le ou utilisez un autre code."`

### 7.3 Contrat mis à jour, pas de v2

```bash
grep -n "^  version:\|promoCode:" openapi.yaml
grep -n "Q1 – Cassant" DECISIONS.md
```
- `version: 1.2.0` (1.1.0 pour le code promo) et `promoCode` dans le contrat ; la décision « pas de v2, donc pas de `Sunset` » dans le journal

---

## Étape 8 — Le filet de sécurité

### 8.1 Au moins 6 tests, une seule commande

```bash
bun test
```
- `91 pass`, `0 fail`, `Ran 91 tests across 8 files`

### 8.2 Double paiement, liste plafonnée, profil, 404 couverts ; plus que le statut

```bash
grep -n -A9 "### Le filet de sécurité" README.md
```
- le tableau des 6 tests du filet et ce que chacun vérifie au-delà du statut

### 8.3 Si on retire une protection, le test devient rouge

```bash
bun scripts/sabotage.js 1 --detail
bun scripts/sabotage.js
git status --short src/
```
- sabotage 1 : test **VERT** avant, puis la vraie sortie rouge (`(fail) … 1. Même paiement envoyé 3 fois…`, `1 fail`), puis `code restauré`
- les 6 : `6/6 protections gardées…`
- `git status` vide : le code est intact

### 8.4 README et CI

```bash
grep -n "^## " README.md
```
- `## Lancer l'API`, `## Lancer les tests`, … ; la CI : onglet **Actions** du dépôt GitHub (badge vert en haut du README)

---

## Étape 9 (bonus) — Le téléphone du livreur

**Si le serveur répond `429` sur d'autres routes, le redémarrer.**

```bash
bun scripts/livreurs.js http://localhost:3100/v1
```
- `Livreur 1 (normal, 1/s) : 5 envois → {"200":5}` (4 ou 5 envois : **aucun `429`**)
- `Livreur 2 (emballé, 50/s) : … → {"200":20,"429":…}`, premier 429 à l'envoi n° 21
  (un peu plus de 20 × `200` si la minute change pendant les 5 s : la fenêtre fixe repart de zéro)
- `Client : GET /couriers/1/position → 200` avec la dernière position du livreur 1
