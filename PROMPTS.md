# Journal de prompts — Groupe : ..............

> Les rubriques « Ce qu'elle a bien fait » et « Ce qu'on a dû corriger » reprennent l'historique de nos
> échanges avec l'IA (Claude Code). Brouillon rédigé à partir de cet historique : **à relire, corriger et
> compléter par l'équipe** (c'est notre avis qui compte, pas celui de l'IA sur elle-même).

## Étape 0

**Ce qu'on a demandé à l'IA :**
> Écrire le contrat OpenAPI des 5 routes de Miamzy, avec notre stack JS + ElysiaJS + SQLite, et remplir la ligne 0 du journal de décisions.

**Ce qu'elle a bien fait :**
- Un contrat OpenAPI 3.1 qui décrit chaque route, ses entrées, ses sorties et ses erreurs, avec les prix en centimes et les dates en ISO 8601 UTC.
- Le contrat a été commité avant tout code (design-first, règle 8).

**Ce qu'on a dû corriger, et pourquoi :**
- *(à compléter par l'équipe)*

## Étape 1

**Ce qu'on a demandé à l'IA :**
> Proposer les options pour les décisions de l'étape 1 (seed, périmètre du paiement, structure du code, base de test) et la liste des cas de test. Après notre choix (D1 à D4 : A) et notre validation des cas 1 à 7 plus le cas 8 (prix envoyé par le client ignoré), écrire les décisions dans DECISIONS.md, puis écrire les tests en TDD et montrer qu'ils échouent.

**Ce qu'elle a bien fait :**
- Les 5 routes sous `/v1`, sans verbe dans les URL, et `201` pour la création.
- Un seed à graine fixe (20 restaurants, 5 000 commandes) : mêmes ID et mêmes totaux à chaque exécution.
- Des tests qui vérifient aussi le corps et l'état de la base, avec une base `:memory:`.

**Ce qu'on a dû corriger, et pourquoi :**
- Au début, l'IA a écrit du code directement, sans passer par nos décisions ni par le TDD. Nous ne l'avons pas gardé : nous avons écrit `CLAUDE.md` (rôles, TDD, une branche par étape) et tout repris dans cet ordre, pour pouvoir expliquer chaque ligne.
- Nous avons ajouté nous-mêmes le cas de test 8 (un prix envoyé par le client est ignoré) : l'IA ne l'avait pas proposé.
- La validation numérique d'Elysia sur les ID d'URL plantait (500) avec Bun 1.2 : nous convertissons les ID nous-mêmes (`parseId`).
- Le port 3000 était déjà pris sur notre machine : nous lançons l'API avec `PORT=3100`.

## Étape 2

**Ce qu'on a demandé à l'IA :**
> Nous poser les questions à trancher pour les erreurs (Q1 à Q10, D5), puis, après nos choix : modifier d'abord `openapi.yaml` (Problem Details, 422 pour un objet cité dans le corps, 405, 415), écrire les décisions dans DECISIONS.md, proposer la liste des tests, et après notre validation des 26 cas, les écrire en TDD et montrer qu'ils échouent.

**Ce qu'elle a bien fait :**
- Une forme d'erreur unique (Problem Details, `application/problem+json`), y compris pour les erreurs des routes de l'étape 1.
- Un gestionnaire d'erreurs global : le JSON malformé donne `400`, jamais `500`.
- 26 tests, dont un qui compare la forme de 3 erreurs différentes.

**Ce qu'on a dû corriger, et pourquoi :**
- Nous avons tranché l'ordre des contrôles (Q9 : la forme, puis l'existence, puis l'état) et le nom des champs en erreur (Q10 : `items[0].quantity`, plus lisible pour le front).
- Une de nos captures Bruno « 400 » montrait en fait un `404` : l'IA l'a signalé, et nous ne l'avons pas utilisée comme preuve du 400.
- La pull request montrait plus de 1 000 fichiers modifiés : notre `main` local était en retard (pas de `.gitignore`). Nous avons mis `main` à jour et rebasé la branche.

## Étape 3

**Ce qu'on a demandé à l'IA :**
> Nous poser les questions à trancher pour la pagination (Q1 à Q7). Après notre accord sur ses recommandations (20 par défaut, maximum 50, curseur opaque, `limit` plafonnée et signalée, `ORDER BY id DESC`, preuve par espion SQL + `EXPLAIN QUERY PLAN`) : modifier d'abord `openapi.yaml`, écrire les décisions dans DECISIONS.md, proposer la liste des tests, puis, après validation des 8 cas, les écrire en TDD et montrer qu'ils échouent.

**Ce qu'elle a bien fait :**
- `LIMIT` dans le SQL (51 lignes lues au plus), prouvé par un espion sur la base et par `EXPLAIN QUERY PLAN`.
- La requête SQL exacte copiée dans DECISIONS.md, comme demandé.

**Ce qu'on a dû corriger, et pourquoi :**
- Notre capture Bruno demandait `limit=1000000`, pas `100000` : nous l'avons renommée pour dire ce qu'elle montre vraiment, et gardé la preuve texte à 100 000.
- En lançant le seed pour une preuve, l'IA a supprimé et recréé notre `miamzy.db` pendant que notre serveur tournait. Depuis, toutes ses preuves utilisent une base séparée (`DB_PATH`) et un autre port.

## Étape 4

**Ce qu'on a demandé à l'IA :**
> Nous poser les questions à trancher pour l'idempotence du paiement (Q1 à Q8). Après notre accord sur ses recommandations (clé générée par le client, table `idempotency_keys` dans la même transaction que le paiement, conservation 24 h, empreinte commande + corps, réponse strictement identique, seuls les succès mémorisés, clé de 1 à 255 caractères) : préciser `openapi.yaml`, écrire les décisions dans DECISIONS.md, proposer la liste des tests, puis, après validation des 12 cas, les écrire en TDD et montrer qu'ils échouent.

**Ce qu'elle a bien fait :**
- La clé, le paiement et le statut de la commande dans une seule transaction, sans `await` : pas de paiement fantôme, ni de doublon en cas d'envois simultanés.
- Un test qui simule une panne en cours de paiement (trigger SQL), et un test avec 3 envois simultanés.
- Les 3 réponses rejouées sont identiques à l'octet près.

**Ce qu'on a dû corriger, et pourquoi :**
- Notre première preuve Bruno montrait un `409` au 2ᵉ envoi au lieu de la même réponse : la requête utilisait `{{$randomUUID}}`, donc une nouvelle clé à chaque envoi. L'IA l'a repéré. Nous avons gardé cette capture sous un nom qui dit ce qu'elle prouve (nouvelle clé sur commande payée → 409).

## Étape 5

**Ce qu'on a demandé à l'IA :**
> Nous poser les questions à trancher pour le profil sans fuite (Q1 à Q5). Après notre accord sur ses recommandations (profil = id, firstName, createdAt ; double barrière SELECT nommé + liste blanche, prouvée par un test qui ajoute une colonne ; recherche dans le code + tests automatiques ; un hash bcrypt différent par utilisateur dans le seed ; preuve texte + capture), écrire les décisions dans DECISIONS.md, proposer la liste des tests, puis, après validation des 6 cas, les écrire en TDD et montrer lesquels échouent.

**Ce qu'elle a bien fait :**
- Une double barrière (`SELECT` qui nomme ses colonnes + liste blanche), et un test qui ajoute une colonne pour prouver qu'elle ne fuit pas.
- La recherche dans le code (`grep`) copiée dans DECISIONS.md, et refaite automatiquement par un test.

**Ce qu'on a dû corriger, et pourquoi :**
- Le premier test 4 écrit par l'IA échouait à tort : son expression régulière débordait d'une requête SQL sur la suivante. Il a été corrigé avant le commit.
- Le seed donnait le même hash aux 200 utilisateurs : un hash différent par utilisateur maintenant.
- La branche de l'étape 5 avait été créée avant la fusion de l'étape 4 : nous l'avons rebasée sur `main`.

## Étape 6

**Ce qu'on a demandé à l'IA :**
> Nous poser les questions à trancher pour la limitation de débit (Q1 à Q7). Nous avons choisi : IP, 100 requêtes/minute, fenêtre fixe, contrôle global avant la base, compteur en mémoire, 429 + Retry-After + en-têtes RateLimit-*, options réglables pour les tests. Pour les 3 serveurs, nous avons dicté notre réponse : compteur commun dans Redis, ou limite à l'entrée dans une passerelle Nginx/Caddy ; aujourd'hui un seul serveur, donc limite dans l'API. Mettre à jour le contrat et DECISIONS.md, puis écrire les 8 tests validés et montrer qu'ils échouent.
>
> Ensuite : ajouter à DECISIONS.md notre décision de ne pas utiliser `elysia-rate-limit` ; relire et lancer notre boucle de 200 requêtes ; ajouter un commentaire qui dit qu'elle a été écrite avec l'aide de l'IA.

**Ce qu'elle a bien fait :**
- Le compteur dans un hook `onRequest`, avant le routage, le JSON et la base, avec un test qui le prouve (aucune requête SQL quand c'est refusé).
- Des tests rapides grâce à une fausse horloge (pas besoin d'attendre une minute).
- Elle nous a rappelé que la consigne demandait d'écrire nous-mêmes la boucle de 200 requêtes, au lieu de l'écrire à notre place.

**Ce qu'on a dû corriger, et pourquoi :**
- La réponse sur les 3 serveurs et le refus de `elysia-rate-limit` sont nos décisions : nous les avons dictées, puis l'IA les a mises dans DECISIONS.md.
- Le test 5 de l'IA échouait à tort : l'espion comptait sa propre requête de comptage. Corrigé dans le test, pas dans le code.
- La limite a fait échouer les tests de l'étape 3, qui envoient plus de 100 requêtes avec la même app : ils créent maintenant leur app sans limite.
- Nous avons d'abord collé un limiteur côté serveur au lieu d'une boucle côté client : l'IA a expliqué la différence, puis nous avons écrit la boucle (`scripts/boucle-200.js`, avec l'aide de l'IA).

## Étape 7

**Ce qu'on a demandé à l'IA :**
> Nous poser les questions à trancher pour les codes promo (Q1 à Q7). Nous avons choisi : pas de v2 (ajouts seulement, donc pas de Sunset), totalCents = montant à payer + subtotalCents / discountCents, table promo_codes (pourcentage ou montant, dates de validité, arrondi vers le bas, total ≥ 0), 422 PROMO_CODE_INVALID, seulement les dates comme limite, nouveaux champs absents sans code, réduction visible dans le détail. Mettre à jour le contrat et DECISIONS.md, puis écrire les 12 tests validés et montrer qu'ils échouent.
>
> Ensuite : nous donner de bons exemples pour tester avec Bruno.

**Ce qu'elle a bien fait :**
- Aucune v2 : que des ajouts, et des tests qui vérifient qu'une commande sans code a exactement les 8 champs d'avant.
- Les anciennes bases (comme notre `miamzy.db`) sont mises à jour automatiquement au démarrage (`ALTER TABLE`), sans perdre de données.

**Ce qu'on a dû corriger, et pourquoi :**
- Notre exemple de test utilisait les plats du restaurant 18 avec l'URL du restaurant 3 : il fallait viser `/restaurants/18/orders`.
- Bruno avait enregistré une URL modifiée avec l'ancien corps dans la collection : nous avons annulé cette modification pour ne pas committer une requête qui échoue.

## Étape 8

**Ce qu'on a demandé à l'IA :**
> Nous poser les questions à trancher pour le filet de sécurité (Q1 à Q5). Nous avons choisi : désigner 6 tests existants (double paiement, liste plafonnée, profil sans fuite, 404, limite de débit, sans code promo), un script qui sabote chacune des 6 protections et vérifie que le test devient rouge, une capture à la main du double paiement saboté, une CI GitHub Actions avec Bun 1.2.23 figé et un badge, et un README complet.
>
> Ensuite : ajouter une option `--detail` au script pour montrer la vraie sortie rouge de `bun test`.

**Ce qu'elle a bien fait :**
- Le script de sabotage vérifie d'abord que le test est vert, puis rouge, et restaure toujours le code : 6/6.
- La CI a été verte dès son premier lancement.

**Ce qu'on a dû corriger, et pourquoi :**
- Le résumé du script (« test ROUGE ✔ ») ne montrait pas l'échec réel demandé par la consigne : nous avons demandé l'option `--detail`.
- Une ligne du README attribuait au test de la liste une vérification qu'il ne fait pas (`nextCursor`) : corrigée avant le commit.

## Étape 9 (bonus)

**Ce qu'on a demandé à l'IA :**
> Nous poser les questions à trancher pour la position des livreurs (Q1 à Q6). Nous avons choisi : PUT /v1/couriers/{id}/position (remplacer) + GET, seulement la dernière position, 20 positions par minute et par livreur, compter par livreur et non par IP sur cette route (limite connue : pas d'authentification), table couriers, 200 à chaque PUT, et un script de démo écrit par l'IA. Mettre à jour le contrat et DECISIONS.md, puis écrire les 11 tests validés et montrer qu'ils échouent.
>
> Ensuite : compléter ce journal à partir de l'historique de nos échanges.

**Ce qu'elle a bien fait :**
- Elle a repéré que la limite par IP de l'étape 6 aurait bloqué tous les livreurs derrière une même IP, et proposé de compter par livreur sur cette route.
- La démo à deux livreurs (même IP) : le livreur normal reçoit 5 × `200`, le livreur emballé 20 × `200` puis des `429`.

**Ce qu'on a dû corriger, et pourquoi :**
- Une modification automatique du README a abîmé des apostrophes : corrigée avant le commit.
- Limites connues, à expliquer à la démo : sans authentification, le `courierId` est déclaré par le client (fausses positions possibles, changement d'ID pour contourner la limite).

## Refactoring (après l'étape 9)

**Ce qu'on a demandé à l'IA :**
> Peux-tu refactoriser le code ? (L'IA a proposé 3 options ; nous avons choisi A : seulement des petits refactorings sûrs, sans découper `app.js`, le jour du rendu.)

**Ce qu'elle a bien fait :**

**Ce qu'on a dû corriger, et pourquoi :**
