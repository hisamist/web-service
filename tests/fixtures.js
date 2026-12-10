import { openDb } from "../src/db.js";
import { createApp } from "../src/app.js";

// Données connues pour les tests : on sait d'avance chaque id, chaque prix et chaque total.
//
// Restaurants : 1 Burger Paris (plats 1 et 2), 2 Sushi Lyon (plat 3)
// Plats       : 1 Burger 1190 c · 2 Frites 350 c · 3 Maki 600 c
// Utilisateur : 1 Léa (avec email, téléphone, mot de passe haché, qui ne doivent jamais sortir)
// Commandes   : 1 = 1 Burger + 1 Frites = 1540 c, payée,     2026-11-01
//               2 = 2 Maki             = 1200 c, en attente, 2026-11-02
//               3 = 2 Burger           = 2380 c, en attente, 2026-11-03
export const LEA = {
  email: "lea@example.com",
  phone: "+33600000001",
  passwordHash: "$2b$10$abcdefghijklmnopqrstuuFakeHashForTestsOnly000000000000",
};

// options : passées à createApp (étape 6 : limite, fenêtre, horloge, identification du client).
// avantApp(db) : appelée après l'insertion des données et avant createApp (ex. poser un espion).
export function makeTestApp(options = {}, { avantApp } = {}) {
  const db = openDb(":memory:");
  db.exec(`
    INSERT INTO restaurants (id, name, created_at) VALUES
      (1, 'Burger Paris', '2026-01-01T00:00:00Z'),
      (2, 'Sushi Lyon',   '2026-01-01T00:00:00Z');

    INSERT INTO menu_items (id, restaurant_id, name, price_cents) VALUES
      (1, 1, 'Burger', 1190),
      (2, 1, 'Frites', 350),
      (3, 2, 'Maki',   600);

    INSERT INTO users (id, first_name, email, phone, password_hash, created_at) VALUES
      (1, 'Léa', '${LEA.email}', '${LEA.phone}', '${LEA.passwordHash}', '2025-03-14T09:12:00Z');

    INSERT INTO orders (id, restaurant_id, user_id, status, total_cents, currency, created_at) VALUES
      (1, 1, 1, 'paid',    1540, 'EUR', '2026-11-01T12:00:00Z'),
      (2, 2, 1, 'pending', 1200, 'EUR', '2026-11-02T12:00:00Z'),
      (3, 1, 1, 'pending', 2380, 'EUR', '2026-11-03T12:00:00Z');

    INSERT INTO order_items (order_id, menu_item_id, name, quantity, unit_price_cents) VALUES
      (1, 1, 'Burger', 1, 1190),
      (1, 2, 'Frites', 1, 350),
      (2, 3, 'Maki',   2, 600),
      (3, 1, 'Burger', 2, 1190);

    INSERT INTO payments (order_id, amount_cents, currency, status, created_at) VALUES
      (1, 1540, 'EUR', 'succeeded', '2026-11-01T12:05:00Z');
  `);
  avantApp?.(db);
  return { db, app: createApp(db, options) };
}

// Envoie une requête à l'app sans serveur réseau (app.handle).
export function call(app, method, path, { body, headers = {} } = {}) {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) {
    init.headers["content-type"] = "application/json";
    init.body = typeof body === "string" ? body : JSON.stringify(body);
  }
  return app.handle(new Request(`http://localhost${path}`, init));
}

// Espion sur la base : note chaque requête SQL exécutée par l'app ({ sql, params, lignes }).
// À poser AVANT createApp (les requêtes sont préparées à la création de l'app).
// Attention : db.query passe aussi par db.prepare, donc un comptage fait par le test est noté lui aussi.
export function espionner(db) {
  const journal = [];
  const prepareOriginal = db.prepare.bind(db);
  db.prepare = (sql) => {
    const stmt = prepareOriginal(sql);
    for (const methode of ["all", "get", "run"]) {
      const originale = stmt[methode].bind(stmt);
      stmt[methode] = (...params) => {
        const resultat = originale(...params);
        const lignes = Array.isArray(resultat) ? resultat.length : resultat ? 1 : 0;
        journal.push({ sql, params, lignes });
        return resultat;
      };
    }
    return stmt;
  };
  return journal;
}

// ISO 8601 UTC : "2026-11-20T18:30:00Z" (millisecondes tolérées)
export const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
