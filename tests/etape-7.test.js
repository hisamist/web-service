// Étape 7 : une évolution sans casse (codes promo). Cas validés par l'équipe : 1 à 12.
import { describe, test, expect, beforeEach } from "bun:test";
import { makeTestApp, call } from "./fixtures.js";

let db, app;
beforeEach(() => {
  ({ db, app } = makeTestApp());
  // Codes promo connus (table créée par src/db.js).
  db.exec(`
    INSERT INTO promo_codes (code, type, value, valid_from, valid_until) VALUES
      ('BIENVENUE10', 'percent', 10,   '2026-01-01T00:00:00Z', '2099-12-31T23:59:59Z'),
      ('MOINS5',      'amount',  500,  '2026-01-01T00:00:00Z', '2099-12-31T23:59:59Z'),
      ('TEST15',      'percent', 15,   '2026-01-01T00:00:00Z', '2099-12-31T23:59:59Z'),
      ('GROS',        'amount',  5000, '2026-01-01T00:00:00Z', '2099-12-31T23:59:59Z'),
      ('NOEL2025',    'percent', 20,   '2025-12-01T00:00:00Z', '2025-12-31T23:59:59Z'),
      ('FUTUR',       'percent', 30,   '2099-01-01T00:00:00Z', '2099-12-31T23:59:59Z');
  `);
});

// Les 8 clés d'une commande avant l'étape 7 (contrat 1.0.0).
const CLES_V1 = ["createdAt", "currency", "id", "items", "restaurantId", "status", "totalCents", "userId"];

// Panier de référence dans le restaurant 1 : 1 Burger (1190) + 1 Frites (350) = 1540.
const PANIER = [
  { menuItemId: 1, quantity: 1 },
  { menuItemId: 2, quantity: 1 },
];
const commander = (corps) => call(app, "POST", "/v1/restaurants/1/orders", { body: { userId: 1, ...corps } });
const nbCommandes = () => db.query("SELECT COUNT(*) AS n FROM orders").get().n;
const enBase = (id) =>
  db.query("SELECT total_cents, subtotal_cents, discount_cents, promo_code FROM orders WHERE id = ?").get(id);

// Vérifie un 201 avec code promo, en réponse et en base.
async function expectReduction(res, { code, sousTotal, reduction }) {
  expect(res.status).toBe(201);
  const body = await res.json();
  expect(body).toMatchObject({
    promoCode: code,
    subtotalCents: sousTotal,
    discountCents: reduction,
    totalCents: sousTotal - reduction,
  });
  expect(enBase(body.id)).toEqual({
    total_cents: sousTotal - reduction,
    subtotal_cents: sousTotal,
    discount_cents: reduction,
    promo_code: code,
  });
  return body;
}

// Vérifie un 422 au format Problem Details, sans commande créée.
async function expect422(res, code, avant) {
  expect(res.status).toBe(422);
  expect(res.headers.get("content-type")).toStartWith("application/problem+json");
  const body = await res.json();
  expect(body).toMatchObject({ status: 422, code });
  expect(body.type).toBe(`/problems/${code.toLowerCase().replaceAll("_", "-")}`);
  expect(body.title).toBeString();
  expect(body.errors.map((e) => e.field)).toContain("promoCode");
  expect(nbCommandes()).toBe(avant);
  return body;
}

