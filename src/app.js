import { Elysia, t } from "elysia";

const DEFAULT_LIMIT = 20; // contrat : 20 par défaut
const MAX_LIMIT = 100; // contrat : 100 au maximum (valeur à confirmer à l'étape 3)

// Date ISO 8601 UTC sans millisecondes : "2026-11-20T18:30:00Z"
const isoNow = () => new Date().toISOString().replace(/\.\d{3}Z$/, "Z");

// Erreur au format actuel du contrat. Le format définitif (Problem Details) est choisi à l'étape 2.
const erreur = (code, message) => ({ error: { code, message } });

// Identifiant de chemin : entier ≥ 1, sinon null.
// On ne passe pas par t.Numeric d'Elysia : avec le routeur natif de Bun 1.2, l'objet params
// est figé et la conversion d'Elysia plante en 500 (voir DECISIONS.md). On convertit donc nous-mêmes.
const parseId = (texte) => (/^[1-9]\d{0,15}$/.test(texte) ? Number(texte) : null);
const idInvalide = (status) =>
  status(400, erreur("INVALID_ID", "L'identifiant doit être un entier supérieur ou égal à 1."));

// Curseur opaque : base64url de { id } de la dernière commande de la page.
const encodeCursor = (id) => Buffer.from(JSON.stringify({ id })).toString("base64url");
function decodeCursor(cursor) {
  try {
    const { id } = JSON.parse(Buffer.from(cursor, "base64url").toString());
    return Number.isInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}

// DTO : chaque champ qui sort est choisi ici, un par un.
// Une colonne ajoutée en base demain ne sortira pas par accident.
const toOrderSummary = (o) => ({
  id: o.id,
  restaurantId: o.restaurant_id,
  status: o.status,
  totalCents: o.total_cents,
  currency: o.currency,
  createdAt: o.created_at,
});

const toOrder = (o, lignes) => ({
  id: o.id,
  restaurantId: o.restaurant_id,
  userId: o.user_id,
  status: o.status,
  items: lignes.map((l) => ({
    menuItemId: l.menu_item_id,
    name: l.name,
    quantity: l.quantity,
    unitPriceCents: l.unit_price_cents,
  })),
  totalCents: o.total_cents,
  currency: o.currency,
  createdAt: o.created_at,
});

const toPayment = (p) => ({
  id: p.id,
  orderId: p.order_id,
  amountCents: p.amount_cents,
  currency: p.currency,
  status: p.status,
  createdAt: p.created_at,
});

const toUserProfile = (u) => ({ id: u.id, firstName: u.first_name, createdAt: u.created_at });

// D3 : l'app reçoit sa base en paramètre → les tests passent une base :memory:.
export function createApp(db) {
  // Requêtes préparées une seule fois.
  const sql = {
    // LIMIT dans le SQL : on ne lit que la page demandée (+1 ligne pour savoir s'il y a une suite).
    premierePage: db.prepare(
      `SELECT id, restaurant_id, status, total_cents, currency, created_at
       FROM orders ORDER BY id DESC LIMIT ?`,
    ),
    pageSuivante: db.prepare(
      `SELECT id, restaurant_id, status, total_cents, currency, created_at
       FROM orders WHERE id < ? ORDER BY id DESC LIMIT ?`,
    ),
    commande: db.prepare("SELECT * FROM orders WHERE id = ?"),
    lignes: db.prepare("SELECT * FROM order_items WHERE order_id = ? ORDER BY id"),
    restaurant: db.prepare("SELECT id FROM restaurants WHERE id = ?"),
    utilisateurExiste: db.prepare("SELECT id FROM users WHERE id = ?"),
    // Seules les colonnes publiques sont lues : email, phone et password_hash ne quittent pas la base.
    profil: db.prepare("SELECT id, first_name, created_at FROM users WHERE id = ?"),
    plat: db.prepare("SELECT id, name, price_cents FROM menu_items WHERE id = ? AND restaurant_id = ?"),
    insertCommande: db.prepare(
      `INSERT INTO orders (restaurant_id, user_id, status, total_cents, currency, created_at)
       VALUES (?, ?, 'pending', ?, 'EUR', ?) RETURNING *`,
    ),
    insertLigne: db.prepare(
      `INSERT INTO order_items (order_id, menu_item_id, name, quantity, unit_price_cents)
       VALUES (?, ?, ?, ?, ?) RETURNING *`,
    ),
    insertPaiement: db.prepare(
      `INSERT INTO payments (order_id, amount_cents, currency, status, created_at)
       VALUES (?, ?, ?, 'succeeded', ?) RETURNING *`,
    ),
    marquerPayee: db.prepare("UPDATE orders SET status = 'paid' WHERE id = ?"),
  };

  // Transactions : la commande et ses lignes (ou le paiement et le statut) sont écrits ensemble, ou pas du tout.
  const creerCommande = db.transaction((restaurantId, userId, lignes) => {
    const total = lignes.reduce((s, l) => s + l.price_cents * l.quantity, 0);
    const commande = sql.insertCommande.get(restaurantId, userId, total, isoNow());
    const lignesEnBase = lignes.map((l) =>
      sql.insertLigne.get(commande.id, l.id, l.name, l.quantity, l.price_cents),
    );
    return toOrder(commande, lignesEnBase);
  });

  const payerCommande = db.transaction((commande) => {
    const paiement = sql.insertPaiement.get(commande.id, commande.total_cents, commande.currency, isoNow());
    sql.marquerPayee.run(commande.id);
    return toPayment(paiement);
  });

  return (
    new Elysia({ prefix: "/v1" })
      // 1. Lister les commandes : la plus récente d'abord, pagination par curseur
      .get(
        "/orders",
        ({ query, status }) => {
          const limit = Math.min(query.limit ?? DEFAULT_LIMIT, MAX_LIMIT); // plafonnée, jamais refusée
          let lignes;
          if (query.cursor === undefined) {
            lignes = sql.premierePage.all(limit + 1);
          } else {
            const apresId = decodeCursor(query.cursor);
            if (apresId === null)
              return status(400, erreur("INVALID_PARAMETER", "Le paramètre cursor est invalide."));
            lignes = sql.pageSuivante.all(apresId, limit + 1);
          }
          const ilResteUnePage = lignes.length > limit;
          const page = lignes.slice(0, limit);
          return {
            data: page.map(toOrderSummary),
            nextCursor: ilResteUnePage ? encodeCursor(page.at(-1).id) : null,
          };
        },
        {
          // Dans la query, t.Numeric fonctionne (l'objet query n'est pas figé, contrairement à params).
          query: t.Object({
            limit: t.Optional(t.Numeric({ minimum: 1, multipleOf: 1 })),
            cursor: t.Optional(t.String()),
          }),
        },
      )

      // 2. Consulter une commande
      .get("/orders/:orderId", ({ params, status }) => {
        const orderId = parseId(params.orderId);
        if (orderId === null) return idInvalide(status);

        const commande = sql.commande.get(orderId);
        if (!commande) return status(404, erreur("ORDER_NOT_FOUND", `La commande ${orderId} n'existe pas.`));
        return toOrder(commande, sql.lignes.all(orderId));
      })

      // 3. Créer une commande dans un restaurant : 201 + Location, prix calculés par le serveur
      .post(
        "/restaurants/:restaurantId/orders",
        ({ params, body, status, set }) => {
          const restaurantId = parseId(params.restaurantId);
          if (restaurantId === null) return idInvalide(status);

          if (!sql.restaurant.get(restaurantId))
            return status(404, erreur("RESTAURANT_NOT_FOUND", `Le restaurant ${restaurantId} n'existe pas.`));
          if (!sql.utilisateurExiste.get(body.userId))
            return status(404, erreur("USER_NOT_FOUND", `L'utilisateur ${body.userId} n'existe pas.`));

          // Le prix vient du menu, jamais du client (un totalCents envoyé est ignoré : test 8).
          const lignes = [];
          for (const { menuItemId, quantity } of body.items) {
            const plat = sql.plat.get(menuItemId, restaurantId);
            if (!plat)
              return status(
                404,
                erreur("MENU_ITEM_NOT_FOUND", `Le plat ${menuItemId} n'existe pas dans le restaurant ${restaurantId}.`),
              );
            lignes.push({ ...plat, quantity });
          }

          const commande = creerCommande(restaurantId, body.userId, lignes);
          set.headers["location"] = `/v1/orders/${commande.id}`;
          return status(201, commande);
        },
        {
          // Schéma du contrat (CreateOrderRequest). Les champs inconnus (ex. totalCents) sont retirés par Elysia.
          body: t.Object({
            userId: t.Integer({ minimum: 1 }),
            items: t.Array(
              t.Object({
                menuItemId: t.Integer({ minimum: 1 }),
                quantity: t.Integer({ minimum: 1, maximum: 50 }),
              }),
              { minItems: 1 },
            ),
          }),
        },
      )

      // 4. Payer une commande (D2 : paiement simple ; le rejeu avec la même clé arrive à l'étape 4)
      .post(
        "/orders/:orderId/payments",
        ({ params, headers, status }) => {
          const orderId = parseId(params.orderId);
          if (orderId === null) return idInvalide(status);

          if (!headers["idempotency-key"])
            return status(
              400,
              erreur("IDEMPOTENCY_KEY_REQUIRED", "L'en-tête Idempotency-Key est obligatoire pour payer une commande."),
            );

          const commande = sql.commande.get(orderId);
          if (!commande) return status(404, erreur("ORDER_NOT_FOUND", `La commande ${orderId} n'existe pas.`));
          if (commande.status === "paid")
            return status(409, erreur("ORDER_ALREADY_PAID", `La commande ${orderId} est déjà payée.`));

          return status(201, payerCommande(commande));
        },
        { body: t.Object({ method: t.Literal("card") }) },
      )

      // 5. Consulter le profil public d'un utilisateur
      .get("/users/:userId", ({ params, status }) => {
        const userId = parseId(params.userId);
        if (userId === null) return idInvalide(status);

        const utilisateur = sql.profil.get(userId);
        if (!utilisateur) return status(404, erreur("USER_NOT_FOUND", `L'utilisateur ${userId} n'existe pas.`));
        return toUserProfile(utilisateur);
      })
  );
}
