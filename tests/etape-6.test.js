// Étape 6 : un compteur à l'entrée (cas validés par l'équipe : 1 à 8).
import { describe, test, expect } from "bun:test";
import { makeTestApp, call } from "./fixtures.js";

// Fausse horloge : on part de 10:00:45 UTC, donc à 15 secondes de la minute suivante.
const DEBUT = Date.parse("2026-12-10T10:00:45Z");

// Application de test : 100 requêtes/minute, horloge réglable, client identifié par un en-tête de test
// (app.handle n'a pas de vraie IP). Le serveur réel, lui, utilise l'IP de la connexion (test 8).
function appLimitee({ avantApp } = {}) {
  const horloge = { t: DEBUT };
  const { db, app } = makeTestApp(
    {
      limite: 100,
      fenetreMs: 60_000,
      maintenant: () => horloge.t,
      identifierClient: (request) => request.headers.get("x-client-test") ?? "inconnu",
    },
    { avantApp },
  );
  return { db, app, horloge };
}

const depuis = (ip) => ({ headers: { "x-client-test": ip } });

// Envoie n requêtes GET /v1/orders/1 pour un client et renvoie la dernière réponse.
async function rafale(app, n, ip = "1.1.1.1", chemin = "/v1/orders/1") {
  let res;
  for (let i = 0; i < n; i++) res = await call(app, "GET", chemin, depuis(ip));
  return res;
}

// Vérifie un 429 au format Problem Details.
async function expect429(res) {
  expect(res.status).toBe(429);
  expect(res.headers.get("content-type")).toStartWith("application/problem+json");
  expect(res.headers.get("ratelimit-limit")).toBe("100");
  expect(res.headers.get("ratelimit-remaining")).toBe("0");
  const body = await res.json();
  expect(body).toMatchObject({ type: "/problems/rate-limited", status: 429, code: "RATE_LIMITED" });
  expect(body.title).toBeString();
  expect(body.detail).toBeString();
  return body;
}

describe("Étape 6 : un compteur à l'entrée", () => {
  test("1. Sous la limite : RateLimit-Limit et RateLimit-Remaining sur chaque réponse", async () => {
    const { app } = appLimitee();

    const r1 = await call(app, "GET", "/v1/orders/1", depuis("1.1.1.1"));
    expect(r1.status).toBe(200);
    expect(r1.headers.get("ratelimit-limit")).toBe("100");
    expect(r1.headers.get("ratelimit-remaining")).toBe("99");
    expect((await r1.json()).id).toBe(1); // la réponse normale, intacte

    const r2 = await call(app, "GET", "/v1/orders/1", depuis("1.1.1.1"));
    expect(r2.headers.get("ratelimit-remaining")).toBe("98");
  });

  test("2. La 101e requête de la minute reçoit 429 (Problem Details)", async () => {
    const { app } = appLimitee();

    const centieme = await rafale(app, 100);
    expect(centieme.status).toBe(200);
    expect(centieme.headers.get("ratelimit-remaining")).toBe("0");

    await expect429(await rafale(app, 1));
  });

  test("3. Retry-After indique les secondes jusqu'à la minute suivante", async () => {
    const { app } = appLimitee(); // horloge à 10:00:45
    await rafale(app, 100);

    const res = await rafale(app, 1);
    expect(res.headers.get("retry-after")).toBe("15");
    const body = await expect429(res);
    expect(body.detail).toContain("15 secondes");
  });

  test("4. Un client bloqué ne bloque pas les autres", async () => {
    const { app } = appLimitee();
    await rafale(app, 100, "1.1.1.1");
    await expect429(await rafale(app, 1, "1.1.1.1"));

    const autre = await call(app, "GET", "/v1/orders/1", depuis("2.2.2.2"));
    expect(autre.status).toBe(200);
    expect(autre.headers.get("ratelimit-remaining")).toBe("99");
    expect((await autre.json()).id).toBe(1);
  });

  test("5. Une requête rejetée n'atteint jamais la base", async () => {
    // Espion posé avant createApp : il note chaque requête SQL exécutée.
    const journal = [];
    const { db, app } = appLimitee({
      avantApp: (db) => {
        const prepareOriginal = db.prepare.bind(db);
        db.prepare = (sql) => {
          const stmt = prepareOriginal(sql);
          for (const m of ["all", "get", "run"]) {
            const originale = stmt[m].bind(stmt);
            stmt[m] = (...p) => {
              journal.push(sql);
              return originale(...p);
            };
          }
          return stmt;
        };
      },
    });
    await rafale(app, 100);
    expect(journal.length).toBeGreaterThan(0); // l'espion fonctionne : les 100 premières ont lu la base

    // Lecture bloquée : aucune requête SQL.
    journal.length = 0;
    await expect429(await call(app, "GET", "/v1/orders", depuis("1.1.1.1")));
    expect(journal).toEqual([]);

    // Création bloquée : aucune requête SQL, aucune commande créée.
    const avant = db.query("SELECT COUNT(*) AS n FROM orders").get().n;
    journal.length = 0; // db.query passe aussi par l'espion : on oublie notre propre comptage
    await expect429(
      await call(app, "POST", "/v1/restaurants/1/orders", {
        ...depuis("1.1.1.1"),
        body: { userId: 1, items: [{ menuItemId: 1, quantity: 1 }] },
      }),
    );
    expect(journal).toEqual([]);
    expect(db.query("SELECT COUNT(*) AS n FROM orders").get().n).toBe(avant);
  });

  test("6. À la minute suivante, le compteur repart de zéro", async () => {
    const { app, horloge } = appLimitee();
    await rafale(app, 100);
    await expect429(await rafale(app, 1));

    horloge.t = DEBUT + 15_000; // 10:01:00 : nouvelle minute
    const res = await rafale(app, 1);
    expect(res.status).toBe(200);
    expect(res.headers.get("ratelimit-remaining")).toBe("99");
  });

  test("7. Toutes les routes comptent, et le contrôle passe avant la lecture du corps", async () => {
    const { app } = appLimitee();

    // 100 requêtes vers une route inconnue épuisent le quota (404 compte aussi).
    const derniere = await rafale(app, 100, "1.1.1.1", "/v1/inconnue");
    expect(derniere.status).toBe(404);

    // JSON malformé : 429 et non 400, donc le compteur passe avant le parsing.
    const res = await call(app, "POST", "/v1/restaurants/1/orders", { ...depuis("1.1.1.1"), body: "{ pas du json" });
    await expect429(res);
  });

  test("8. Configuration du serveur réel : changer X-Forwarded-For ne contourne pas la limite", async () => {
    // Options par défaut (comme src/index.js) : le client est identifié par l'IP de la connexion,
    // jamais par un en-tête que le client choisit.
    const { app } = makeTestApp();

    let res;
    for (let i = 1; i <= 101; i++)
      res = await call(app, "GET", "/v1/orders/1", { headers: { "x-forwarded-for": `10.0.0.${i}` } });

    await expect429(res);
    expect(Number(res.headers.get("retry-after"))).toBeWithin(1, 61);
  });
});
