// Seed (D1) : 20 restaurants, 10 plats par restaurant, 200 utilisateurs, 5 000 commandes.
// Graine fixe → mêmes ID et mêmes totaux à chaque exécution. Une seule transaction → rapide et atomique.
//
// Usage : bun run seed   (efface et recrée miamzy.db)
import { existsSync, unlinkSync } from "node:fs";
import { openDb } from "./db.js";

const NB_RESTAURANTS = 20;
const PLATS_PAR_RESTAURANT = 10;
const NB_USERS = 200;
const NB_ORDERS = 5000;

// mulberry32 : petit générateur pseudo-aléatoire. Même graine → même suite de nombres.
function generateur(graine) {
  return () => {
    graine = (graine + 0x6d2b79f5) | 0;
    let t = Math.imul(graine ^ (graine >>> 15), 1 | graine);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296; // nombre entre 0 et 1
  };
}

const TYPES = ["Burger", "Sushi", "Pizza", "Thaï", "Libanais", "Crêperie", "Indien", "Tacos", "Poké", "Bistrot"];
const VILLES = ["Paris", "Lyon", "Marseille", "Lille", "Bordeaux", "Nantes", "Toulouse"];
const PLATS = [
  "Burger végétarien", "Cheeseburger", "Frites maison", "Maki saumon", "Pizza margherita",
  "Pad thaï", "Falafel", "Crêpe complète", "Butter chicken", "Tacos poulet", "Poké bowl",
  "Salade César", "Soupe miso", "Tiramisu", "Brownie", "Limonade", "Thé glacé", "Naan fromage",
  "Houmous", "Gyoza",
];
const PRENOMS = ["Léa", "Hugo", "Chloé", "Lucas", "Inès", "Nathan", "Manon", "Yanis", "Sarah", "Adam"];

// Date ISO 8601 UTC sans millisecondes : "2026-11-20T18:30:00Z"
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

