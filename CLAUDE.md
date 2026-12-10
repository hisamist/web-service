# Règles pour l'IA — API Miamzy

## Contexte
- TP « Diagnostiquer, puis construire » (Web services, M2 Full Stack, chapitre 1), Partie 2.
- Rendu le 10 décembre : lien du dépôt Git + démo (3 résultats attendus tirés au sort,
  montrés en direct et expliqués par l'équipe).
- Stack : Bun + ElysiaJS + SQLite (`bun:sqlite`).
- Le contrat `openapi.yaml` est la référence. Si le code doit s'en écarter,
  on modifie d'abord le contrat, puis le code.
- Port : le contrat dit 3000, mais 3000 peut être occupé sur la machine ;
  utiliser `PORT=3100 bun run start` si besoin.
- Bug connu : la validation numérique d'Elysia sur les ID d'URL plante (500) avec Bun 1.2 ;
  on convertit les ID nous-mêmes (voir DECISIONS.md).

## Rôles (politique IA du TP)
- L'équipe décide, l'IA exécute. Chaque étape a des « décisions à prendre » :
  propose 2 ou 3 options avec leurs avantages et inconvénients, puis ATTENDS notre choix.
  Ne jamais trancher seul une décision listée plus bas.
- On doit pouvoir expliquer chaque ligne rendue : code simple, commenté quand c'est utile,
  pas de dépendance inutile. Si tu utilises une bibliothèque, explique ce qu'elle fait.
- Ne JAMAIS lire, écrire ou commenter le contenu de `REPONSES.md`
  (Partie 1, faite sans IA).
- Pas de commit, push ou pull request sans notre accord. Une branche par étape
  (`etape-N-...`), fusion par pull request.

## Méthode : TDD
1. Proposer la liste des cas de test de l'étape et attendre notre validation.
2. Écrire les tests (`bun test`), vérifier qu'ils échouent (rouge), committer l'état rouge.
3. Implémenter jusqu'au vert, puis refactoriser sans casser les tests.
- Chaque test vérifie plus que le code de statut : corps, champs, en-têtes, état de la base.
- Tests via `app.handle(new Request(...))`, sans serveur sur un port.
- Base de test séparée (`:memory:` ou fichier dédié) avec des données connues.
- Tous les tests se lancent avec une seule commande : `bun test`.

## Principe du cours sur l'IA
- L'IA est un outil de productivité, pas de raisonnement : l'équipe fixe la direction,
  relit le résultat, le teste et en prend la responsabilité.
- Choisir le bon outil, pas d'over-engineering : une seule API, une seule base SQLite,
  aucune infrastructure inutile (pas de microservices, Kafka, Redis, etc. sans besoin réel).

## Les 9 règles du cours (valables pour toutes les étapes)
1. **Nommage** : des noms au pluriel pour les ressources (`/v1/orders`, `/v1/orders/12`),
   l'action dans la méthode HTTP (GET, POST, PUT, PATCH, DELETE), jamais de verbe
   dans l'URL (pas de `/getOrders`, `/createOrder`, `?delete=true`). Réf. RFC 9110.
2. **Le code HTTP dit la vérité, le corps dit quoi faire** : 2xx succès (200, 201, 204),
   4xx erreur client (400, 401, 403, 404, 409, 422, 429), 5xx erreur serveur (500, 503).
   Jamais de 200 avec `{ "success": false }`.
   Format d'erreur unique : Problem Details (RFC 9457), `Content-Type: application/problem+json`,
   avec au minimum `type`, `title`, `status`, `detail` ; champs supplémentaires autorisés
   (ex. `code`, `errors`). Réf. RFC 9110, RFC 9457.
3. **Jamais de liste sans limite** : `limit` + position (`cursor` recommandé par le cours,
   convention Stripe/GitHub) + maximum imposé par le serveur. Réponse : `data` + `next_cursor`.
   Valeurs du cours : `limit=20` par défaut, max 50 (le choix final revient à l'équipe, étape 3).
4. **Rejouer une requête ne rejoue pas son effet (idempotence)** : GET, PUT, DELETE sont
   idempotents, POST ne l'est pas. Sur un POST sensible (paiement) : en-tête `Idempotency-Key`
   généré par le client ; clé inconnue → on traite et on stocke la clé avec la réponse ;
   clé connue → on renvoie la même réponse sans refaire l'effet. Réf. RFC 9110.
5. **N'envoyer que ce que l'écran affiche** : DTO / liste blanche explicite, minimisation des
   données (RGPD). Jamais la ligne de base complète (`password_hash`, `is_admin`, phone, adresse).
   Réf. OWASP API3:2023, RGPD.
6. **Un compteur à l'entrée (rate limiting)** : quota par client (valeur du cours :
   100 requêtes/minute), au-delà `429 Too Many Requests` + `Retry-After`. Réf. RFC 6585,
   OWASP API4:2023.
7. **On ajoute, on ne casse pas (versionnement)** : ajouter un champ ou une route = non cassant ;
   renommer ou supprimer = cassant → nouvelle version (`/v2`), l'ancienne reste.
   Fin d'une version annoncée avec une date via l'en-tête `Sunset` (RFC 8594). Réf. SemVer.
8. **Le contrat d'abord, le code ensuite (design-first)** : `openapi.yaml` (OpenAPI 3.1)
   décrit toute l'API ; tout le monde code contre lui ; il sert aussi de base aux tests.
   Prix en centimes (entier), dates en ISO 8601 UTC, sauf si le contrat dit autre chose.
9. **Ce qui n'est pas testé est déjà cassé** : tester le cas normal ET les cas d'erreur
   (la route refuse ce qu'elle doit refuser), vérifier statut + format de réponse + erreurs.
   Un test par route et par cas d'erreur. Tests lancés automatiquement à chaque push (CI).
   Réf. pyramide des tests.

## Après chaque étape
- `DECISIONS.md` : chaque décision + POURQUOI (une correction sans raison ne vaut rien).
- `PROMPTS.md` : ajouter ce qu'on a demandé à l'IA. Laisser vides
  « Ce qu'elle a bien fait » et « Ce qu'on a dû corriger » : l'équipe les remplit.
- `preuves/` : déposer la preuve demandée, nommée `etape-N-<description>`.
- Faire relire le résultat attendu point par point avant de déclarer l'étape finie.

---

## Les étapes (résultats attendus = barème, 1 point par étape 1 à 8)

### Étape 0 — Choisir et décrire ✅ (fusionnée)
- Langage, framework, base justifiés pour une API de cette taille.
- Contrat : chaque route, entrée, sortie, erreurs possibles ; unités des prix, format des dates.
- Contrat commité AVANT tout code.

### Étape 1 — Les cinq routes qui marchent
Besoins : lister les commandes, consulter une commande, créer une commande dans un
restaurant, payer une commande, consulter un profil utilisateur.
- Les 5 routes répondent conformément au contrat.
- Aucun verbe dans les URL, tout sous une version.
- Au moins 20 restaurants et 5 000 commandes (seed).
- Créer une commande renvoie 201, pas 200.
- Preuve : une capture de chaque route (Bruno, Postman ou curl).

### Étape 2 — Des erreurs qui disent la vérité
- À décider : liste de toutes les façons dont chaque route peut échouer + code choisi pour chacune.
- Commande inexistante → 404.
- Commande avec panier vide → 400 ou 422, avec un message qui dit quoi corriger.
- JSON malformé → 4xx, jamais 500 (gestionnaire d'erreurs global).
- Toutes les erreurs ont exactement la même forme (Problem Details, règle 2),
  y compris celles des routes déjà écrites à l'étape 1 (ex. `INVALID_ID` → champ `code`).
- Preuve : 3 captures de 3 erreurs différentes avec la même forme.

### Étape 3 — Une liste qui ne déborde jamais
- À décider : taille par défaut, maximum, pagination par numéro de page ou par curseur (et pourquoi),
  plafonner ou refuser une demande trop grande.
- Sans paramètre, la liste renvoie une page, pas toutes les commandes.
- Le client peut demander la page suivante.
- Demander 100 000 éléments ne renvoie jamais plus que le maximum.
- La requête SQL ne lit que la page demandée (LIMIT dans le SQL, pas de filtre en JS).
- Preuve : capture de la requête à 100 000 éléments + requête SQL copiée dans DECISIONS.md.

### Étape 4 — Un paiement qu'on peut rejouer
- À décider : qui génère la clé, où elle est stockée et combien de temps,
  ce que renvoie une requête répétée, ce qui se passe sans clé.
- Même paiement envoyé 3 fois avec la même clé d'idempotence → 1 seul paiement en base.
- Les 3 réponses sont identiques.
- Une autre clé → un nouveau paiement.
- Sans clé → refusé avec un message clair.
- Penser au cas où le traitement échoue en cours de route (pas de paiement fantôme).
- Preuve : les 3 réponses côte à côte + contenu de la table des paiements.
  Référence : diapos 23 et 24 du cours.

### Étape 5 — Un profil sans fuite
- À décider : quels champs sont publics, et comment garantir qu'une colonne ajoutée demain
  ne fuira pas par accident (liste blanche explicite, jamais de `SELECT *` renvoyé tel quel).
- La table users contient au moins email, phone et mot de passe haché.
- La route profil ne renvoie aucun des trois.
- Aucune autre route ne renvoie un utilisateur complet (vérifier par recherche dans le code).
- Preuve : capture de la réponse à côté de la liste des champs de la base.

### Étape 6 — Un compteur à l'entrée
- À décider : ce qu'on compte (IP, utilisateur, clé d'API), la limite (basée sur un usage normal),
  contrôle avant ou après l'accès à la base, et ce que devient le compteur sur 3 serveurs.
- Au-delà de la limite → 429.
- La réponse indique combien de temps attendre (`Retry-After`).
- Un client bloqué ne bloque pas les autres.
- Une requête rejetée n'atteint jamais la base.
- Preuve : une boucle de 200 requêtes écrite par nous (script dans le dépôt), avec le
  décompte des 200 et des 429, + réponse sur les 3 serveurs dans DECISIONS.md.

### Étape 7 — Une évolution sans casse
Miamzy lance les codes promo ; 40 000 applis installées doivent continuer à marcher.
- À décider : chaque changement est-il cassant ? Faut-il une v2 ?
- La création de commande accepte un code promo et le prix en tient compte.
- Une commande sans code promo se comporte exactement comme avant.
- Aucun champ existant n'est renommé ni supprimé (ajouts uniquement).
- Mettre à jour le contrat `openapi.yaml`.
- Si une v2 est nécessaire : la v1 reste en service, fin annoncée avec l'en-tête `Sunset`.
- Preuve : la même commande avec et sans code promo + entrée DECISIONS.md.

### Étape 8 — Le filet de sécurité
- À décider : les 6 tests (minimum) et ce que chacun vérifie au-delà du statut.
- Au moins 6 tests automatisés, lancés par une seule commande.
- Couvrent au minimum : double paiement, liste plafonnée, pas de fuite du profil, une 404.
- Chaque test vérifie plus que le code de statut.
- Si on retire une protection, le test correspondant devient rouge.
- README : comment lancer l'API et les tests.
- Règle 9 du cours : ajouter une CI (GitHub Actions) qui lance `bun test` à chaque push.
- Preuve : capture des tests verts + capture d'un test rouge après sabotage volontaire
  d'une protection (puis restaurer la protection).

### Étape 9 — Bonus : le téléphone du livreur
Les livreurs envoient leur position toutes les 5 secondes.
- À décider : la ressource et la méthode (créer ou remplacer), garder ou non toutes les positions,
  la limite par livreur.
- Un livreur peut envoyer une position, un client peut la lire.
- Un livreur qui envoie 50 positions/seconde reçoit des 429.
- Les autres livreurs ne sont pas ralentis.
- Preuve : démo avec deux livreurs simulés (script).

---

## Livrables à la racine du dépôt (vérifier avant le rendu)
- [ ] `REPONSES.md` (Partie 1, écrit par l'équipe, sans IA)
- [ ] `DECISIONS.md` (choix justifiés, cohérents avec le code)
- [ ] `openapi.yaml` (contrat à jour, y compris le code promo)
- [ ] `preuves/` (une preuve par étape 1 à 8)
- [ ] `README.md` (lancer l'API, le seed et les tests)
- [ ] `PROMPTS.md` (journal des prompts, rempli par l'équipe)
- [ ] `CLAUDE.md` (ce fichier)

## Préparation de la démo
- À la fin, générer `DEMO.md` : pour chaque résultat attendu des étapes 1 à 8,
  la commande curl exacte à lancer et ce qu'on doit voir. Pas d'explication à notre place :
  c'est l'équipe qui explique pendant la démo.
