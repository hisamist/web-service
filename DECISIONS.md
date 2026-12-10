# Journal de décisions — Groupe : ..............

Langage et framework choisis : JavaScript, ElysiaJS (sur le runtime Bun)
Base de données choisie : SQLite (via `bun:sqlite`, intégré à Bun)

## Pourquoi cette stack pour une API de cette taille ?

**ElysiaJS**, parce qu'il est rapide, léger, et qu'il intègre déjà les fonctionnalités dont le TP a besoin :

| Raison | Ce que ça apporte au TP |
|--------|-------------------------|
| **Validation intégrée** (schémas `t.Object`, `t.Number`…) sur le corps, les paramètres et la query | Un panier vide ou un `id` invalide est rejeté avant d'atteindre notre code : c'est la base de l'étape 2. |
| **Hooks de cycle de vie** (`onRequest`, `beforeHandle`, `onError`) | `onRequest` passe avant la lecture du corps et l'accès à la base : on y place le rate limiting (étape 6). `onError` centralise le format unique des erreurs (étape 2). |
| **Plugin OpenAPI / Swagger officiel** | Les schémas de validation génèrent une documentation qu'on peut comparer à notre contrat `openapi.yaml`. |
| **Léger** : peu de dépendances, pas de couche de compilation | Moins de code à comprendre et à expliquer à la démo. |
| **Rapide** : tourne sur Bun, conçu pour la performance | Démarrage instantané, et une boucle de 200 requêtes (étape 6) s'exécute en quelques secondes. |
| **Même langage que nos analyses** de la partie 1 (JavaScript) | On réutilise ce qu'on a déjà écrit (DTO, idempotence, pagination). |

**Bun**, parce qu'il fournit tout le reste sans outil supplémentaire :
- **SQLite intégré** (`bun:sqlite`) : pas de module natif à compiler sous Windows.
- **Lanceur de tests intégré** (`bun test`) : les tests se lancent en une seule commande (étape 8).

**SQLite**, parce que la base tient dans un seul fichier : rien à installer ni à héberger, et c'est largement suffisant pour 20 restaurants et 5 000 commandes.

**Limites qu'on assume :**
- Elysia et Bun sont plus récents qu'Express et Node : la communauté est plus petite, et on trouve moins d'exemples en ligne.
- SQLite gère mal beaucoup d'écritures simultanées, et le fichier ne se partage pas entre plusieurs serveurs. Ce n'est pas un problème pour le TP, mais ça compte pour la question des 3 serveurs (étape 6).

## Ressources et routes pour les 5 besoins

4 ressources : `restaurants`, `orders`, `payments`, `users`. Toutes les routes sont sous `/v1`, sans verbe dans l'URL. Le détail complet est dans [`openapi.yaml`](openapi.yaml).

| Besoin | Route | Quand tout va bien | Quand ça se passe mal |
|--------|-------|--------------------|-----------------------|
| Lister les commandes | `GET /v1/orders?limit=&cursor=` | `200` : une page de commandes (20 par défaut, 100 au maximum) et un `nextCursor` | `400` limit ou cursor invalide · `429` trop de requêtes |
| Consulter une commande | `GET /v1/orders/{orderId}` | `200` : la commande avec ses plats | `400` id invalide · `404` commande inexistante · `429` |
| Créer une commande | `POST /v1/restaurants/{restaurantId}/orders` | `201` : la commande créée, avec l'en-tête `Location` | `400` id invalide ou JSON illisible · `404` restaurant inexistant · `415` corps non JSON · `422` champ manquant, panier vide, quantité invalide, utilisateur ou plat inconnu · `429` |
| Payer une commande | `POST /v1/orders/{orderId}/payments` + en-tête `Idempotency-Key` | `201` : le paiement ; même clé renvoyée = même réponse, aucun nouveau débit | `400` id invalide, clé absente ou JSON illisible · `404` commande inexistante · `409` déjà payée · `415` corps non JSON · `422` `method` invalide, ou clé réutilisée pour une autre requête · `429` |
| Consulter un profil | `GET /v1/users/{userId}` | `200` : `id`, `firstName`, `createdAt` uniquement | `400` id invalide · `404` utilisateur inexistant · `429` |

