// Étape 9 (bonus) : le téléphone du livreur. Cas validés par l'équipe : 1 à 11.
import { describe, test, expect } from "bun:test";
import { makeTestApp, call, ISO_UTC } from "./fixtures.js";

// Fausse horloge à 10:00:45 UTC (15 s avant la minute suivante), comme à l'étape 6.
const DEBUT = Date.parse("2026-12-10T10:00:45Z");
const IP = "1.1.1.1"; // les deux livreurs viennent de la MÊME IP (NAT de l'opérateur mobile)

// App de test : livreurs 1 et 2 (sans position), limite par IP 100/min, limite par livreur 20/min.
function appLivreurs({ espion } = {}) {
  const horloge = { t: DEBUT };
  const { db, app } = makeTestApp(
    {
      limite: 100,
      limiteLivreur: 20,
      fenetreMs: 60_000,
      maintenant: () => horloge.t,
      identifierClient: (request) => request.headers.get("x-client-test") ?? "inconnu",
    },
    {
      avantApp: (db) => {
        db.exec("INSERT INTO couriers (id, name) VALUES (1, 'Karim'), (2, 'Sofia');");
        espion?.(db);
      },
    },
  );
  return { db, app, horloge };
}

const PARIS = { latitude: 48.8566, longitude: 2.3522 };
const LYON = { latitude: 45.764, longitude: 4.8357 };
const envoyer = (app, id, corps) =>
  call(app, "PUT", `/v1/couriers/${id}/position`, { body: corps, headers: { "x-client-test": IP } });
const lire = (app, id) => call(app, "GET", `/v1/couriers/${id}/position`, { headers: { "x-client-test": IP } });
const positionsEnBase = (db, id) =>
  db.query("SELECT latitude, longitude FROM courier_positions WHERE courier_id = ?").all(id);

async function expectProblem(res, status, code) {
  expect(res.status).toBe(status);
  expect(res.headers.get("content-type")).toStartWith("application/problem+json");
  const body = await res.json();
  expect(body).toMatchObject({ status, code, type: `/problems/${code.toLowerCase().replaceAll("_", "-")}` });
  expect(body.title).toBeString();
  expect(body.detail).toBeString();
  return body;
}

