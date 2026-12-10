// Étape 3 : une liste qui ne déborde jamais (cas validés par l'équipe : 1 à 8).
import { describe, test, expect, beforeAll, beforeEach } from "bun:test";
import { openDb } from "../src/db.js";
import { seed } from "../src/seed.js";
import { createApp } from "../src/app.js";
import { makeTestApp, call } from "./fixtures.js";

const MAX = 50;

// Espion : enregistre chaque requête SQL exécutée par l'app, avec ses paramètres
// et le nombre de lignes renvoyées par SQLite. Il enveloppe db.prepare avant createApp().
function espionner(db) {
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

// Base de 5 000 commandes connues (seed à graine fixe) : ID 1 à 5000, la plus récente = 5000.
let db, app, journal;
beforeAll(() => {
  db = openDb(":memory:");
  seed(db);
  journal = espionner(db); // après le seed : on n'espionne que l'app
  // Une seule app pour tout le fichier, et le test 3 parcourt 100 pages : sans limite de débit ici
  // (étape 6, testée à part), sinon la 101e requête recevrait 429.
  app = createApp(db, { limite: Infinity });
});
beforeEach(() => {
  journal.length = 0;
});

const page = async (query = "") => {
  const res = await call(app, "GET", `/v1/orders${query}`);
  expect(res.status).toBe(200);
  return res.json();
};
const ids = (body) => body.data.map((o) => o.id);
const deA = (debut, fin) => Array.from({ length: debut - fin + 1 }, (_, i) => debut - i); // décroissant
const requetesListe = () => journal.filter((j) => /FROM orders/i.test(j.sql) && !/WHERE id = \?/i.test(j.sql));

describe("Étape 3 : une liste qui ne déborde jamais", () => {
  test("1. Sans paramètre : une seule page de 20, la plus récente d'abord", async () => {
    const body = await page();
    expect(Object.keys(body).sort()).toEqual(["data", "limit", "nextCursor"]);
    expect(body.limit).toBe(20);
    expect(ids(body)).toEqual(deA(5000, 4981));
    expect(typeof body.nextCursor).toBe("string");
  });

  test("2. Page suivante : les 20 commandes d'après, sans doublon", async () => {
    const p1 = await page();
    const p2 = await page(`?cursor=${p1.nextCursor}`);
    expect(p2.limit).toBe(20);
    expect(ids(p2)).toEqual(deA(4980, 4961));
    expect(ids(p2).filter((id) => ids(p1).includes(id))).toEqual([]);
  });

  test("3. Parcours complet avec limit=50 : les 5 000 commandes, une seule fois chacune", async () => {
    const vus = [];
    let cursor = null;
    for (let i = 0; i < 200; i++) {
      const body = await page(`?limit=50${cursor ? `&cursor=${cursor}` : ""}`);
      expect(body.limit).toBe(50);
      expect(body.data.length).toBeLessThanOrEqual(50);
      vus.push(...ids(body));
      cursor = body.nextCursor;
      if (cursor === null) break;
    }
    expect(cursor).toBeNull(); // la dernière page l'indique
    expect(vus.length).toBe(5000);
    expect(new Set(vus).size).toBe(5000);
    expect(vus).toEqual(deA(5000, 1));
  });

  test("4. limit=100000 : jamais plus que le maximum, et la limite appliquée est indiquée", async () => {
    const body = await page("?limit=100000");
    expect(body.data.length).toBe(MAX);
    expect(body.limit).toBe(MAX);
    expect(ids(body)).toEqual(deA(5000, 4951));
  });

  test("5. Les valeurs autorisées sont respectées (7 et 50)", async () => {
    const sept = await page("?limit=7");
    expect(sept.data.length).toBe(7);
    expect(sept.limit).toBe(7);

    const cinquante = await page("?limit=50");
    expect(cinquante.data.length).toBe(50);
    expect(cinquante.limit).toBe(50);
  });

  test("6. Dernière page : les commandes restantes et nextCursor à null", async () => {
    const { app: petiteApp } = makeTestApp(); // 3 commandes : 3, 2, 1
    const r1 = await (await call(petiteApp, "GET", "/v1/orders?limit=2")).json();
    expect(r1.data.map((o) => o.id)).toEqual([3, 2]);
    expect(r1.limit).toBe(2);

    const r2 = await (await call(petiteApp, "GET", `/v1/orders?limit=2&cursor=${r1.nextCursor}`)).json();
    expect(r2.data.map((o) => o.id)).toEqual([1]);
    expect(r2.limit).toBe(2);
    expect(r2.nextCursor).toBeNull();
  });

  test("7. Le SQL ne lit que la page : LIMIT dans la requête, jamais plus de 51 lignes lues", async () => {
    await page("?limit=100000");
    const requetes = requetesListe();
    expect(requetes.length).toBe(1);

    for (const { sql, params, lignes } of requetes) {
      expect(sql).toMatch(/LIMIT \?/i); // la limite est dans le SQL, pas appliquée en JavaScript
      expect(params.at(-1)).toBeLessThanOrEqual(MAX + 1); // 50 + 1 ligne pour savoir s'il y a une suite
      expect(lignes).toBeLessThanOrEqual(MAX + 1); // SQLite n'a pas renvoyé plus
    }
  });

  test("8. Le SQL utilise la clé primaire, sans tri en mémoire (EXPLAIN QUERY PLAN)", async () => {
    const p1 = await page("?limit=50");
    await page(`?limit=50&cursor=${p1.nextCursor}`);
    const [premiere, suivante] = requetesListe();

    const plan = ({ sql, params }) =>
      db
        .query(`EXPLAIN QUERY PLAN ${sql}`)
        .all(...params)
        .map((l) => l.detail)
        .join(" | ");

    const planPremiere = plan(premiere);
    const planSuivante = plan(suivante);

    // Pas de tri en mémoire : SQLite lit déjà dans l'ordre de la clé primaire et s'arrête à la limite.
    expect(planPremiere).not.toContain("TEMP B-TREE");
    expect(planSuivante).not.toContain("TEMP B-TREE");
    // La page suivante va directement au bon endroit grâce à la clé primaire.
    expect(planSuivante).toContain("USING INTEGER PRIMARY KEY");
  });
});
