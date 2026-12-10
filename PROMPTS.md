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
