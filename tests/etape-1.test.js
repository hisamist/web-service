// Étape 1 : les cinq routes qui marchent (cas validés par l'équipe : 1 à 8).
import { describe, test, expect, beforeEach } from "bun:test";
import { makeTestApp, call, ISO_UTC, LEA } from "./fixtures.js";
import { openDb } from "../src/db.js";
import { seed } from "../src/seed.js";

let db, app;
beforeEach(() => {
  ({ db, app } = makeTestApp()); // base :memory: neuve pour chaque test (D4)
});

describe("Étape 1 : les cinq routes", () => {
  test("1. GET /v1/orders liste les commandes, la plus récente d'abord, au format du contrat", async () => {
    const res = await call(app, "GET", "/v1/orders");

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    const body = await res.json();

    expect(body.data.map((o) => o.id)).toEqual([3, 2, 1]);
    for (const o of body.data) {
      expect(Object.keys(o).sort()).toEqual(["createdAt", "currency", "id", "restaurantId", "status", "totalCents"]);
      expect(Number.isInteger(o.totalCents)).toBe(true);
      expect(o.currency).toBe("EUR");
      expect(o.createdAt).toMatch(ISO_UTC);
    }
    expect(body.data[2]).toEqual({
      id: 1,
      restaurantId: 1,
      status: "paid",
      totalCents: 1540,
      currency: "EUR",
      createdAt: "2026-11-01T12:00:00Z",
    });
    expect(body).toHaveProperty("nextCursor"); // nom du contrat actuel (décision D5 en attente)
  });

  test("2. GET /v1/orders/{id} renvoie la commande avec ses plats, total = somme des lignes", async () => {
    const res = await call(app, "GET", "/v1/orders/1");

    expect(res.status).toBe(200);
    const order = await res.json();
    expect(order).toEqual({
      id: 1,
      restaurantId: 1,
      userId: 1,
      status: "paid",
      items: [
        { menuItemId: 1, name: "Burger", quantity: 1, unitPriceCents: 1190 },
        { menuItemId: 2, name: "Frites", quantity: 1, unitPriceCents: 350 },
      ],
      totalCents: 1540,
      currency: "EUR",
      createdAt: "2026-11-01T12:00:00Z",
    });
    const sum = order.items.reduce((s, i) => s + i.quantity * i.unitPriceCents, 0);
    expect(order.totalCents).toBe(sum);
  });

  test("3. POST /v1/restaurants/{id}/orders crée la commande : 201, Location, total calculé, ligne en base", async () => {
    const res = await call(app, "POST", "/v1/restaurants/1/orders", {
      body: { userId: 1, items: [{ menuItemId: 1, quantity: 2 }, { menuItemId: 2, quantity: 1 }] },
    });

    expect(res.status).toBe(201); // 201 Created, pas 200
    const order = await res.json();
    expect(res.headers.get("location")).toBe(`/v1/orders/${order.id}`);
    expect(order).toMatchObject({
      restaurantId: 1,
      userId: 1,
      status: "pending",
      totalCents: 2 * 1190 + 350, // 2730
      currency: "EUR",
      items: [
        { menuItemId: 1, name: "Burger", quantity: 2, unitPriceCents: 1190 },
        { menuItemId: 2, name: "Frites", quantity: 1, unitPriceCents: 350 },
      ],
    });
    expect(order.createdAt).toMatch(ISO_UTC);

    // État de la base : la commande et ses 2 lignes existent vraiment.
    const row = db.query("SELECT * FROM orders WHERE id = ?").get(order.id);
    expect(row).toMatchObject({ restaurant_id: 1, user_id: 1, status: "pending", total_cents: 2730 });
    expect(db.query("SELECT COUNT(*) AS n FROM order_items WHERE order_id = ?").get(order.id).n).toBe(2);
  });

  test("4. POST /v1/orders/{id}/payments paie la commande : 201, montant = total, 1 paiement en base, commande payée", async () => {
    const res = await call(app, "POST", "/v1/orders/2/payments", {
      headers: { "Idempotency-Key": "3f6c2a1e-8b4d-4c7a-9e21-5d0f7b8a1c34" },
      body: { method: "card" },
    });

    expect(res.status).toBe(201);
    const payment = await res.json();
    expect(Object.keys(payment).sort()).toEqual(["amountCents", "createdAt", "currency", "id", "orderId", "status"]);
    expect(payment).toMatchObject({ orderId: 2, amountCents: 1200, currency: "EUR", status: "succeeded" });
    expect(payment.createdAt).toMatch(ISO_UTC);

    expect(db.query("SELECT COUNT(*) AS n FROM payments WHERE order_id = 2").get().n).toBe(1);
    expect(db.query("SELECT status FROM orders WHERE id = 2").get().status).toBe("paid");
  });

  test("5. GET /v1/users/{id} renvoie uniquement id, firstName, createdAt (ni email, ni téléphone, ni mot de passe)", async () => {
    const res = await call(app, "GET", "/v1/users/1");

    expect(res.status).toBe(200);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ id: 1, firstName: "Léa", createdAt: "2025-03-14T09:12:00Z" });
    // Ni les valeurs, ni les noms de champs sensibles n'apparaissent dans la réponse brute.
    for (const leak of [LEA.email, LEA.phone, LEA.passwordHash, "email", "phone", "password"]) {
      expect(text).not.toContain(leak);
    }
  });

  test("6. Les routes n'existent que sous /v1 : GET /orders sans version → 404", async () => {
    const sansVersion = await call(app, "GET", "/orders");
    expect(sansVersion.status).toBe(404);

    const avecVersion = await call(app, "GET", "/v1/orders");
    expect(avecVersion.status).toBe(200);
  });

  test("7. Le seed crée au moins 20 restaurants et 5 000 commandes cohérentes, identiques à chaque exécution", () => {
    const a = openDb(":memory:");
    seed(a);

    const count = (t) => a.query(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
    expect(count("restaurants")).toBeGreaterThanOrEqual(20);
    expect(count("orders")).toBeGreaterThanOrEqual(5000);

    // Chaque commande a au moins une ligne, et son total = somme de ses lignes.
    const incoherentes = a
      .query(
        `SELECT o.id FROM orders o
         LEFT JOIN order_items i ON i.order_id = o.id
         GROUP BY o.id
         HAVING COUNT(i.id) = 0 OR o.total_cents <> SUM(i.quantity * i.unit_price_cents)`,
      )
      .all();
    expect(incoherentes).toEqual([]);

    // D1 : graine fixe → deux seeds donnent exactement les mêmes totaux.
    const b = openDb(":memory:");
    seed(b);
    const totals = (d) => d.query("SELECT group_concat(total_cents) AS t FROM (SELECT total_cents FROM orders ORDER BY id)").get().t;
    expect(totals(b)).toBe(totals(a));
  });

  test("8. Un prix envoyé par le client est ignoré : le total renvoyé et stocké vient du menu", async () => {
    const res = await call(app, "POST", "/v1/restaurants/1/orders", {
      body: {
        userId: 1,
        totalCents: 1, // tentative de fixer le prix
        items: [{ menuItemId: 1, quantity: 2, unitPriceCents: 1 }],
      },
    });

    expect(res.status).toBe(201);
    const order = await res.json();
    expect(order.totalCents).toBe(2 * 1190); // 2380, pas 1
    expect(order.items[0].unitPriceCents).toBe(1190);
    expect(db.query("SELECT total_cents FROM orders WHERE id = ?").get(order.id).total_cents).toBe(2380);
    expect(db.query("SELECT unit_price_cents FROM order_items WHERE order_id = ?").get(order.id).unit_price_cents).toBe(1190);
  });
});
