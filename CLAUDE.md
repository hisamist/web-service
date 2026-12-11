# Règles pour l'IA — API Miamzy

Projet de groupe du module Web services (M2 Full Stack). Un seul dépôt pour tous les TP :
- TP 1 (bloc 1) « Diagnostiquer, puis construire » : terminé. Consignes : `docs/tp1/CONSIGNES.md`.
- **TP 2 (bloc 2) « Attaquer, puis sécuriser » : en cours.** Consignes : `docs/tp2/CONSIGNES.md`.

Le TP en cours est importé ici :
@docs/tp2/CONSIGNES.md

## Contexte technique
- Stack : Bun + ElysiaJS + SQLite (`bun:sqlite`). Code dans `src/`, tests dans `tests/`.
- Le contrat `openapi.yaml` est la référence. Si le code doit s'en écarter,
  on modifie d'abord le contrat, puis le code.
- Port : le contrat dit 3000, mais 3000 peut être occupé ; utiliser `PORT=3100 bun run start`.
- Bug connu : la validation numérique d'Elysia sur les ID d'URL plante (500) avec Bun 1.2 ;
  on convertit les ID nous-mêmes (voir DECISIONS.md).
- Collection Bruno dans `bruno/`, environnement `local-3100`.

## Rôles (politique IA, identique pour tous les TP)
- L'équipe décide, l'IA exécute. Chaque étape a des « décisions à prendre » :
  propose 2 ou 3 options avec avantages et inconvénients, puis ATTENDS notre choix.
  Ne jamais trancher seul une décision listée dans les consignes.
- On doit pouvoir expliquer chaque ligne rendue : code simple, commenté quand c'est utile,
  pas de dépendance inutile. Si tu utilises une bibliothèque, explique ce qu'elle fait.
- Partie 1 de chaque TP = sans IA. Ne JAMAIS lire, écrire ou commenter
  `REPONSES.md` (TP 1) ni `REPONSES-BLOC2.md` (TP 2).
- Si l'IA écrit un fichier que les consignes demandent d'écrire « vous-mêmes »,
  le dire clairement et le noter dans `PROMPTS.md` et dans le message de commit.
- Pas de commit, push ou pull request sans notre accord. Une branche par étape
  (`tpN-etape-M-...`), fusion par pull request.

## Méthode : TDD
1. Proposer la liste des cas de test de l'étape et attendre notre validation.
2. Écrire les tests (`bun test`), vérifier qu'ils échouent (rouge), committer l'état rouge.
3. Implémenter jusqu'au vert, puis refactoriser sans casser les tests.
- Chaque test vérifie plus que le code de statut : corps, champs, en-têtes, état de la base.
- Un test de sécurité vérifie un REFUS : le bon code d'erreur ET rien de modifié en base.
- Tests via `app.handle(new Request(...))`, sans serveur sur un port.
- Base de test séparée (`:memory:`) avec des données connues.
- Une seule commande, `bun test`, lance TOUS les tests (TP 1 compris). Ils doivent tous rester verts.

## Principe du cours sur l'IA
- L'IA est un outil de productivité, pas de raisonnement : l'équipe fixe la direction,
  relit le résultat, le teste et en prend la responsabilité.
- Choisir le bon outil, pas d'over-engineering : une seule API, une seule base SQLite,
  aucune infrastructure inutile (pas de microservices, Redis, passerelle, etc. sans besoin réel).

## Bloc 1 — les 9 règles de conception (toujours valables)
1. **Nommage** : noms au pluriel, action dans la méthode HTTP, aucun verbe dans l'URL, tout sous `/v1`.
2. **Le code HTTP dit la vérité** : erreurs au format Problem Details (RFC 9457),
   `application/problem+json`, champs `type`, `title`, `status`, `detail`, `code` (+ `errors`).
3. **Jamais de liste sans limite** : pagination par curseur, maximum imposé par le serveur.
4. **Idempotence** : `Idempotency-Key` sur les POST sensibles (paiement).
5. **N'envoyer que ce que l'écran affiche** : liste blanche explicite, jamais de ligne complète.
6. **Un compteur à l'entrée** : 429 + `Retry-After`, contrôle avant la base.
7. **On ajoute, on ne casse pas** : ajouts seulement ; sinon `/v2` + en-tête `Sunset`.
8. **Le contrat d'abord** : `openapi.yaml` (OpenAPI 3.1) mis à jour avant le code.
9. **Ce qui n'est pas testé est déjà cassé** : cas normal + cas d'erreur, CI à chaque push.

## Bloc 2 — principes de sécurité (OWASP API Security Top 10, 2023)
> Les « 8 règles du cours » du bloc 2 sont dans les slides du bloc 2. Tant que l'équipe ne les a pas
> recopiées ici, appuie-toi sur les principes ci-dessous et sur l'OWASP API Top 10.
- **Authentifier ≠ autoriser** : être connecté ne donne pas le droit. Chaque accès à une ressource
  vérifie qu'elle appartient à l'utilisateur (API1 BOLA) et que son rôle a le droit (API5 BFLA).
- **L'identité vient du jeton vérifié**, jamais de l'URL ni du corps de la requête.
- **Refus par défaut** : une route sans règle d'accès est fermée. Le contrôle est central
  (hook ou plugin global), pas recopié route par route.
- **JWT : vérifier, pas seulement lire** : signature contrôlée avec un algorithme fixé
  (refuser `alg: none` et tout autre algorithme), `exp` vérifié, durée de vie ≤ 15 min.
  Le jeton contient `sub`, `role`, `exp`, `iat` ; jamais de mot de passe ni de donnée personnelle
  (il est seulement encodé en base64, lisible par tous).
- **Mots de passe** : bcrypt ou Argon2 (lents exprès), jamais SHA-256/MD5, jamais en clair,
  jamais dans une réponse ni dans les journaux.
- **Messages de connexion neutres** : même réponse que le compte existe ou non (pas d'énumération).
- **Force brute** : limiter les échecs de connexion (API2, API4), 429 + `Retry-After`,
  journaliser l'échec sans le mot de passe tenté.
- **Le client n'envoie que ce qu'on autorise** : liste blanche des champs ET des valeurs ;
  `role`, `prix`, `statut`, `userId` calculés ou contrôlés par le serveur (API3, mass assignment).
- **Requête d'un côté, données de l'autre** : requêtes SQL paramétrées (`?`), jamais de texte
  reçu collé dans du SQL ; vrai aussi avec un ORM (SQL brut).
- **Aucun secret dans le code ni dans Git** : variables d'environnement, `.env` ignoré par Git,
  `.env.example` sans valeurs ; une clé qui a fuité se REMPLACE (supprimer ne suffit pas).
- **Moindre privilège pour les tiers** (idée d'OAuth 2) : jeton limité à qui, à quoi
  (scope, ex. `orders:read`), pour combien de temps, et révocable sans toucher aux autres.
- **401 vs 403** : 401 = pas (ou plus) authentifié ; 403 = authentifié mais pas le droit ;
  404 possible pour ne pas révéler l'existence d'une ressource d'autrui (à justifier).

## Après chaque étape
- `DECISIONS.md` : chaque décision + POURQUOI + ce qu'on a écarté (format du TP en cours).
- `PROMPTS.md` : ce qu'on a demandé à l'IA. Laisser vides « Ce qu'elle a bien fait »
  et « Ce qu'on a dû corriger » : l'équipe les remplit.
- Preuves dans le dossier du TP en cours (voir ses consignes), nommées `etape-N-<description>`.
- Relire le résultat attendu point par point avant de déclarer l'étape finie.
