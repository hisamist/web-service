import { createHash } from "node:crypto";
import { Elysia } from "elysia";
import { problem, validationFailed } from "./problems.js";
import { creerCompteur } from "./limiteDebit.js";

const DEFAULT_LIMIT = 20; // contrat : 20 par défaut
const MAX_LIMIT = 50; // étape 3 (Q2) : 50 au maximum, une demande plus grande est plafonnée

// Date ISO 8601 UTC sans millisecondes : "2026-11-20T18:30:00Z"
const isoUtc = (date) => date.toISOString().replace(/\.\d{3}Z$/, "Z");
const isoNow = () => isoUtc(new Date());

// ---------------------------------------------------------------------------
// Idempotence du paiement (étape 4)
// ---------------------------------------------------------------------------
const CLE_MAX = 255; // Q8 : une clé de 1 à 255 caractères (contrat)
const DUREE_CLE_MS = 24 * 3600 * 1000; // Q3 : une clé est conservée 24 heures

// Date limite : une clé créée avant ce moment est traitée comme inconnue.
const limiteConservation = () => isoUtc(new Date(Date.now() - DUREE_CLE_MS));

// JSON avec les champs triés : { "b":1, "a":2 } et {"a":2,"b":1} donnent le même texte.
function jsonCanonique(valeur) {
  if (Array.isArray(valeur)) return `[${valeur.map(jsonCanonique).join(",")}]`;
  if (valeur !== null && typeof valeur === "object")
    return `{${Object.keys(valeur).sort().map((k) => `${JSON.stringify(k)}:${jsonCanonique(valeur[k])}`).join(",")}}`;
  return JSON.stringify(valeur);
}

// Q4 : empreinte d'une requête de paiement = commande + corps relu (indépendant des espaces
// et de l'ordre des champs). SHA-256 (module crypto intégré) donne un texte court et de taille fixe.
const empreinte = (orderId, corps) =>
  createHash("sha256").update(`${orderId}|${jsonCanonique(corps)}`).digest("hex");

// Réponse JSON construite à partir d'un texte déjà prêt : le premier envoi et les rejeux
// passent par ici, donc ils renvoient exactement les mêmes octets et les mêmes en-têtes (Q5).
const reponseJson = (status, texte) =>
  new Response(texte, { status, headers: { "content-type": "application/json;charset=utf-8" } });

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

  // Étape 7 : promoCode est facultatif ; s'il est là, une chaîne de 1 à 50 caractères.
  if (corps.promoCode !== undefined && !(typeof corps.promoCode === "string" && corps.promoCode.length >= 1 && corps.promoCode.length <= 50))
    errors.push({ field: "promoCode", detail: "doit être une chaîne de 1 à 50 caractères (ou être absent)" });

  return errors;
}

// Étape 9 : règles du corps d'une position (schéma CourierPositionRequest du contrat).
const estNombreEntre = (v, min, max) => typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
function erreursPosition(corps) {
  if (!estObjet(corps)) return [{ field: "body", detail: "doit être un objet JSON { latitude, longitude }" }];
  const errors = [];
  if (!estNombreEntre(corps.latitude, -90, 90))
    errors.push({ field: "latitude", detail: "doit être un nombre entre -90 et 90" });
  if (!estNombreEntre(corps.longitude, -180, 180))
    errors.push({ field: "longitude", detail: "doit être un nombre entre -180 et 180" });
  return errors;
}

