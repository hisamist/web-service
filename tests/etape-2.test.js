// Étape 2 : des erreurs qui disent la vérité (cas validés par l'équipe : 1 à 26).
// Format unique : Problem Details (RFC 9457), Content-Type application/problem+json.
import { describe, test, expect, beforeEach } from "bun:test";
import { makeTestApp, call } from "./fixtures.js";

let db, app;
beforeEach(() => {
  ({ db, app } = makeTestApp()); // base :memory: neuve pour chaque test
});

const CHAMPS_DE_BASE = ["code", "detail", "status", "title", "type"];

// "ORDER_NOT_FOUND" → "/problems/order-not-found" (décision Q1)
const typeAttendu = (code) => `/problems/${code.toLowerCase().replaceAll("_", "-")}`;

// Vérifie qu'une réponse est une erreur Problem Details complète, et renvoie son corps.
async function expectProblem(res, status, code) {
  expect(res.status).toBe(status);
  expect(res.headers.get("content-type")).toContain("application/problem+json");
  const body = await res.json();

  // Uniquement les champs prévus : les 5 de base, plus errors pour la validation.
  const cles = Object.keys(body).sort();
  expect(cles.filter((k) => k !== "errors")).toEqual(CHAMPS_DE_BASE);

  expect(body.status).toBe(status); // le corps répète le vrai code HTTP
  expect(body.code).toBe(code);
  expect(body.type).toBe(typeAttendu(code));
  expect(typeof body.title).toBe("string");
  expect(body.title.length).toBeGreaterThan(0);
  expect(typeof body.detail).toBe("string");
  expect(body.detail.length).toBeGreaterThan(0);
  return body;
}

// Vérifie que errors contient une entrée pour ce champ, et la renvoie.
function expectFieldError(body, field) {
  expect(Array.isArray(body.errors)).toBe(true);
  const e = body.errors.find((x) => x.field === field);
  expect(e).toBeDefined();
  expect(Object.keys(e).sort()).toEqual(["detail", "field"]);
  expect(e.detail.length).toBeGreaterThan(0);
  return e;
}

const nbCommandes = () => db.query("SELECT COUNT(*) AS n FROM orders").get().n; // 3 au départ
const nbPaiements = (orderId) => db.query("SELECT COUNT(*) AS n FROM payments WHERE order_id = ?").get(orderId).n;
const statutCommande = (orderId) => db.query("SELECT status FROM orders WHERE id = ?").get(orderId).status;

const json = (body) => ({ body });
const CLE = { "Idempotency-Key": "3f6c2a1e-8b4d-4c7a-9e21-5d0f7b8a1c34" };

// Envoie un corps brut avec le Content-Type choisi (pour JSON malformé, texte, corps vide).
const brut = (app, method, path, texte, contentType, headers = {}) =>
  app.handle(
    new Request(`http://localhost${path}`, {
      method,
      headers: { "content-type": contentType, ...headers },
      body: texte,
    }),
  );

describe("A. La même forme partout", () => {
  test("1. Trois erreurs différentes (404, 422, 400) ont exactement la même forme", async () => {
    const r404 = await call(app, "GET", "/v1/orders/999999");
    const r422 = await call(app, "POST", "/v1/restaurants/1/orders", json({ userId: 1, items: [] }));
    const r400 = await brut(app, "POST", "/v1/restaurants/1/orders", '{"userId": 1,', "application/json");

    const b404 = await expectProblem(r404, 404, "ORDER_NOT_FOUND");
    const b422 = await expectProblem(r422, 422, "VALIDATION_FAILED");
    const b400 = await expectProblem(r400, 400, "MALFORMED_JSON");

    const base = (b) => Object.keys(b).filter((k) => k !== "errors").sort();
    expect(base(b404)).toEqual(base(b422));
    expect(base(b422)).toEqual(base(b400));
  });
});

