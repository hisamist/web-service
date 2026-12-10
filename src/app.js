import { Elysia } from "elysia";
import { problem, validationFailed } from "./problems.js";

const DEFAULT_LIMIT = 20; // contrat : 20 par défaut
const MAX_LIMIT = 50; // étape 3 (Q2) : 50 au maximum, une demande plus grande est plafonnée

// Date ISO 8601 UTC sans millisecondes : "2026-11-20T18:30:00Z"
const isoNow = () => new Date().toISOString().replace(/\.\d{3}Z$/, "Z");

// ---------------------------------------------------------------------------
// Lecture et validation des entrées.
// Ordre des vérifications (décision Q9) : forme de la requête → existence → état.
// Une requête invalide ne lit donc jamais la base.
// ---------------------------------------------------------------------------

// Entier ≥ 1 écrit en texte ("42"), sinon null.
// On ne passe pas par t.Numeric d'Elysia sur params : avec le routeur natif de Bun 1.2,
// l'objet params est figé et la conversion plante en 500 (voir DECISIONS.md).
const parseId = (texte) => (/^[1-9]\d{0,15}$/.test(texte) ? Number(texte) : null);

const idInvalide = (texte) =>
  problem(400, "INVALID_ID", `L'identifiant doit être un entier supérieur ou égal à 1 (reçu : ${texte}).`);

// Lit le corps JSON d'un POST : 415 si ce n'est pas du JSON, 400 s'il est illisible.
// Renvoie { corps } ou { erreur } (une réponse Problem Details prête à renvoyer).
async function lireCorpsJson(request) {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
    return {
      erreur: problem(
        415,
        "UNSUPPORTED_MEDIA_TYPE",
        "Le corps doit être envoyé en JSON avec l'en-tête Content-Type: application/json.",
      ),
    };
  }
  const texte = await request.text();
  try {
    return { corps: JSON.parse(texte) }; // un corps vide ("") est aussi illisible
  } catch {
    return { erreur: problem(400, "MALFORMED_JSON", "Le corps de la requête n'est pas un JSON valide.") };
  }
}

const estObjet = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const estEntierEntre = (v, min, max = Number.MAX_SAFE_INTEGER) => Number.isInteger(v) && v >= min && v <= max;

// Règles du corps de création de commande (schéma CreateOrderRequest du contrat).
// Renvoie la liste des champs fautifs, vide si tout va bien. Les champs inconnus (ex. totalCents) sont ignorés.
function erreursCommande(corps) {
  if (!estObjet(corps)) return [{ field: "body", detail: "doit être un objet JSON" }];
  const errors = [];

  if (corps.userId === undefined) errors.push({ field: "userId", detail: "est obligatoire" });
  else if (!estEntierEntre(corps.userId, 1)) errors.push({ field: "userId", detail: "doit être un entier supérieur ou égal à 1" });

  if (corps.items === undefined) errors.push({ field: "items", detail: "est obligatoire" });
  else if (!Array.isArray(corps.items)) errors.push({ field: "items", detail: "doit être une liste de plats" });
  else if (corps.items.length === 0) errors.push({ field: "items", detail: "doit contenir au moins 1 plat" });
  else
    corps.items.forEach((item, i) => {
      if (!estObjet(item)) return errors.push({ field: `items[${i}]`, detail: "doit être un objet { menuItemId, quantity }" });
      if (!estEntierEntre(item.menuItemId, 1))
        errors.push({ field: `items[${i}].menuItemId`, detail: "doit être un entier supérieur ou égal à 1" });
      if (!estEntierEntre(item.quantity, 1, 50))
        errors.push({ field: `items[${i}].quantity`, detail: "doit être un entier entre 1 et 50" });
    });

  return errors;
}

// Règles du corps de paiement (schéma PaymentRequest du contrat).
function erreursPaiement(corps) {
  if (!estObjet(corps)) return [{ field: "body", detail: "doit être un objet JSON" }];
  if (corps.method === undefined) return [{ field: "method", detail: 'est obligatoire (valeur acceptée : "card")' }];
  if (corps.method !== "card") return [{ field: "method", detail: 'doit valoir "card"' }];
  return [];
}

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