describe("Étape 7 : codes promo, sans casser les applis installées", () => {
  test("1. Sans code : exactement la réponse d'avant (mêmes 8 clés), rien en base", async () => {
    const res = await commander({ items: PANIER });
    expect(res.status).toBe(201);
    const body = await res.json();

    expect(Object.keys(body).sort()).toEqual(CLES_V1);
    expect(body.totalCents).toBe(1540);
    expect(enBase(body.id)).toEqual({ total_cents: 1540, subtotal_cents: null, discount_cents: null, promo_code: null });
  });

  test("2. Pourcentage : BIENVENUE10 sur 1540 → réduction 154, total 1386", async () => {
    await expectReduction(await commander({ items: PANIER, promoCode: "BIENVENUE10" }), {
      code: "BIENVENUE10",
      sousTotal: 1540,
      reduction: 154,
    });
  });

  test("3. Insensible à la casse : bienvenue10 = BIENVENUE10", async () => {
    await expectReduction(await commander({ items: PANIER, promoCode: "bienvenue10" }), {
      code: "BIENVENUE10",
      sousTotal: 1540,
      reduction: 154,
    });
  });

  test("4. Montant fixe : MOINS5 → réduction 500, total 1040", async () => {
    await expectReduction(await commander({ items: PANIER, promoCode: "MOINS5" }), {
      code: "MOINS5",
      sousTotal: 1540,
      reduction: 500,
    });
  });

  test("5. Arrondi vers le bas : 15 % de 1190 = 178,5 → 178", async () => {
    await expectReduction(await commander({ items: [{ menuItemId: 1, quantity: 1 }], promoCode: "TEST15" }), {
      code: "TEST15",
      sousTotal: 1190,
      reduction: 178,
    });
  });

  test("6. Jamais un total négatif : -50 € sur 350 → réduction 350, total 0", async () => {
    await expectReduction(await commander({ items: [{ menuItemId: 2, quantity: 1 }], promoCode: "GROS" }), {
      code: "GROS",
      sousTotal: 350,
      reduction: 350,
    });
  });

  test("7. Code inconnu → 422 PROMO_CODE_INVALID, aucune commande créée", async () => {
    const avant = nbCommandes();
    const body = await expect422(await commander({ items: PANIER, promoCode: "INCONNU" }), "PROMO_CODE_INVALID", avant);
    expect(body.detail).toContain("INCONNU");
  });

  test("8. Code expiré ou pas encore valable → 422, aucune commande créée", async () => {
    const avant = nbCommandes();
    const expire = await expect422(await commander({ items: PANIER, promoCode: "NOEL2025" }), "PROMO_CODE_INVALID", avant);
    expect(expire.detail).toContain("2025-12-31T23:59:59Z");

    await expect422(await commander({ items: PANIER, promoCode: "FUTUR" }), "PROMO_CODE_INVALID", avant);
  });

  test("9. Mauvaise forme (nombre, chaîne vide) → 422 VALIDATION_FAILED sur promoCode", async () => {
    const avant = nbCommandes();
    await expect422(await commander({ items: PANIER, promoCode: 123 }), "VALIDATION_FAILED", avant);
    await expect422(await commander({ items: PANIER, promoCode: "" }), "VALIDATION_FAILED", avant);
  });

  test("10. Consultation : le détail montre la réduction, la liste garde son résumé", async () => {
    const { id } = await (await commander({ items: PANIER, promoCode: "BIENVENUE10" })).json();

    const detail = await (await call(app, "GET", `/v1/orders/${id}`)).json();
    expect(detail).toMatchObject({ promoCode: "BIENVENUE10", subtotalCents: 1540, discountCents: 154, totalCents: 1386 });

    const liste = await (await call(app, "GET", "/v1/orders")).json();
    const resume = liste.data.find((o) => o.id === id);
    expect(resume.totalCents).toBe(1386);
    expect(Object.keys(resume).sort()).toEqual(["createdAt", "currency", "id", "restaurantId", "status", "totalCents"]);
  });

  test("11. Le paiement débite le montant réduit", async () => {
    const { id } = await (await commander({ items: PANIER, promoCode: "BIENVENUE10" })).json();

    const res = await call(app, "POST", `/v1/orders/${id}/payments`, {
      headers: { "Idempotency-Key": "k-etape-7" },
      body: { method: "card" },
    });
    expect(res.status).toBe(201);
    expect((await res.json()).amountCents).toBe(1386);
    expect(db.query("SELECT amount_cents FROM payments WHERE order_id = ?").get(id).amount_cents).toBe(1386);
  });

  test("12. Les commandes d'avant ne changent pas : GET /v1/orders/1 identique", async () => {
    const body = await (await call(app, "GET", "/v1/orders/1")).json();
    expect(body).toEqual({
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
  });
});