describe("Étape 9 : le téléphone du livreur", () => {
  test("1. Un livreur envoie sa position : 200, position renvoyée, ligne en base", async () => {
    const { db, app } = appLivreurs();
    const res = await envoyer(app, 1, PARIS);

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toStartWith("application/json");
    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual(["courierId", "latitude", "longitude", "updatedAt"]);
    expect(body).toMatchObject({ courierId: 1, ...PARIS });
    expect(body.updatedAt).toMatch(ISO_UTC);
    expect(positionsEnBase(db, 1)).toEqual([PARIS]);
  });

  test("2. Un nouvel envoi remplace le précédent : toujours 1 seule ligne", async () => {
    const { db, app } = appLivreurs();
    await envoyer(app, 1, PARIS);
    const res = await envoyer(app, 1, LYON);

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ courierId: 1, ...LYON });
    expect(positionsEnBase(db, 1)).toEqual([LYON]);
  });

  test("3. Un client lit la dernière position", async () => {
    const { app } = appLivreurs();
    await envoyer(app, 1, PARIS);
    const envoyee = await (await envoyer(app, 1, LYON)).json();

    const res = await lire(app, 1);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(envoyee);
  });

  test("4. Livreur inconnu : 404 COURIER_NOT_FOUND, aucune ligne créée", async () => {
    const { db, app } = appLivreurs();
    const b1 = await expectProblem(await envoyer(app, 999, PARIS), 404, "COURIER_NOT_FOUND");
    expect(b1.detail).toContain("999");
    await expectProblem(await lire(app, 999), 404, "COURIER_NOT_FOUND");
    expect(db.query("SELECT COUNT(*) AS n FROM courier_positions").get().n).toBe(0);
  });

  test("5. Livreur sans position : 404 POSITION_NOT_FOUND", async () => {
    const { app } = appLivreurs();
    const body = await expectProblem(await lire(app, 2), 404, "POSITION_NOT_FOUND");
    expect(body.detail).toContain("2");
  });

  test("6. Mauvais corps ou mauvais ID : 422 / 400, position en base inchangée", async () => {
    const { db, app } = appLivreurs();
    await envoyer(app, 1, PARIS);

    const hors = await expectProblem(await envoyer(app, 1, { latitude: 91, longitude: "abc" }), 422, "VALIDATION_FAILED");
    expect(hors.errors.map((e) => e.field).sort()).toEqual(["latitude", "longitude"]);

    const manque = await expectProblem(await envoyer(app, 1, { latitude: 48 }), 422, "VALIDATION_FAILED");
    expect(manque.errors.map((e) => e.field)).toEqual(["longitude"]);

    await expectProblem(await envoyer(app, 1, "{ pas du json"), 400, "MALFORMED_JSON");
    await expectProblem(await envoyer(app, "abc", PARIS), 400, "INVALID_ID");

    expect(positionsEnBase(db, 1)).toEqual([PARIS]);
  });

  test("7. 50 positions d'affilée : 20 acceptées, puis 429 ; la position gardée est la 20e", async () => {
    const { db, app } = appLivreurs();
    const statuts = [];
    let premier429;
    for (let i = 1; i <= 50; i++) {
      const res = await envoyer(app, 1, { latitude: 48 + i / 1000, longitude: 2 });
      statuts.push(res.status);
      if (res.status === 429 && !premier429) premier429 = res;
    }

    expect(statuts.filter((s) => s === 200).length).toBe(20);
    expect(statuts.filter((s) => s === 429).length).toBe(30);
    expect(statuts.indexOf(429)).toBe(20); // la 21e est la première refusée
    expect(premier429.headers.get("retry-after")).toBe("15");
    await expectProblem(premier429, 429, "RATE_LIMITED");
    expect(positionsEnBase(db, 1)).toEqual([{ latitude: 48.02, longitude: 2 }]);
  });

  test("8. Les autres livreurs ne sont pas ralentis (même IP)", async () => {
    const { app } = appLivreurs();
    for (let i = 0; i < 25; i++) await envoyer(app, 1, PARIS);
    expect((await envoyer(app, 1, PARIS)).status).toBe(429);

    const autre = await envoyer(app, 2, LYON);
    expect(autre.status).toBe(200);
    expect(autre.headers.get("ratelimit-limit")).toBe("20");
    expect(autre.headers.get("ratelimit-remaining")).toBe("19");
    expect(await autre.json()).toMatchObject({ courierId: 2, ...LYON });
  });

  test("9. Les envois de positions ne consomment pas le quota de l'IP", async () => {
    const { app } = appLivreurs();
    for (let i = 0; i < 50; i++) await envoyer(app, 1, PARIS);

    const res = await call(app, "GET", "/v1/orders", { headers: { "x-client-test": IP } });
    expect(res.status).toBe(200);
    expect(res.headers.get("ratelimit-limit")).toBe("100");
    expect(res.headers.get("ratelimit-remaining")).toBe("99");
  });

  test("10. Une position refusée n'atteint pas la base", async () => {
    const journal = [];
    const { app } = appLivreurs({
      espion: (db) => {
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
    for (let i = 0; i < 20; i++) await envoyer(app, 1, PARIS);
    expect(journal.length).toBeGreaterThan(0); // l'espion fonctionne

    journal.length = 0;
    expect((await envoyer(app, 1, LYON)).status).toBe(429);
    expect(journal).toEqual([]);
  });

  test("11. À la minute suivante, le livreur peut de nouveau envoyer", async () => {
    const { db, app, horloge } = appLivreurs();
    for (let i = 0; i < 20; i++) await envoyer(app, 1, PARIS);
    expect((await envoyer(app, 1, LYON)).status).toBe(429);

    horloge.t = DEBUT + 15_000; // 10:01:00
    const res = await envoyer(app, 1, LYON);
    expect(res.status).toBe(200);
    expect(res.headers.get("ratelimit-remaining")).toBe("19");
    expect(positionsEnBase(db, 1)).toEqual([LYON]);
  });
});
