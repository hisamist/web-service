// Erreurs au format Problem Details (RFC 9457) : la seule façon de répondre une erreur dans l'API.
//
// Corps : { type, title, status, detail, code, errors? }
// En-tête : Content-Type: application/problem+json

// Un titre fixe (en français) par code. Le titre décrit le TYPE d'erreur ; le detail décrit CETTE requête.
const TITRES = {
  INVALID_PARAMETER: "Paramètre invalide",
  INVALID_ID: "Identifiant invalide",
  MALFORMED_JSON: "JSON illisible",
  UNSUPPORTED_MEDIA_TYPE: "Format de corps non pris en charge",
  IDEMPOTENCY_KEY_REQUIRED: "Clé d'idempotence manquante",
  INVALID_IDEMPOTENCY_KEY: "Clé d'idempotence invalide",
  IDEMPOTENCY_KEY_REUSED: "Clé d'idempotence déjà utilisée",
  VALIDATION_FAILED: "Requête invalide",
  NOT_FOUND: "Route introuvable",
  METHOD_NOT_ALLOWED: "Méthode non autorisée",
  ORDER_NOT_FOUND: "Commande introuvable",
  RESTAURANT_NOT_FOUND: "Restaurant introuvable",
  USER_NOT_FOUND: "Utilisateur introuvable",
  MENU_ITEM_NOT_FOUND: "Plat introuvable",
  ORDER_ALREADY_PAID: "Commande déjà payée",
  INTERNAL_ERROR: "Erreur interne",
  RATE_LIMITED: "Trop de requêtes",
  PROMO_CODE_INVALID: "Code promo invalide",
  COURIER_NOT_FOUND: "Livreur introuvable",
  POSITION_NOT_FOUND: "Position introuvable",
};

// "ORDER_NOT_FOUND" → "/problems/order-not-found" (décision Q1 : chemin relatif)
const typeDe = (code) => `/problems/${code.toLowerCase().replaceAll("_", "-")}`;

/**
 * Fabrique une réponse d'erreur.
 * @param {number} status    code HTTP (répété dans le corps)
 * @param {string} code      code stable, clé de TITRES
 * @param {string} detail    ce qui s'est passé pour cette requête, et quoi corriger
 * @param {object} [options] { errors: [{ field, detail }], headers: { ... } }
 */
export function problem(status, code, detail, { errors, headers } = {}) {
  const body = { type: typeDe(code), title: TITRES[code], status, detail, code };
  if (errors) body.errors = errors;
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/problem+json", ...headers },
  });
}

// 422 de validation : le detail reprend chaque champ fautif, pour dire quoi corriger.
export function validationFailed(errors) {
  const detail = "Corrigez la requête : " + errors.map((e) => `${e.field} ${e.detail}`).join(" ; ") + ".";
  return problem(422, "VALIDATION_FAILED", detail, { errors });
}