Pour toutes les routes : `404` route inconnue · `405` méthode non prévue (avec l'en-tête `Allow`) · `500` erreur imprévue.

Toutes les erreurs ont la même forme, Problem Details (RFC 9457), avec `Content-Type: application/problem+json` (choisi à l'étape 2 ; à l'étape 0, c'était `{ error: { code, message } }`) :

```json
{
  "type": "/problems/order-not-found",
  "title": "Commande introuvable",
  "status": 404,
  "detail": "La commande 999999 n'existe pas.",
  "code": "ORDER_NOT_FOUND"
}
```

## Journal par étape

| Étape | Ce qu'on a décidé | Pourquoi | Ce qu'on a écarté |
|-------|-------------------|----------|-------------------|
| 0 | Stack : JS + ElysiaJS + SQLite. Contrat OpenAPI 3.1 (`openapi.yaml`) commité avant le code. 4 ressources : `restaurants`, `orders`, `payments`, `users`, 5 routes sous `/v1`. Prix en **centimes entiers + devise** (`totalCents`, `currency`), dates en **ISO 8601 UTC**. Une forme d'erreur unique `{ error: { code, message, details? } }`. | Pour 5 routes, un seul serveur et une base dans un fichier suffisent : rien à installer ni à héberger. Les centimes évitent les erreurs d'arrondi et l'ambiguïté euros/centimes (cas 8). L'ISO 8601 évite « Invalid Date » et les fuseaux ambigus. Un `code` stable permet au client de réagir sans lire le message. | Express (mature, mais validation et doc à ajouter avec des bibliothèques en plus). PostgreSQL / Supabase (un serveur à installer, inutile à cette taille). Microservices, Docker, Kubernetes (la Lamborghini). Prix décimaux en euros (arrondis flottants). Timestamps Unix (illisibles, piège du cas 8). |
| 1 | **D1 – Seed** : script JS avec un générateur pseudo-aléatoire à **graine fixe**, toutes les insertions dans **une seule transaction** (≥ 20 restaurants, 5 000 commandes). | Un seed fixe garde les mêmes ID et les mêmes totaux à chaque exécution : les preuves et la démo restent valables. La transaction rend le seed rapide et atomique. | `Math.random()` sans graine : les ID et les totaux changent à chaque seed, les captures ne correspondent plus. SQL pur (`WITH RECURSIVE`) : difficile à lire, et des totaux cohérents avec les lignes de commande sont pénibles à produire. |
| 1 | **D2 – Paiement** : paiement simple à l'étape 1 (en-tête `Idempotency-Key` exigé, commande déjà payée → `409`). Le rejeu avec la même clé (même réponse, aucun nouveau débit) est fait à l'étape 4. | L'étape 4 garde son propre cycle rouge→vert et sa propre preuve. | Idempotence complète dès l'étape 1 : elle absorbe l'étape 4 et alourdit l'étape 1. |
| 1 | **D3 – Structure du code** : `src/app.js` exporte `createApp(db)`, et `src/index.js` ouvre la vraie base puis démarre le serveur. | `createApp(db)` permet de tester avec une base en mémoire via `app.handle()`, sans serveur sur un port. | Un seul fichier `index.js` : les tests devraient lancer un serveur et utiliser la vraie base. |
| 1 | **IDs d'URL convertis à la main** (`parseId` : entier ≥ 1, sinon `400 INVALID_ID`), sans `t.Numeric` d'Elysia sur `params`. | Avec Bun 1.2, le routeur natif fournit un objet `params` figé : la conversion d'Elysia essaie de le modifier et la requête plante en `500` (constaté avec curl sur le vrai serveur ; `app.handle()` dans les tests ne passe pas par ce routeur). | Mettre à jour Bun sur toutes les machines du groupe : la correction dépendrait de l'environnement de chacun. |
| 1 | **D4 – Base de test** : SQLite `:memory:`, recréée avant chaque test avec des données connues. | Rapide, repart de zéro à chaque test, rien sur le disque. | Un fichier `test.db` dédié : plus lent, et il faut le nettoyer entre les tests. |
| 2 | **Format d'erreur** : Problem Details (RFC 9457), `Content-Type: application/problem+json`, champs `type`, `title`, `status`, `detail`, `code` (+ `errors` pour la validation). Le contrat est modifié d'abord. | Règle 2 du cours : une forme standard, unique pour toutes les erreurs ; `code` reste stable pour le code client. | Garder `{ error: { code, message } }` de l'étape 0 : format maison, non standard. |
| 2 | **Q1 – `type`** : chemin relatif par erreur, `/problems/order-not-found`. | Avec `about:blank`, la RFC impose que `title` soit le texte HTTP standard (« Not Found ») : on veut un `title` en français. Un chemin relatif évite d'inventer un nom de domaine. | `about:blank` (titre imposé en anglais). URI absolue `https://…` (domaine à inventer, lien qui ne mène nulle part). |
| 2 | **Q2 – 400 ou 422** : `400` = requête illisible (JSON malformé, identifiant ou paramètre invalide, en-tête obligatoire absent) ; `422` = requête lisible mais qui ne respecte pas les règles (panier vide, quantité hors de 1 à 50, champ manquant, `method` invalide). | Le client sait si le problème est la forme (il doit corriger sa requête technique) ou le contenu (il doit corriger les données de l'utilisateur). Règle déjà posée par le contrat. | Tout en `400` : on ne distingue plus « je n'ai pas pu lire » de « j'ai lu, mais c'est faux ». |
| 2 | **Q3 – Objet cité dans le corps inexistant** (`userId`, `menuItemId`) → `422` (`USER_NOT_FOUND`, `MENU_ITEM_NOT_FOUND`). Le restaurant de l'URL inexistant reste en `404`. Contrat modifié. | Le `404` désigne la ressource de l'URL ; ici l'URL existe, c'est le corps qui est faux. | `404` (contrat de l'étape 0) : laisserait croire que la route n'existe pas. |
| 2 | **Q4 – Détail de validation** : `errors: [{ field, detail }]`. | Nom proposé par le cours (« ex. `code`, `errors` ») ; `detail` reprend le vocabulaire de Problem Details. | `details: [{ field, issue }]` de l'étape 0. |
| 2 | **Q5 – Mauvaise méthode** sur une route existante → `405` avec l'en-tête `Allow` (ex. `DELETE /v1/orders/1` → `Allow: GET`). | Règle 2 : le code dit la vérité ; la ressource existe, c'est la méthode qui est refusée. `Allow` dit au client quoi utiliser. | `404` par défaut d'Elysia : faux, la ressource existe. |
| 2 | **Q6 – Corps non JSON** sur un POST (création de commande et paiement) → `415`. | Le code exact pour un format de corps non pris en charge : le client sait qu'il doit envoyer `Content-Type: application/json`. | Le traiter comme un JSON illisible (`400`) : message moins précis. |
| 2 | **Q7 – Liste des échecs par route** validée (voir le tableau « Ressources et routes » et `openapi.yaml`). Pour toutes les routes : `404` route inconnue, `405` méthode, `500` erreur imprévue sans détail interne. | Chaque échec possible a un code et un `code` stable, décidés avant le code. | — |
| 2 | **Q9 – Ordre des vérifications** : d'abord la forme de la requête, puis l'existence, puis l'état. ID d'URL (`400`) → `Content-Type` (`415`) → JSON lisible (`400`) → en-tête obligatoire (`400`) → règles du corps (`422`) → existence (`404`, puis `422` pour un objet cité dans le corps) → état (`409`). | Une requête invalide ne lit jamais la base. Le client corrige d'abord sa requête, puis apprend si la ressource existe. | Vérifier l'existence d'abord (`404`) : la base serait lue même pour une requête invalide. |
| 2 | **Q10 – Nom du champ en erreur** dans `errors` : notation JavaScript, `items[0].quantity`. | Plus lisible pour le front, qui peut afficher l'erreur à côté du bon champ. | JSON Pointer `/items/0/quantity` : standard, mais moins lisible. |
| 2 | **Mise en œuvre** : une seule fonction `problem()` (`src/problems.js`) fabrique toutes les erreurs ; un `onError` global gère route inconnue (`404`), mauvaise méthode (`405` + `Allow`, calculé depuis les routes déclarées) et erreur imprévue (`500`, détail seulement dans les logs). Les POST lisent eux-mêmes leur corps (`parse: "none"`) et le valident avec de petites fonctions écrites à la main, sans les schémas `t.Object` d'Elysia. | Elysia valide le corps **avant** d'appeler la route : impossible alors de vérifier l'identifiant d'URL et l'en-tête avant les règles du corps (ordre Q9), et ses messages d'erreur sont en anglais avec des chemins `/items/0/quantity` (Q10). À la main, l'ordre se lit de haut en bas dans chaque route. | Garder les schémas Elysia et convertir ses erreurs dans `onError` : l'ordre Q9 ne serait pas respecté. |
| 2 | **D5 – Nom du curseur** : on garde `nextCursor`. | Cohérent avec les autres champs en camelCase (`totalCents`, `createdAt`, `firstName`). | `next_cursor` (convention du cours) : mélangerait deux styles de nommage dans la même réponse. |
| 2 | **Q8 – Branche** : `etape-2-erreurs` créée depuis `etape-1-cinq-routes` ; l'étape 1 sera fusionnée avant d'ouvrir la pull request de l'étape 2. | Avancer sur l'étape 2 sans attendre la fusion de l'étape 1. | Attendre la fusion de l'étape 1 pour partir de `main`. |
| 3 | *(proposé à l'étape 0, à confirmer)* Pagination par **curseur** : défaut 20, maximum 100, une `limit` plus grande est **plafonnée**. | Un curseur reste rapide quel que soit le volume (5 000 ou 5 millions), alors qu'`OFFSET` relit toutes les lignes sautées. | Numéro de page / `OFFSET`. Refuser une `limit` trop grande (plafonner est plus simple pour le client). |
| 4 | *(proposé à l'étape 0, à confirmer)* Clé d'idempotence générée par le **client**, dans l'en-tête `Idempotency-Key`, obligatoire. | | |