// Étape 7, Q3 : réduction en centimes entiers. Pourcentage arrondi vers le bas (on n'accorde jamais
// plus que la réduction annoncée) ; jamais plus que le sous-total (le total ne devient pas négatif).
function calculerReduction(sousTotal, promo) {
  const reduction = promo.type === "percent" ? Math.floor((sousTotal * promo.value) / 100) : promo.value;
  return Math.min(reduction, sousTotal);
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
  // Étape 7, Q6 : ces champs n'existent que si un code promo a été utilisé. Sans code,
  // la réponse est exactement celle d'avant (les 40 000 applis installées ne voient rien changer).
  ...(o.promo_code !== null && {
    promoCode: o.promo_code,
    subtotalCents: o.subtotal_cents,
    discountCents: o.discount_cents,
  }),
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

const toCourierPosition = (p) => ({
  courierId: p.courier_id,
  latitude: p.latitude,
  longitude: p.longitude,
  updatedAt: p.updated_at,
});

// 404 utilisés par plusieurs routes : un seul endroit pour le code et le message.
const commandeIntrouvable = (orderId) => problem(404, "ORDER_NOT_FOUND", `La commande ${orderId} n'existe pas.`);
const livreurIntrouvable = (courierId) => problem(404, "COURIER_NOT_FOUND", `Le livreur ${courierId} n'existe pas.`);

// Étape 9, Q4 : l'envoi de position est compté par livreur. Reconnu sur l'URL brute, avant le routage.
const URL_POSITION = /^\/v1\/couriers\/([^/]+)\/position\/?$/;

// D3 : l'app reçoit sa base en paramètre → les tests passent une base :memory:.
// Étape 6, Q7 : options de la limite de débit. Les valeurs par défaut sont celles du serveur réel ;
// les tests les remplacent (fausse horloge, IP donnée par un en-tête de test).
export function createApp(
  db,
  {
    limite = 100, // Q2 : 100 requêtes par minute et par client
    fenetreMs = 60_000,
    maintenant = Date.now,
    // Q1 : le client = l'IP de la connexion TCP, jamais un en-tête (X-Forwarded-For) qu'il pourrait inventer.
    identifierClient = (request, server) => server?.requestIP(request)?.address ?? "inconnu",
    limiteLivreur = 20, // étape 9, Q3 : 20 positions par minute et par livreur (usage normal : 12)
  } = {},
) {
  const compter = creerCompteur({ limite, fenetreMs, maintenant });
  const compterLivreur = creerCompteur({ limite: limiteLivreur, fenetreMs, maintenant }); // un compteur à part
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
      `INSERT INTO orders (restaurant_id, user_id, status, total_cents, currency, created_at,
                           subtotal_cents, discount_cents, promo_code)
       VALUES (?, ?, 'pending', ?, 'EUR', ?, ?, ?, ?) RETURNING *`,
    ),
    // Étape 7 : un code promo (déjà mis en majuscules par l'appelant).
    codePromo: db.prepare("SELECT code, type, value, valid_from, valid_until FROM promo_codes WHERE code = ?"),
    // Étape 9 : livreurs et dernière position.
    livreurExiste: db.prepare("SELECT id FROM couriers WHERE id = ?"),
    position: db.prepare("SELECT courier_id, latitude, longitude, updated_at FROM courier_positions WHERE courier_id = ?"),
    // Q2 : une seule ligne par livreur. Si elle existe déjà (même courier_id), on la remplace.
    enregistrerPosition: db.prepare(
      `INSERT INTO courier_positions (courier_id, latitude, longitude, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (courier_id) DO UPDATE
         SET latitude = excluded.latitude, longitude = excluded.longitude, updated_at = excluded.updated_at
       RETURNING courier_id, latitude, longitude, updated_at`,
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
    // Clé d'idempotence encore valable (créée il y a moins de 24 h). Dates ISO UTC : comparables comme du texte.
    cleValable: db.prepare(
      "SELECT fingerprint, status_code, response_body FROM idempotency_keys WHERE key = ? AND created_at > ?",
    ),
    // INSERT OR REPLACE : une clé expirée encore présente est remplacée par la nouvelle.
    enregistrerCle: db.prepare(
      `INSERT OR REPLACE INTO idempotency_keys (key, fingerprint, status_code, response_body, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    ),
  };

  // Transactions : la commande et ses lignes (ou le paiement et le statut) sont écrits ensemble, ou pas du tout.
  // promo : la ligne de promo_codes, ou null sans code (alors les 3 colonnes de l'étape 7 restent NULL).
  const creerCommande = db.transaction((restaurantId, userId, lignes, promo) => {
    const sousTotal = lignes.reduce((s, l) => s + l.price_cents * l.quantity, 0);
    const reduction = promo ? calculerReduction(sousTotal, promo) : 0;
    const total = sousTotal - reduction; // Q2 : totalCents = montant à payer
    const commande = sql.insertCommande.get(
      restaurantId,
      userId,
      total,
      isoNow(),
      promo ? sousTotal : null,
      promo ? reduction : null,
      promo ? promo.code : null,
    );
    const lignesEnBase = lignes.map((l) =>
      sql.insertLigne.get(commande.id, l.id, l.name, l.quantity, l.price_cents),
    );
    return toOrder(commande, lignesEnBase);
  });

  // Étape 7 : un code promo (insensible à la casse) doit exister et être valable maintenant.
  // Renvoie { promo } (la ligne de promo_codes) ou { erreur } (le 422 à renvoyer tel quel).
  function verifierCodePromo(codeRecu) {
    const code = codeRecu.toUpperCase();
    const promo = sql.codePromo.get(code);
    const maintenant = isoNow(); // dates ISO 8601 UTC : comparables comme du texte
    let raison = null;
    if (!promo) raison = "n'existe pas";
    else if (maintenant < promo.valid_from) raison = `n'est valable qu'à partir du ${promo.valid_from}`;
    else if (maintenant > promo.valid_until) raison = `a expiré le ${promo.valid_until}`;
    if (!raison) return { promo };
    return {
      erreur: problem(422, "PROMO_CODE_INVALID", `Le code promo ${code} ${raison} : retirez-le ou utilisez un autre code.`, {
        errors: [{ field: "promoCode", detail: raison }],
      }),
    };
  }

  // Paiement idempotent (étape 4). Tout se passe dans UNE transaction, sans await à l'intérieur (Q7) :
  // - deux envois simultanés ne peuvent pas s'entremêler (le code est synchrone du début à la fin) ;
  // - une panne à n'importe quel moment annule tout : ni paiement fantôme, ni clé enregistrée.
  const payerUneFois = db.transaction((cle, empreinteRequete, orderId) => {
    // 1. Clé déjà vue (moins de 24 h) ?
    const connue = sql.cleValable.get(cle, limiteConservation());
    if (connue) {
      if (connue.fingerprint !== empreinteRequete)
        return problem(
          422,
          "IDEMPOTENCY_KEY_REUSED",
          "Cette Idempotency-Key a déjà été utilisée pour une autre requête : générez une nouvelle clé pour ce paiement.",
        );
      return reponseJson(connue.status_code, connue.response_body); // Q5 : la réponse d'origine, telle quelle
    }

    // 2. Clé nouvelle : existence, puis état de la commande (erreurs non mémorisées, Q6).
    const commande = sql.commande.get(orderId);
    if (!commande) return commandeIntrouvable(orderId);
    if (commande.status === "paid")
      return problem(409, "ORDER_ALREADY_PAID", `La commande ${orderId} est déjà payée.`);

    // 3. Paiement, commande payée et clé enregistrée : tout ou rien.
    const paiement = sql.insertPaiement.get(commande.id, commande.total_cents, commande.currency, isoNow());
    sql.marquerPayee.run(commande.id);
    const corpsReponse = JSON.stringify(toPayment(paiement));
    sql.enregistrerCle.run(cle, empreinteRequete, 201, corpsReponse, isoNow());
    return reponseJson(201, corpsReponse);
  });

  // Méthodes acceptées par une URL, calculées depuis les routes déclarées (pour le 405 + Allow).
  const methodesAcceptees = (chemin) =>
    app.routes
      .filter((r) => new RegExp("^" + r.path.replace(/:[^/]+/g, "[^/]+") + "$").test(chemin))
      .map((r) => r.method);

  const app = new Elysia({ prefix: "/v1" })
    // Étape 6 : le compteur à l'entrée. onRequest est la toute première étape d'Elysia :
    // avant le routage, avant la lecture du corps JSON, donc avant tout accès à la base (Q4).
    .onRequest(({ request, server, set }) => {
      // Étape 9, Q4 : un envoi de position (PUT) est compté par livreur, et ne touche pas au compteur
      // de l'IP. Toutes les autres requêtes sont comptées par IP (étape 6).
      const livreur = request.method === "PUT" ? new URL(request.url).pathname.match(URL_POSITION)?.[1] : undefined;
      const [compteur, cle, max, qui] =
        livreur !== undefined
          ? [compterLivreur, livreur, limiteLivreur, "positions par minute pour ce livreur"]
          : [compter, identifierClient(request, server), limite, "requêtes par minute"];

      const { autorisee, restantes, secondesAvantReset } = compteur(cle);
      const enTetes = { "RateLimit-Limit": String(max), "RateLimit-Remaining": String(restantes) };
      Object.assign(set.headers, enTetes); // ajoutés à la réponse normale (Q6)

      if (!autorisee)
        // Renvoyer une réponse ici arrête Elysia : la route n'est jamais exécutée.
        return problem(
          429,
          "RATE_LIMITED",
          `Trop de requêtes : au plus ${max} ${qui}. Réessayez dans ${secondesAvantReset} secondes.`,
          { headers: { ...enTetes, "Retry-After": String(secondesAvantReset) } },
        );
    })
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
      if (!commande) return commandeIntrouvable(orderId);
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

        // Étape 7 : code promo facultatif. Inconnu ou hors de ses dates → 422, aucune commande créée (Q4).
        let promo = null;
        if (corps.promoCode !== undefined) {
          const verification = verifierCodePromo(corps.promoCode);
          if (verification.erreur) return verification.erreur;
          promo = verification.promo;
        }

        const commande = creerCommande(restaurantId, corps.userId, lignes, promo);
        set.headers["location"] = `/v1/orders/${commande.id}`;
        return status(201, commande);
      },
      { parse: "none" }, // on lit le corps nous-mêmes (lireCorpsJson) pour respecter l'ordre de Q9
    )

    // 4. Payer une commande, une seule fois par Idempotency-Key (étape 4)
    .post(
      "/orders/:orderId/payments",
      async ({ params, request, headers }) => {
        // Forme de la requête (Q9) : aucune lecture de la base tant qu'elle n'est pas valide.
        const orderId = parseId(params.orderId);
        if (orderId === null) return idInvalide(params.orderId);
        const { corps, erreur } = await lireCorpsJson(request);
        if (erreur) return erreur;
        const cle = headers["idempotency-key"];
        if (!cle)
          return problem(400, "IDEMPOTENCY_KEY_REQUIRED", "L'en-tête Idempotency-Key est obligatoire pour payer une commande.");
        if (cle.length > CLE_MAX)
          return problem(
            400,
            "INVALID_IDEMPOTENCY_KEY",
            `L'en-tête Idempotency-Key doit faire au plus ${CLE_MAX} caractères (reçu : ${cle.length}).`,
          );
        const errors = erreursPaiement(corps);
        if (errors.length > 0) return validationFailed(errors);

        // Rejeu, existence, état et paiement : dans une seule transaction.
        return payerUneFois(cle, empreinte(orderId, corps), orderId);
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
    })

    // 6. Envoyer la position d'un livreur : PUT remplace la dernière position (étape 9, bonus)
    .put(
      "/couriers/:courierId/position",
      async ({ params, request }) => {
        // Forme de la requête d'abord (aucune lecture de la base tant qu'elle n'est pas valide).
        const courierId = parseId(params.courierId);
        if (courierId === null) return idInvalide(params.courierId);
        const { corps, erreur } = await lireCorpsJson(request);
        if (erreur) return erreur;
        const errors = erreursPosition(corps);
        if (errors.length > 0) return validationFailed(errors);

        // Existence, puis enregistrement (remplace la position précédente). 200 à chaque envoi (Q5).
        if (!sql.livreurExiste.get(courierId)) return livreurIntrouvable(courierId);
        return toCourierPosition(sql.enregistrerPosition.get(courierId, corps.latitude, corps.longitude, isoNow()));
      },
      { parse: "none" }, // on lit le corps nous-mêmes (lireCorpsJson), comme pour les autres écritures
    )

    // 7. Lire la dernière position d'un livreur (étape 9, bonus)
    .get("/couriers/:courierId/position", ({ params }) => {
      const courierId = parseId(params.courierId);
      if (courierId === null) return idInvalide(params.courierId);

      if (!sql.livreurExiste.get(courierId)) return livreurIntrouvable(courierId);
      const position = sql.position.get(courierId);
      if (!position)
        return problem(404, "POSITION_NOT_FOUND", `Le livreur ${courierId} n'a encore envoyé aucune position.`);
      return toCourierPosition(position);
    });

  return app;
}