describe("B. Toutes les routes", () => {
  test("2. Route inconnue → 404 NOT_FOUND", async () => {
    await expectProblem(await call(app, "GET", "/v1/commandes"), 404, "NOT_FOUND");
  });

  test("3. Mauvaise méthode sur une route existante → 405 avec l'en-tête Allow", async () => {
    const del = await call(app, "DELETE", "/v1/orders/1");
    await expectProblem(del, 405, "METHOD_NOT_ALLOWED");
    expect(del.headers.get("allow")).toBe("GET");
    expect(db.query("SELECT id FROM orders WHERE id = 1").get()).not.toBeNull(); // rien n'a été supprimé

    const put = await call(app, "PUT", "/v1/restaurants/1/orders", json({ userId: 1, items: [] }));
    await expectProblem(put, 405, "METHOD_NOT_ALLOWED");
    expect(put.headers.get("allow")).toBe("POST");
  });

  test("4. Erreur imprévue → 500 INTERNAL_ERROR, sans aucun détail interne", async () => {
    db.exec("DROP TABLE order_items"); // on casse la base pour provoquer une erreur SQL
    const res = await call(app, "GET", "/v1/orders/1");

    expect(res.status).toBe(500);
    const texte = await res.clone().text();
    for (const fuite of ["no such table", "order_items", "SQLite", "SELECT", "Error:"]) {
      expect(texte).not.toContain(fuite);
    }
    expect(texte).not.toMatch(/at \S+:\d+/); // pas de trace de pile
    await expectProblem(res, 500, "INTERNAL_ERROR");
  });
});

describe("C. GET /v1/orders", () => {
  test("5. limit=abc ou limit=0 → 400 INVALID_PARAMETER sur le champ limit", async () => {
    for (const limit of ["abc", "0"]) {
      const body = await expectProblem(await call(app, "GET", `/v1/orders?limit=${limit}`), 400, "INVALID_PARAMETER");
      expectFieldError(body, "limit");
    }
  });

  test("6. cursor invalide → 400 INVALID_PARAMETER sur le champ cursor", async () => {
    const body = await expectProblem(await call(app, "GET", "/v1/orders?cursor=nimportequoi"), 400, "INVALID_PARAMETER");
    expectFieldError(body, "cursor");
  });
});

describe("D. GET /v1/orders/{id}", () => {
  test("7. Identifiant invalide (abc, 0, -1) → 400 INVALID_ID", async () => {
    for (const id of ["abc", "0", "-1"]) {
      await expectProblem(await call(app, "GET", `/v1/orders/${id}`), 400, "INVALID_ID");
    }
  });

  test("8. Commande inexistante → 404 ORDER_NOT_FOUND, le detail cite l'id", async () => {
    const body = await expectProblem(await call(app, "GET", "/v1/orders/999999"), 404, "ORDER_NOT_FOUND");
    expect(body.detail).toContain("999999");
  });
});

describe("E. POST /v1/restaurants/{id}/orders (aucune commande créée en cas d'erreur)", () => {
  const PANIER_OK = { userId: 1, items: [{ menuItemId: 1, quantity: 1 }] };

  test("9. Restaurant abc → 400 INVALID_ID", async () => {
    await expectProblem(await call(app, "POST", "/v1/restaurants/abc/orders", json(PANIER_OK)), 400, "INVALID_ID");
    expect(nbCommandes()).toBe(3);
  });

  test("10. JSON malformé ou corps vide → 400 MALFORMED_JSON, jamais 500", async () => {
    for (const texte of ['{"userId": 1,', ""]) {
      await expectProblem(await brut(app, "POST", "/v1/restaurants/1/orders", texte, "application/json"), 400, "MALFORMED_JSON");
    }
    expect(nbCommandes()).toBe(3);
  });

  test("11. Content-Type text/plain → 415 UNSUPPORTED_MEDIA_TYPE", async () => {
    const res = await brut(app, "POST", "/v1/restaurants/1/orders", JSON.stringify(PANIER_OK), "text/plain");
    await expectProblem(res, 415, "UNSUPPORTED_MEDIA_TYPE");
    expect(nbCommandes()).toBe(3);
  });

  test("12. Panier vide → 422 VALIDATION_FAILED, le message dit quoi corriger", async () => {
    const res = await call(app, "POST", "/v1/restaurants/1/orders", json({ userId: 1, items: [] }));
    const body = await expectProblem(res, 422, "VALIDATION_FAILED");
    const e = expectFieldError(body, "items");
    expect(e.detail).toContain("au moins 1 plat");
    expect(nbCommandes()).toBe(3);
  });

  test("13. Quantité 0 ou 51 → 422 sur le champ items[0].quantity", async () => {
    for (const quantity of [0, 51]) {
      const res = await call(app, "POST", "/v1/restaurants/1/orders", json({ userId: 1, items: [{ menuItemId: 1, quantity }] }));
      const body = await expectProblem(res, 422, "VALIDATION_FAILED");
      expectFieldError(body, "items[0].quantity");
    }
    expect(nbCommandes()).toBe(3);
  });

  test("14. userId absent ou de mauvais type → 422 sur le champ userId", async () => {
    for (const corps of [{ items: PANIER_OK.items }, { userId: "abc", items: PANIER_OK.items }]) {
      const body = await expectProblem(await call(app, "POST", "/v1/restaurants/1/orders", json(corps)), 422, "VALIDATION_FAILED");
      expectFieldError(body, "userId");
    }
    expect(nbCommandes()).toBe(3);
  });

  test("15. Restaurant inexistant → 404 RESTAURANT_NOT_FOUND", async () => {
    const body = await expectProblem(await call(app, "POST", "/v1/restaurants/99/orders", json(PANIER_OK)), 404, "RESTAURANT_NOT_FOUND");
    expect(body.detail).toContain("99");
    expect(nbCommandes()).toBe(3);
  });

  test("16. Utilisateur inconnu dans le corps → 422 USER_NOT_FOUND", async () => {
    const res = await call(app, "POST", "/v1/restaurants/1/orders", json({ ...PANIER_OK, userId: 999 }));
    const body = await expectProblem(res, 422, "USER_NOT_FOUND");
    expect(body.detail).toContain("999");
    expect(nbCommandes()).toBe(3);
  });

  test("17. Plat inexistant ou d'un autre restaurant → 422 MENU_ITEM_NOT_FOUND", async () => {
    for (const menuItemId of [999, 3]) {
      // le plat 3 existe, mais il appartient au restaurant 2
      const res = await call(app, "POST", "/v1/restaurants/1/orders", json({ userId: 1, items: [{ menuItemId, quantity: 1 }] }));
      const body = await expectProblem(res, 422, "MENU_ITEM_NOT_FOUND");
      expect(body.detail).toContain(String(menuItemId));
    }
    expect(nbCommandes()).toBe(3);
  });
});

