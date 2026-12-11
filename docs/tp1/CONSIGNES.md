# TP 1 (bloc 1) — Diagnostiquer, puis construire ✅ terminé

Source : https://ic-etagsolutions.com/cours/web-services/chapitre-1/tp.html
Rendu le 10 décembre. Ce fichier sert de référence : les résultats attendus du TP 1
doivent TOUJOURS passer pendant le TP 2.

## Livrables (à la racine)
- `REPONSES.md` (partie 1, sans IA), `DECISIONS.md`, `openapi.yaml`, `preuves/`,
  `README.md`, `PROMPTS.md`, `DEMO.md`.

## Barème
- Partie 1, `REPONSES.md` : 7 points.
- Partie 2, API et `preuves/` : étapes 1 à 8, 1 point par étape (8 points).
- Contrat et `DECISIONS.md` : 3 points. Démo (3 résultats tirés au sort) : 2 points.

## Résultats attendus, étape par étape

### Étape 0 — Choisir et décrire
- Langage, framework, base justifiés. Contrat (routes, entrées, sorties, erreurs, unités,
  formats) commité AVANT tout code.

### Étape 1 — Les cinq routes qui marchent
- Lister les commandes, consulter une commande, créer une commande dans un restaurant,
  payer une commande, consulter un profil utilisateur.
- Aucun verbe dans les URL, tout sous `/v1`. Au moins 20 restaurants et 5 000 commandes.
- Créer une commande renvoie 201.

### Étape 2 — Des erreurs qui disent la vérité
- Commande inexistante → 404. Panier vide → 422 avec un message qui dit quoi corriger.
- JSON malformé → 400, jamais 500. Toutes les erreurs ont la même forme (Problem Details).

### Étape 3 — Une liste qui ne déborde jamais
- Une page par défaut, page suivante possible (curseur), maximum 50 même pour `limit=100000`.
- Le SQL ne lit que la page demandée (`LIMIT`).

### Étape 4 — Un paiement qu'on peut rejouer
- Même `Idempotency-Key` 3 fois → 1 seul paiement, 3 réponses identiques.
- Autre clé → nouveau paiement. Sans clé → 400 clair. Une seule transaction (pas de paiement fantôme).

### Étape 5 — Un profil sans fuite
- La table `users` contient email, phone, password_hash ; le profil ne renvoie aucun des trois.
- Aucune autre route ne renvoie un utilisateur complet. Liste blanche + SELECT nommé.

### Étape 6 — Un compteur à l'entrée
- Au-delà de la limite → 429 + `Retry-After`. Un client bloqué ne bloque pas les autres.
- Une requête rejetée n'atteint jamais la base. Boucle de 200 requêtes dans `scripts/`.
- 3 serveurs : réponse écrite dans `DECISIONS.md` (Redis partagé), non implémentée.

### Étape 7 — Une évolution sans casse
- Code promo optionnel à la création de commande ; sans code, comportement identique.
- Aucun champ renommé ni supprimé, pas de v2. Contrat mis à jour.

### Étape 8 — Le filet de sécurité
- Au moins 6 tests (double paiement, liste plafonnée, profil sans fuite, 404…), `bun test`.
- Retirer une protection rend un test rouge (`scripts/sabotage.js`). README + CI GitHub Actions.

### Étape 9 — Bonus : le téléphone du livreur
- Position envoyée par un livreur, lue par un client ; 50 positions/s → 429 ;
  les autres livreurs ne sont pas ralentis.
