# TP 2 (bloc 2) — Attaquer, puis sécuriser (en cours)

Thème : attaquer une API, puis la corriger. OWASP API Top 10, JWT, OAuth 2.
Même groupe, même dépôt que le TP 1. On part de l'API du TP 1 telle qu'elle est.

## Organisation
- Partie 1 : 9 études de cas, environ 2 h, sans code et SANS IA → `REPONSES-BLOC2.md`
  (l'IA n'y touche jamais).
- Partie 2 : 11 étapes + 1 bonus, environ 6 h, IA autorisée (l'équipe décide, l'IA exécute,
  journal de prompts, chaque ligne expliquée). Relire ce que produit l'IA avec les 8 règles du bloc 2.
- Règle du TP : une faille se décrit par ce qu'un attaquant peut en faire.
  « Il manque une vérification » vaut zéro.
- Libre : langage, bibliothèques, façon de faire. Imposé : le résultat attendu de chaque étape
  et le fait de pouvoir le prouver. **Les résultats du TP 1 doivent toujours passer.**
- Il faut une bibliothèque JWT et une bibliothèque de hachage (bcrypt ou Argon2).

## Les trois rôles
- **Client** : commande, paie, consulte ses commandes et son profil.
- **Livreur** : voit les commandes qu'il livre, les marque livrées.
- **Admin** : voit tout.
(Plus, à l'étape 10, un **partenaire** avec un jeton limité.)

## Livrables et barème
- `REPONSES-BLOC2.md` (partie 1) : 7 points.
- L'API et `preuves/bloc2/` : étapes 1 à 10, 1 point par étape (10 points).
- Les tests et le README : étape 11, six attaques rejouées automatiquement (3 points).
- À ajouter au dépôt : `REPONSES-BLOC2.md`, la suite de `DECISIONS.md`, `preuves/bloc2/`,
  `PROMPTS.md` (si IA).
- Les preuves du TP 2 vont dans `preuves/bloc2/` (ne pas déplacer celles du TP 1 dans `preuves/`).

## Journal de décisions (à la suite de celui du TP 1, dans DECISIONS.md)
```
# Journal de décisions, bloc 2 — Groupe : ..............

## Étape 1 — Comptes et rôles
- Ce qu'on a décidé :
- Pourquoi :
- Ce qu'on a écarté, et pourquoi :
```

## Point d'attention : garder le TP 1 vert
À l'étape 2, toutes les routes du TP 1 exigent un jeton. Les tests du TP 1 doivent donc
s'authentifier (aide de test qui crée les comptes et les jetons), sans perdre ce qu'ils vérifiaient.
La limite de débit du TP 1, l'idempotence, la pagination et le format d'erreur restent en place.

---

## Les étapes (résultats attendus = barème)

### Étape 1 — Des comptes et des rôles (45 min)
- À décider : tableau rôles / droits AVANT de coder ; fonction de hachage et pourquoi pas SHA-256 ;
  qui a le droit de créer un admin.
- Une route d'inscription crée un compte avec le rôle `client`, quoi qu'on envoie.
- En base, aucun mot de passe n'est lisible.
- Le mot de passe n'apparaît dans aucune réponse de l'API.
- Jeu de données : au moins 2 clients, 1 livreur, 1 admin.
- Preuve : capture de la table des utilisateurs + tableau rôles / droits dans `DECISIONS.md`.

### Étape 2 — Une connexion qui rend un jeton (1 h)
- À décider : contenu du jeton (et ce qu'on n'y met surtout pas), algorithme de signature et
  pourquoi, durée de vie et ce qui se passe à l'expiration.
- Bons identifiants : 200 et un jeton signé, valable 15 minutes au plus.
- Mauvais identifiants : 401, même message que le compte existe ou non.
- Toutes les routes du TP 1 répondent 401 sans jeton.
- Jeton expiré : 401.
- Preuve : captures de la connexion, d'un appel sans jeton, d'un appel avec un jeton expiré.
- Astuce : rendre la durée configurable pour tester l'expiration sans attendre.

### Étape 3 — Un jeton qu'on ne peut pas modifier (20 min)
- À décider : le code lit-il le jeton ou le vérifie-t-il (trouver la ligne) ; que fait l'API
  d'un jeton sans signature.
- Jeton dont on a changé le rôle à la main : 401.
- Jeton sans signature (`alg: none`) : 401.
- Jeton signé avec une autre clé : 401.
- Preuve : les trois requêtes et leurs réponses dans `preuves/bloc2/`.

### Étape 4 — Chacun ses commandes (40 min)
- À décider : d'où vient l'identité du client dans les requêtes à la base ; ce que voient un
  livreur et un admin ; 404 ou 403 pour la commande d'un autre (justifier).
- La liste des commandes ne contient que celles du client connecté.
- Consulter la commande d'un autre : 404 (ou 403 si justifié).
- Consulter le profil d'un autre : même réponse.
- Payer la commande d'un autre : refusé.
- Preuve : deux comptes clients, les mêmes requêtes avec chacun, côte à côte.

### Étape 5 — Des routes réservées (30 min)
- À décider : quelles routes sont réservées et à quel rôle ; où placer le contrôle pour ne jamais
  l'oublier sur une nouvelle route.
- Une route admin liste toutes les commandes de tous les clients.
- Appelée par un client : 403. Sans jeton : 401.
- Un livreur peut passer une commande à « livrée », un client non.
- Preuve : les trois appels à la route admin (admin, client, sans jeton).
- Astuce : refus par défaut, une route sans règle est fermée.

### Étape 6 — Une connexion qu'on ne peut pas forcer (30 min)
- À décider : compter les échecs par compte, par IP, ou les deux ; nombre d'essais et délai de
  blocage ; la limite du TP 1 (étape 6) suffit-elle pour cette route ?
- Après 5 échecs sur le même compte : 429 avec `Retry-After`.
- Pendant le blocage, même le bon mot de passe est refusé.
- Les échecs sont notés dans les journaux du serveur, sans le mot de passe tenté.
- Preuve : la série de 6 appels avec les réponses.

### Étape 7 — Des champs et des valeurs vérifiés (40 min)
- À décider : pour chaque route d'écriture, les champs permis ; pour chaque champ, les valeurs
  permises ; ce qui est calculé par le serveur et jamais reçu du client.
- Modifier son profil en envoyant `"role": "admin"` : le rôle ne change pas.
- Créer une commande avec une quantité négative : 422.
- Créer une commande en envoyant son propre prix : le prix envoyé est ignoré.
- Un statut de commande qui n'existe pas : 422.
- Preuve : les quatre requêtes et leurs réponses.
- Astuce : le contrat du TP 1 décrit déjà les champs et les valeurs.

### Étape 8 — Une recherche sans injection (40 min)
- À décider : comment le code construit la requête SQL ; y a-t-il du SQL brut collé quelque part.
- Une route cherche les restaurants par nom : `?q=piz` renvoie les pizzerias.
- `?q=' OR '1'='1` renvoie 0 résultat, pas toute la table.
- Aucune requête du projet n'est construite en collant du texte reçu.
- Preuve : les deux recherches et leurs réponses + la ligne de code qui construit la requête.

### Étape 9 — Aucun secret dans le code (20 min)
- À décider : liste de tous les secrets ; où ils vivent ; comment un nouveau membre les récupère.
- La clé de signature et le mot de passe de la base ne sont nulle part dans le code.
- Fichier de secrets ignoré par Git, fichier d'exemple sans valeurs fourni.
- L'historique Git ne contient aucun secret.
- La clé de signature fait au moins 32 caractères aléatoires.
- Preuve : résultat d'une recherche des secrets dans tout l'historique Git.
- Astuce : un secret déjà dans l'historique se change ; le supprimer du fichier ne suffit pas.

### Étape 10 — Un jeton partenaire en lecture seule (40 min)
- À décider : comment le jeton dit ce qu'il autorise ; où ce droit est vérifié ; comment retirer
  l'accès à ce partenaire sans toucher aux autres.
- On peut émettre un jeton limité à la lecture des commandes d'un restaurant.
- Avec ce jeton : lire les commandes de ce restaurant → 200.
- Avec ce jeton : créer ou payer une commande → 403.
- Avec ce jeton : lire les commandes d'un autre restaurant → 403 ou 404.
- Preuve : les trois appels avec le jeton partenaire.
- Astuce : pas tout OAuth 2, seulement l'idée du jeton limité.

### Étape 11 — Les tests de sécurité (45 min)
- À décider : quelles attaques tester (une par règle au minimum) ; comment créer les comptes et
  jetons des tests.
- Au moins 6 tests automatisés, chacun rejoue une attaque et vérifie le refus.
- Une seule commande lance tous les tests, ceux du TP 1 compris.
- Le README explique comment lancer l'API, les tests, et créer les comptes de démo.
- Preuve : la sortie de la commande de test.
- Astuce : un test de sécurité vérifie un refus — le bon code d'erreur, et rien de modifié en base.

### Étape 12 — Bonus : l'écran d'autorisation (1 h)
- À décider : pages et redirections ; comment le client retire son accord.
- Une page « Cette application souhaite lire vos commandes : Refuser / Autoriser ».
- Autoriser produit un jeton limité pour ce client.
- Une route permet de révoquer l'accès : le jeton est ensuite refusé.
- Preuve : une courte vidéo ou trois captures du parcours.

---

## Avant le rendu
- [ ] `REPONSES-BLOC2.md` (écrit par l'équipe, sans IA)
- [ ] `DECISIONS.md` : section bloc 2, étapes 1 à 10, avec « décidé / pourquoi / écarté »
- [ ] `openapi.yaml` à jour (inscription, connexion, schéma de sécurité, routes admin, recherche…)
- [ ] `preuves/bloc2/` : une preuve par étape 1 à 10
- [ ] `README.md` : lancer l'API, les tests, créer les comptes de démo, `.env.example`
- [ ] `PROMPTS.md` : section bloc 2, remplie par l'équipe
- [ ] `bun test` entièrement vert (TP 1 + TP 2)