// ---------------------------------------------------------------------------
// DTO : chaque champ qui sort est choisi ici, un par un.
// Une colonne ajoutée en base demain ne sortira pas par accident.
// ---------------------------------------------------------------------------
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

  // Méthodes acceptées par une URL, calculées depuis les routes déclarées (pour le 405 + Allow).
  const methodesAcceptees = (chemin) =>
    app.routes
      .filter((r) => new RegExp("^" + r.path.replace(/:[^/]+/g, "[^/]+") + "$").test(chemin))
      .map((r) => r.method);

  const app = new Elysia({ prefix: "/v1" })
    // Gestionnaire d'erreurs global : tout ce qui n'a pas été traité dans une route passe ici.
    .onError(({ code, error, request }) => {
      const { pathname } = new URL(request.url);

      if (code === "NOT_FOUND") {
        // L'URL existe avec une autre méthode → 405 + Allow ; sinon la route n'existe pas → 404.
        const methodes = methodesAcceptees(pathname);
        if (methodes.length > 0) {
          const allow = methodes.join(", ");
          return problem(
            405,
            "METHOD_NOT_ALLOWED",
            `La méthode ${request.method} n'est pas autorisée sur ${pathname}. Méthodes acceptées : ${allow}.`,
            { headers: { allow } },
          );
        }
        return problem(404, "NOT_FOUND", `La route ${request.method} ${pathname} n'existe pas.`);
      }

      // Erreur imprévue : le détail reste dans les logs du serveur, jamais dans la réponse.
      console.error(`[500] ${request.method} ${pathname}`, error);
      return problem(500, "INTERNAL_ERROR", "Une erreur imprévue est survenue. Réessayez plus tard.");
    })

    // 1. Lister les commandes : la plus récente d'abord, pagination par curseur
    .get("/orders", ({ query }) => {
      let limit = DEFAULT_LIMIT;
      if (query.limit !== undefined) {
        if (!/^[1-9]\d*$/.test(query.limit))
          return problem(400, "INVALID_PARAMETER", "Le paramètre limit doit être un entier supérieur ou égal à 1.", {
            errors: [{ field: "limit", detail: "doit être un entier supérieur ou égal à 1" }],
          });
        limit = Math.min(Number(query.limit), MAX_LIMIT); // plafonnée, jamais refusée
      }

      let apresId = null;
      if (query.cursor !== undefined) {
        apresId = decodeCursor(query.cursor);
        if (apresId === null)
          return problem(400, "INVALID_PARAMETER", "Le paramètre cursor est invalide : renvoyez le nextCursor reçu.", {
            errors: [{ field: "cursor", detail: "doit être un nextCursor renvoyé par l'API" }],
          });
      }

      const lignes = apresId === null ? sql.premierePage.all(limit + 1) : sql.pageSuivante.all(apresId, limit + 1);
      const ilResteUnePage = lignes.length > limit;
      const page = lignes.slice(0, limit);
      return {
        data: page.map(toOrderSummary),
        limit, // étape 3 (Q4) : la taille réellement appliquée, pour que le client voie le plafond
        nextCursor: ilResteUnePage ? encodeCursor(page.at(-1).id) : null,
      };
    })

    // 2. Consulter une commande
    .get("/orders/:orderId", ({ params }) => {
      const orderId = parseId(params.orderId);
      if (orderId === null) return idInvalide(params.orderId);

      const commande = sql.commande.get(orderId);
      if (!commande) return problem(404, "ORDER_NOT_FOUND", `La commande ${orderId} n'existe pas.`);
      return toOrder(commande, sql.lignes.all(orderId));
    })

    // 3. Créer une commande dans un restaurant : 201 + Location, prix calculés par le serveur
    .post(
      "/restaurants/:restaurantId/orders",
      async ({ params, request, status, set }) => {
        // Forme de la requête
        const restaurantId = parseId(params.restaurantId);
        if (restaurantId === null) return idInvalide(params.restaurantId);
        const { corps, erreur } = await lireCorpsJson(request);
        if (erreur) return erreur;
        const errors = erreursCommande(corps);
        if (errors.length > 0) return validationFailed(errors);

        // Existence : le restaurant de l'URL (404), puis les objets cités dans le corps (422, décision Q3)
        if (!sql.restaurant.get(restaurantId))
          return problem(404, "RESTAURANT_NOT_FOUND", `Le restaurant ${restaurantId} n'existe pas.`);
        if (!sql.utilisateurExiste.get(corps.userId))
          return problem(422, "USER_NOT_FOUND", `L'utilisateur ${corps.userId} n'existe pas : vérifiez userId.`);

        // Le prix vient du menu, jamais du client (un totalCents envoyé est ignoré).
        const lignes = [];
        for (const { menuItemId, quantity } of corps.items) {
          const plat = sql.plat.get(menuItemId, restaurantId);
          if (!plat)
            return problem(
              422,
              "MENU_ITEM_NOT_FOUND",
              `Le plat ${menuItemId} n'existe pas dans le restaurant ${restaurantId} : vérifiez menuItemId.`,
            );
          lignes.push({ ...plat, quantity });
        }

        const commande = creerCommande(restaurantId, corps.userId, lignes);
        set.headers["location"] = `/v1/orders/${commande.id}`;
        return status(201, commande);
      },
      { parse: "none" }, // on lit le corps nous-mêmes (lireCorpsJson) pour respecter l'ordre de Q9
    )

    // 4. Payer une commande (D2 : paiement simple ; le rejeu avec la même clé arrive à l'étape 4)
    .post(
      "/orders/:orderId/payments",
      async ({ params, request, headers, status }) => {
        // Forme de la requête
        const orderId = parseId(params.orderId);
        if (orderId === null) return idInvalide(params.orderId);
        const { corps, erreur } = await lireCorpsJson(request);
        if (erreur) return erreur;
        if (!headers["idempotency-key"])
          return problem(400, "IDEMPOTENCY_KEY_REQUIRED", "L'en-tête Idempotency-Key est obligatoire pour payer une commande.");
        const errors = erreursPaiement(corps);
        if (errors.length > 0) return validationFailed(errors);

        // Existence, puis état
        const commande = sql.commande.get(orderId);
        if (!commande) return problem(404, "ORDER_NOT_FOUND", `La commande ${orderId} n'existe pas.`);
        if (commande.status === "paid")
          return problem(409, "ORDER_ALREADY_PAID", `La commande ${orderId} est déjà payée.`);

        return status(201, payerCommande(commande));
      },
      { parse: "none" },
    )

    // 5. Consulter le profil public d'un utilisateur
    .get("/users/:userId", ({ params }) => {
      const userId = parseId(params.userId);
      if (userId === null) return idInvalide(params.userId);

      const utilisateur = sql.profil.get(userId);
      if (!utilisateur) return problem(404, "USER_NOT_FOUND", `L'utilisateur ${userId} n'existe pas.`);
      return toUserProfile(utilisateur);
    });

  return app;
}