export function seed(db) {
  const rand = generateur(42);
  const entier = (min, max) => min + Math.floor(rand() * (max - min + 1));
  const auHasard = (liste) => liste[Math.floor(rand() * liste.length)];

  const debut = Date.parse("2025-12-01T00:00:00Z");
  const fin = Date.parse("2026-12-01T00:00:00Z");

  // Mot de passe haché avec bcrypt (fourni par Bun, aucune dépendance). Étape 5, Q4 :
  // un mot de passe de démo différent par utilisateur ("demo-<id>"), donc un hash différent par utilisateur
  // (bcrypt ajoute aussi un sel aléatoire). Coût 4 : seed rapide ; à monter à 10 ou plus en production.
  // Le mot de passe dépend de l'id, pas du générateur aléatoire : les ID et totaux du seed ne changent pas.
  const hacher = (id) => Bun.password.hashSync(`demo-${id}`, { algorithm: "bcrypt", cost: 4 });

  const insertRestaurant = db.prepare("INSERT INTO restaurants (id, name, created_at) VALUES (?, ?, ?)");
  const insertPlat = db.prepare("INSERT INTO menu_items (restaurant_id, name, price_cents) VALUES (?, ?, ?)");
  const insertUser = db.prepare(
    "INSERT INTO users (id, first_name, email, phone, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  );
  const insertOrder = db.prepare(
    "INSERT INTO orders (id, restaurant_id, user_id, status, total_cents, currency, created_at) VALUES (?, ?, ?, ?, ?, 'EUR', ?)",
  );
  const insertLigne = db.prepare(
    "INSERT INTO order_items (order_id, menu_item_id, name, quantity, unit_price_cents) VALUES (?, ?, ?, ?, ?)",
  );
  const insertPaiement = db.prepare(
    "INSERT INTO payments (order_id, amount_cents, currency, status, created_at) VALUES (?, ?, 'EUR', 'succeeded', ?)",
  );

  db.transaction(() => {
    // Restaurants et leurs menus
    const menus = new Map(); // restaurantId -> [{ id, name, prix }]
    for (let r = 1; r <= NB_RESTAURANTS; r++) {
      insertRestaurant.run(r, `${TYPES[(r - 1) % TYPES.length]} ${auHasard(VILLES)}`, iso(debut));
      const menu = [];
      for (let p = 0; p < PLATS_PAR_RESTAURANT; p++) {
        const name = PLATS[(r + p * 3) % PLATS.length];
        const prix = entier(250, 1900); // de 2,50 € à 19,00 €, en centimes
        const { lastInsertRowid } = insertPlat.run(r, name, prix);
        menu.push({ id: Number(lastInsertRowid), name, prix });
      }
      menus.set(r, menu);
    }

    // Utilisateurs (email, téléphone, mot de passe haché : pour vérifier qu'ils ne fuient pas)
    for (let u = 1; u <= NB_USERS; u++) {
      const prenom = auHasard(PRENOMS);
      const login = prenom.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
      insertUser.run(u, prenom, `${login}.${u}@example.com`, `+336${entier(10000000, 99999999)}`, hacher(u), iso(debut));
    }

    // Commandes : dates croissantes avec l'id, donc « la plus récente d'abord » = id décroissant.
    const pas = (fin - debut) / NB_ORDERS;
    for (let o = 1; o <= NB_ORDERS; o++) {
      const restaurantId = entier(1, NB_RESTAURANTS);
      const menu = menus.get(restaurantId);
      const lignes = Array.from({ length: entier(1, 4) }, () => ({ plat: auHasard(menu), qte: entier(1, 3) }));
      const total = lignes.reduce((s, l) => s + l.plat.prix * l.qte, 0); // total = somme des lignes
      const date = iso(Math.floor(debut + o * pas));
      const payee = rand() < 0.8; // environ 80 % des commandes sont payées

      insertOrder.run(o, restaurantId, entier(1, NB_USERS), payee ? "paid" : "pending", total, date);
      for (const l of lignes) insertLigne.run(o, l.plat.id, l.plat.name, l.qte, l.plat.prix);
      if (payee) insertPaiement.run(o, total, date);
    }

    // Étape 7 : codes promo de démo (aucun appel au générateur aléatoire : le reste du seed ne change pas).
    db.exec(`
      INSERT INTO promo_codes (code, type, value, valid_from, valid_until) VALUES
        ('BIENVENUE10', 'percent', 10,  '2026-01-01T00:00:00Z', '2099-12-31T23:59:59Z'), -- -10 %
        ('MOINS5',      'amount',  500, '2026-01-01T00:00:00Z', '2099-12-31T23:59:59Z'), -- -5,00 €
        ('NOEL2025',    'percent', 20,  '2025-12-01T00:00:00Z', '2025-12-31T23:59:59Z'); -- expiré
    `);

    // Étape 9 : 10 livreurs, sans position au départ (aucun appel au générateur aléatoire).
    const insertLivreur = db.prepare("INSERT INTO couriers (id, name) VALUES (?, ?)");
    ["Karim", "Sofia", "Lucas", "Inès", "Hugo", "Nadia", "Théo", "Amel", "Jules", "Mina"].forEach((nom, i) =>
      insertLivreur.run(i + 1, nom),
    );
  })();
}

// Lancé directement (bun run seed) : on repart d'une base vide.
if (import.meta.main) {
  const path = process.env.DB_PATH ?? "miamzy.db";
  for (const f of [path, `${path}-wal`, `${path}-shm`]) if (existsSync(f)) unlinkSync(f);

  const db = openDb(path);
  seed(db);

  const count = (t) => db.query(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
  console.log(
    `Base ${path} prête : ${count("restaurants")} restaurants, ${count("menu_items")} plats, ` +
      `${count("users")} utilisateurs, ${count("orders")} commandes, ${count("payments")} paiements, ` +
      `${count("promo_codes")} codes promo, ${count("couriers")} livreurs.`,
  );
}