describe("F. POST /v1/orders/{id}/payments (aucun paiement créé en cas d'erreur)", () => {
  const sansPaiement = () => {
    expect(nbPaiements(2)).toBe(0);
    expect(statutCommande(2)).toBe("pending");
  };

  test("18. Commande abc → 400 INVALID_ID", async () => {
    await expectProblem(await call(app, "POST", "/v1/orders/abc/payments", { headers: CLE, body: { method: "card" } }), 400, "INVALID_ID");
  });

  test("19. Sans Idempotency-Key → 400 IDEMPOTENCY_KEY_REQUIRED", async () => {
    await expectProblem(await call(app, "POST", "/v1/orders/2/payments", json({ method: "card" })), 400, "IDEMPOTENCY_KEY_REQUIRED");
    sansPaiement();
  });

  test("20. JSON malformé → 400 MALFORMED_JSON", async () => {
    await expectProblem(await brut(app, "POST", "/v1/orders/2/payments", '{"method":', "application/json", CLE), 400, "MALFORMED_JSON");
    sansPaiement();
  });

  test("21. Content-Type text/plain → 415 UNSUPPORTED_MEDIA_TYPE", async () => {
    await expectProblem(await brut(app, "POST", "/v1/orders/2/payments", '{"method":"card"}', "text/plain", CLE), 415, "UNSUPPORTED_MEDIA_TYPE");
    sansPaiement();
  });

  test("22. method différent de card, ou absent → 422 sur le champ method", async () => {
    for (const corps of [{ method: "cash" }, {}]) {
      const body = await expectProblem(await call(app, "POST", "/v1/orders/2/payments", { headers: CLE, body: corps }), 422, "VALIDATION_FAILED");
      expectFieldError(body, "method");
    }
    sansPaiement();
  });

  test("23. Commande inexistante → 404 ORDER_NOT_FOUND", async () => {
    await expectProblem(await call(app, "POST", "/v1/orders/999999/payments", { headers: CLE, body: { method: "card" } }), 404, "ORDER_NOT_FOUND");
    expect(db.query("SELECT COUNT(*) AS n FROM payments").get().n).toBe(1); // seul le paiement de départ
  });

  test("24. Commande déjà payée → 409 ORDER_ALREADY_PAID, toujours un seul paiement", async () => {
    const body = await expectProblem(await call(app, "POST", "/v1/orders/1/payments", { headers: CLE, body: { method: "card" } }), 409, "ORDER_ALREADY_PAID");
    expect(body.detail).toContain("1");
    expect(nbPaiements(1)).toBe(1);
  });
});

describe("G. GET /v1/users/{id}", () => {
  test("25. Identifiant invalide → 400 INVALID_ID", async () => {
    await expectProblem(await call(app, "GET", "/v1/users/abc"), 400, "INVALID_ID");
  });

  test("26. Utilisateur inexistant → 404 USER_NOT_FOUND", async () => {
    const body = await expectProblem(await call(app, "GET", "/v1/users/999"), 404, "USER_NOT_FOUND");
    expect(body.detail).toContain("999");
  });
});
