# API Miamzy

API de livraison de repas : TP « Diagnostiquer, puis construire » (Web services, chapitre 1).

Stack : **Bun + ElysiaJS + SQLite** (`bun:sqlite`). Contrat : [`openapi.yaml`](openapi.yaml). Choix : [`DECISIONS.md`](DECISIONS.md).

## Lancer l'API

Prérequis : [Bun](https://bun.sh) ≥ 1.2.

```bash
bun install
bun run seed     # (re)crée miamzy.db : 20 restaurants, 200 utilisateurs, 5 000 commandes
bun run start    # http://localhost:3000/v1
```

Si le port 3000 est occupé : `PORT=3100 bun run start`.

## Lancer les tests

```bash
bun test
```

Les tests utilisent une base SQLite en mémoire : ils ne touchent pas `miamzy.db`.

## Preuves

Les preuves de chaque étape sont dans [`preuves/`](preuves/).
