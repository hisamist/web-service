// Étape 4 : un paiement qu'on peut rejouer (cas validés par l'équipe : 1 à 12).
// Données de test : commande 1 payée (1540 c), commandes 2 (1200 c) et 3 (2380 c) en attente.
import { describe, test, expect, beforeEach } from "bun:test";
import { makeTestApp } from "./fixtures.js";

let db, app;
beforeEach(() => {
  ({ db, app } = makeTestApp()); // base :memory: neuve pour chaque test
});

const K1 = "3f6c2a1e-8b4d-4c7a-9e21-5d0f7b8a1c34";
const K2 = "9b2e7d40-1c3f-4a8e-b6d5-0e4f2a7c9d11";

// Envoie un paiement. `corps` peut être un objet (envoyé en JSON) ou un texte brut.
function payer(orderId, cle, corps = { method: "card" }) {
  const headers = { "content-type": "application/json" };
  if (cle !== undefined) headers["idempotency-key"] = cle;
  return app.handle(
    new Request(`http://localhost/v1/orders/${orderId}/payments`, {
      method: "POST",
      headers,
      body: typeof corps === "string" ? corps : JSON.stringify(corps),
    }),
  );
}

const nbPaiements = (orderId) => db.query("SELECT COUNT(*) AS n FROM payments WHERE order_id = ?").get(orderId).n;
const nbPaiementsTotal = () => db.query("SELECT COUNT(*) AS n FROM payments").get().n; // 1 au départ (commande 1)
const statut = (orderId) => db.query("SELECT status FROM orders WHERE id = ?").get(orderId).status;
const nbCles = () => db.query("SELECT COUNT(*) AS n FROM idempotency_keys").get().n;

// Réponse réduite à ce que voit le client : statut, Content-Type et corps.
const lire = async (res) => ({ status: res.status, type: res.headers.get("content-type"), body: await res.json() });

describe("Étape 4 : les résultats attendus du TP", () => {
  test("1. Même paiement envoyé 3 fois avec la même clé : 3 réponses identiques, 1 seul paiement en base", async () => {
    const r1 = await lire(await payer(2, K1));
    const r2 = await lire(await payer(2, K1));
    const r3 = await lire(await payer(2, K1));

    expect(r1.status).toBe(201);
    expect(r1.body).toMatchObject({ orderId: 2, amountCents: 1200, currency: "EUR", status: "succeeded" });
    expect(r2).toEqual(r1); // même statut, même Content-Type, même corps (même id, même createdAt)
    expect(r3).toEqual(r1);

    expect(nbPaiements(2)).toBe(1);
    expect(statut(2)).toBe("paid");
  });

  test("2. Une autre clé pour une autre commande : un nouveau paiement", async () => {
    const a = await lire(await payer(2, K1));
    const b = await lire(await payer(3, K2));

    expect(b.status).toBe(201);
    expect(b.body).toMatchObject({ orderId: 3, amountCents: 2380 });
    expect(b.body.id).not.toBe(a.body.id);
    expect(nbPaiementsTotal()).toBe(1 + 2);
    expect(statut(3)).toBe("paid");
  });

  test("3. Sans clé : refusé avec un message clair, rien n'est payé", async () => {
    const r = await lire(await payer(2, undefined));

    expect(r.status).toBe(400);
    expect(r.type).toContain("application/problem+json");
    expect(r.body.code).toBe("IDEMPOTENCY_KEY_REQUIRED");
    expect(r.body.detail).toContain("Idempotency-Key");
    expect(nbPaiements(2)).toBe(0);
    expect(statut(2)).toBe("pending");
  });
});

