import { Database } from "bun:sqlite";

// Schéma de la base. Prix en centimes (entiers), dates en ISO 8601 UTC (texte), voir openapi.yaml.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS restaurants (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS menu_items (
  id             INTEGER PRIMARY KEY,
  restaurant_id  INTEGER NOT NULL REFERENCES restaurants(id),
  name           TEXT NOT NULL,
  price_cents    INTEGER NOT NULL CHECK (price_cents > 0)
);

-- email, phone et password_hash ne doivent jamais sortir de l'API (étape 5).
CREATE TABLE IF NOT EXISTS users (
  id             INTEGER PRIMARY KEY,
  first_name     TEXT NOT NULL,
  email          TEXT NOT NULL UNIQUE,
  phone          TEXT NOT NULL,
  password_hash  TEXT NOT NULL,
  created_at     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS orders (
  id             INTEGER PRIMARY KEY,
  restaurant_id  INTEGER NOT NULL REFERENCES restaurants(id),
  user_id        INTEGER NOT NULL REFERENCES users(id),
  status         TEXT NOT NULL CHECK (status IN ('pending', 'paid')),
  total_cents    INTEGER NOT NULL,
  currency       TEXT NOT NULL DEFAULT 'EUR',
  created_at     TEXT NOT NULL
);

-- Le prix unitaire est recopié au moment de la commande : si le menu change, la commande ne change pas.
CREATE TABLE IF NOT EXISTS order_items (
  id                INTEGER PRIMARY KEY,
  order_id          INTEGER NOT NULL REFERENCES orders(id),
  menu_item_id      INTEGER NOT NULL REFERENCES menu_items(id),
  name              TEXT NOT NULL,
  quantity          INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 50),
  unit_price_cents  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);

CREATE TABLE IF NOT EXISTS payments (
  id            INTEGER PRIMARY KEY,
  order_id      INTEGER NOT NULL REFERENCES orders(id),
  amount_cents  INTEGER NOT NULL,
  currency      TEXT NOT NULL,
  status        TEXT NOT NULL,
  created_at    TEXT NOT NULL
);

-- Étape 4 : clés d'idempotence des paiements, avec la réponse renvoyée la première fois.
-- La clé est la clé primaire : la base refuse elle-même deux lignes pour la même clé.
CREATE TABLE IF NOT EXISTS idempotency_keys (
  key            TEXT PRIMARY KEY,      -- en-tête Idempotency-Key envoyé par le client
  fingerprint    TEXT NOT NULL,         -- empreinte de la requête (commande + corps)
  status_code    INTEGER NOT NULL,      -- statut renvoyé (seuls les 201 sont mémorisés)
  response_body  TEXT NOT NULL,         -- corps renvoyé, rejoué tel quel
  created_at     TEXT NOT NULL          -- ISO 8601 UTC ; une clé de plus de 24 h est oubliée
);

-- Étape 7 : codes promo. Un pourcentage (value = 10 pour -10 %) ou un montant fixe en centimes.
CREATE TABLE IF NOT EXISTS promo_codes (
  code         TEXT PRIMARY KEY,                               -- toujours en majuscules
  type         TEXT NOT NULL CHECK (type IN ('percent', 'amount')),
  value        INTEGER NOT NULL CHECK (value > 0),
  valid_from   TEXT NOT NULL,                                  -- ISO 8601 UTC
  valid_until  TEXT NOT NULL                                   -- ISO 8601 UTC
);

-- Étape 9 (bonus) : les livreurs et leur DERNIÈRE position (une ligne par livreur, remplacée à chaque envoi).
CREATE TABLE IF NOT EXISTS couriers (
  id    INTEGER PRIMARY KEY,
  name  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS courier_positions (
  courier_id  INTEGER PRIMARY KEY REFERENCES couriers(id),     -- clé primaire : 1 ligne max par livreur
  latitude    REAL NOT NULL,
  longitude   REAL NOT NULL,
  updated_at  TEXT NOT NULL                                     -- ISO 8601 UTC, heure du serveur
);
`;

// Étape 7 : colonnes ajoutées à orders, FACULTATIVES (NULL = commande sans code promo).
// CREATE TABLE IF NOT EXISTS ne modifie pas une table qui existe déjà (ex. votre miamzy.db) :
// on ajoute donc chaque colonne manquante avec ALTER TABLE. Les commandes existantes ne changent pas.
const COLONNES_AJOUTEES = {
  orders: {
    subtotal_cents: "INTEGER", // somme des lignes avant réduction
    discount_cents: "INTEGER", // réduction appliquée
    promo_code: "TEXT", // code utilisé
  },
};

function ajouterColonnesManquantes(db) {
  for (const [table, colonnes] of Object.entries(COLONNES_AJOUTEES)) {
    const existantes = db.query(`PRAGMA table_info(${table})`).all().map((c) => c.name);
    for (const [nom, type] of Object.entries(colonnes))
      if (!existantes.includes(nom)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${nom} ${type}`);
  }
}

// Ouvre (ou crée) la base et applique le schéma. ":memory:" pour les tests.
export function openDb(path = process.env.DB_PATH ?? "miamzy.db") {
  const db = new Database(path, { create: true });
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(SCHEMA);
  ajouterColonnesManquantes(db);
  return db;
}
