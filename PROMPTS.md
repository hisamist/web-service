# Journal de prompts — Groupe : ..............

## Étape 0

**Ce qu'on a demandé à l'IA :**
> Écrire le contrat OpenAPI des 5 routes de Miamzy, avec notre stack JS + ElysiaJS + SQLite, et remplir la ligne 0 du journal de décisions.

**Ce qu'elle a bien fait :**

**Ce qu'on a dû corriger, et pourquoi :**

## Étape 1

**Ce qu'on a demandé à l'IA :**
> Proposer les options pour les décisions de l'étape 1 (seed, périmètre du paiement, structure du code, base de test) et la liste des cas de test. Après notre choix (D1 à D4 : A) et notre validation des cas 1 à 7 plus le cas 8 (prix envoyé par le client ignoré), écrire les décisions dans DECISIONS.md, puis écrire les tests en TDD et montrer qu'ils échouent.

**Ce qu'elle a bien fait :**

**Ce qu'on a dû corriger, et pourquoi :**

## Étape 2

**Ce qu'on a demandé à l'IA :**
> Nous poser les questions à trancher pour les erreurs (Q1 à Q10, D5), puis, après nos choix : modifier d'abord `openapi.yaml` (Problem Details, 422 pour un objet cité dans le corps, 405, 415), écrire les décisions dans DECISIONS.md, proposer la liste des tests, et après notre validation des 26 cas, les écrire en TDD et montrer qu'ils échouent.

**Ce qu'elle a bien fait :**

**Ce qu'on a dû corriger, et pourquoi :**

## Étape 3

**Ce qu'on a demandé à l'IA :**
> Nous poser les questions à trancher pour la pagination (Q1 à Q7). Après notre accord sur ses recommandations (20 par défaut, maximum 50, curseur opaque, `limit` plafonnée et signalée, `ORDER BY id DESC`, preuve par espion SQL + `EXPLAIN QUERY PLAN`) : modifier d'abord `openapi.yaml`, écrire les décisions dans DECISIONS.md, proposer la liste des tests, puis, après validation des 8 cas, les écrire en TDD et montrer qu'ils échouent.

**Ce qu'elle a bien fait :**

**Ce qu'on a dû corriger, et pourquoi :**

## Étape 4

**Ce qu'on a demandé à l'IA :**
> Nous poser les questions à trancher pour l'idempotence du paiement (Q1 à Q8). Après notre accord sur ses recommandations (clé générée par le client, table `idempotency_keys` dans la même transaction que le paiement, conservation 24 h, empreinte commande + corps, réponse strictement identique, seuls les succès mémorisés, clé de 1 à 255 caractères) : préciser `openapi.yaml`, écrire les décisions dans DECISIONS.md, proposer la liste des tests, puis, après validation des 12 cas, les écrire en TDD et montrer qu'ils échouent.

**Ce qu'elle a bien fait :**

**Ce qu'on a dû corriger, et pourquoi :**

## Étape 5

**Ce qu'on a demandé à l'IA :**
> Nous poser les questions à trancher pour le profil sans fuite (Q1 à Q5). Après notre accord sur ses recommandations (profil = id, firstName, createdAt ; double barrière SELECT nommé + liste blanche, prouvée par un test qui ajoute une colonne ; recherche dans le code + tests automatiques ; un hash bcrypt différent par utilisateur dans le seed ; preuve texte + capture), écrire les décisions dans DECISIONS.md, proposer la liste des tests, puis, après validation des 6 cas, les écrire en TDD et montrer lesquels échouent.

**Ce qu'elle a bien fait :**

**Ce qu'on a dû corriger, et pourquoi :**

## Étape 6

**Ce qu'on a demandé à l'IA :**
> Nous poser les questions à trancher pour la limitation de débit (Q1 à Q7). Nous avons choisi : IP, 100 requêtes/minute, fenêtre fixe, contrôle global avant la base, compteur en mémoire, 429 + Retry-After + en-têtes RateLimit-*, options réglables pour les tests. Pour les 3 serveurs, nous avons dicté notre réponse : compteur commun dans Redis, ou limite à l'entrée dans une passerelle Nginx/Caddy ; aujourd'hui un seul serveur, donc limite dans l'API. Mettre à jour le contrat et DECISIONS.md, puis écrire les 8 tests validés et montrer qu'ils échouent.

**Ce qu'elle a bien fait :**

**Ce qu'on a dû corriger, et pourquoi :**

## Étape 7

**Ce qu'on a demandé à l'IA :**
> Nous poser les questions à trancher pour les codes promo (Q1 à Q7). Nous avons choisi : pas de v2 (ajouts seulement, donc pas de Sunset), totalCents = montant à payer + subtotalCents / discountCents, table promo_codes (pourcentage ou montant, dates de validité, arrondi vers le bas, total ≥ 0), 422 PROMO_CODE_INVALID, seulement les dates comme limite, nouveaux champs absents sans code, réduction visible dans le détail. Mettre à jour le contrat et DECISIONS.md, puis écrire les 12 tests validés et montrer qu'ils échouent.

**Ce qu'elle a bien fait :**

**Ce qu'on a dû corriger, et pourquoi :**

## Étape 8

**Ce qu'on a demandé à l'IA :**
> Nous poser les questions à trancher pour le filet de sécurité (Q1 à Q5). Nous avons choisi : désigner 6 tests existants (double paiement, liste plafonnée, profil sans fuite, 404, limite de débit, sans code promo), un script qui sabote chacune des 6 protections et vérifie que le test devient rouge, une capture à la main du double paiement saboté, une CI GitHub Actions avec Bun 1.2.23 figé et un badge, et un README complet.

**Ce qu'elle a bien fait :**

**Ce qu'on a dû corriger, et pourquoi :**

## Étape 9 (bonus)

**Ce qu'on a demandé à l'IA :**
> Nous poser les questions à trancher pour la position des livreurs (Q1 à Q6). Nous avons choisi : PUT /v1/couriers/{id}/position (remplacer) + GET, seulement la dernière position, 20 positions par minute et par livreur, compter par livreur et non par IP sur cette route (limite connue : pas d'authentification), table couriers, 200 à chaque PUT, et un script de démo écrit par l'IA. Mettre à jour le contrat et DECISIONS.md, puis écrire les 11 tests validés et montrer qu'ils échouent.

**Ce qu'elle a bien fait :**

**Ce qu'on a dû corriger, et pourquoi :**