describe("Étape 4 : les règles de la clé", () => {
  test("4. Nouvelle clé sur une commande déjà payée → 409, toujours un seul paiement", async () => {
    await payer(2, K1);
    const r = await lire(await payer(2, K2));

    expect(r.status).toBe(409);
    expect(r.body.code).toBe("ORDER_ALREADY_PAID");
    expect(nbPaiements(2)).toBe(1);
  });

  test("5. Même clé pour une autre commande → 422 IDEMPOTENCY_KEY_REUSED, l'autre commande n'est pas payée", async () => {
    await payer(2, K1);
    const r = await lire(await payer(3, K1));

    expect(r.status).toBe(422);
    expect(r.type).toContain("application/problem+json");
    expect(r.body.code).toBe("IDEMPOTENCY_KEY_REUSED");
    expect(nbPaiements(3)).toBe(0);
    expect(statut(3)).toBe("pending");
  });

  test("6. Même clé avec un autre corps → 422 ; même JSON écrit autrement → même réponse", async () => {
    const premier = await lire(await payer(2, K1, { method: "card", note: "porte B" }));
    expect(premier.status).toBe(201);

    // Même contenu, autres espaces et autre ordre des champs : c'est la même requête.
    const memeJson = await lire(await payer(2, K1, '{ "note" : "porte B",  "method" : "card" }'));
    expect(memeJson).toEqual(premier);

    // Contenu différent (le champ note a disparu) : la clé a déjà servi pour autre chose.
    const autre = await lire(await payer(2, K1, { method: "card" }));
    expect(autre.status).toBe(422);
    expect(autre.body.code).toBe("IDEMPOTENCY_KEY_REUSED");

    expect(nbPaiements(2)).toBe(1);
  });

  test("7. Clé de 256 caractères → 400 INVALID_IDEMPOTENCY_KEY ; 255 caractères → accepté", async () => {
    const tropLongue = await lire(await payer(2, "k".repeat(256)));
    expect(tropLongue.status).toBe(400);
    expect(tropLongue.body.code).toBe("INVALID_IDEMPOTENCY_KEY");
    expect(nbPaiements(2)).toBe(0);

    const limite = await lire(await payer(2, "k".repeat(255)));
    expect(limite.status).toBe(201);
    expect(nbPaiements(2)).toBe(1);
  });

  test("8. Une erreur n'est pas mémorisée : après correction, la même clé fonctionne", async () => {
    const erreur = await lire(await payer(2, K1, { method: "cash" }));
    expect(erreur.status).toBe(422);
    expect(erreur.body.code).toBe("VALIDATION_FAILED");

    const corrige = await lire(await payer(2, K1, { method: "card" }));
    expect(corrige.status).toBe(201);
    expect(nbPaiements(2)).toBe(1);
  });
});

describe("Étape 4 : robustesse", () => {
  test("9. Échec en cours de route : ni paiement fantôme, ni clé enregistrée ; le nouvel essai réussit", async () => {
    // Panne simulée : « marquer la commande payée » échoue, APRÈS la création du paiement.
    db.exec(`CREATE TRIGGER panne BEFORE UPDATE OF status ON orders
             BEGIN SELECT RAISE(ABORT, 'panne simulée'); END;`);

    const panne = await payer(2, K1);
    expect(panne.status).toBe(500);
    expect(nbPaiements(2)).toBe(0); // la transaction a tout annulé
    expect(nbCles()).toBe(0);
    expect(statut(2)).toBe("pending");

    db.exec("DROP TRIGGER panne");
    const reessai = await lire(await payer(2, K1));
    expect(reessai.status).toBe(201);
    expect(nbPaiements(2)).toBe(1);
  });

  test("10. Après 24 heures, la clé est oubliée : le même envoi est traité comme une nouvelle clé", async () => {
    const premier = await lire(await payer(2, K1));
    expect(premier.status).toBe(201);

    const ilYa25h = new Date(Date.now() - 25 * 3600 * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
    db.query("UPDATE idempotency_keys SET created_at = ? WHERE key = ?").run(ilYa25h, K1);

    const apres = await lire(await payer(2, K1));
    expect(apres.status).toBe(409); // plus de rejeu : la commande est déjà payée
    expect(apres.body.code).toBe("ORDER_ALREADY_PAID");
    expect(nbPaiements(2)).toBe(1);
  });

  test("11. La clé est stockée en base avec la réponse renvoyée", async () => {
    const r = await lire(await payer(2, K1));
    const ligne = db.query("SELECT * FROM idempotency_keys WHERE key = ?").get(K1);

    expect(ligne).not.toBeNull();
    expect(ligne.status_code).toBe(201);
    expect(JSON.parse(ligne.response_body)).toEqual(r.body);
    expect(ligne.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  });

  test("12. Trois envois simultanés avec la même clé : 1 seul paiement, 3 réponses identiques", async () => {
    const reponses = await Promise.all([payer(2, K1), payer(2, K1), payer(2, K1)]);
    const [a, b, c] = await Promise.all(reponses.map(lire));

    expect(a.status).toBe(201);
    expect(b).toEqual(a);
    expect(c).toEqual(a);
    expect(nbPaiements(2)).toBe(1);
  });
});
