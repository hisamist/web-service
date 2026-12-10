// Étape 6 : boucle de 200 requêtes vers l'API, puis décompte des 200 et des 429.
// Écrit par l'équipe avec l'aide de l'IA (voir PROMPTS.md) ; relu, testé et expliqué par l'équipe.
// Lancement : bun scripts/boucle-200.js [url]
// Exemple   : bun scripts/boucle-200.js http://localhost:3100/v1/orders/1

// L'URL visée : celle passée en argument, sinon une route simple en lecture.
const url = process.argv[2] ?? "http://localhost:3100/v1/orders/1";

// Nombre de requêtes demandé par le TP.
const total = 200;

// Compteur par code HTTP, par exemple { "200": 100, "429": 100 }.
const compte = {};

// On garde le premier 429 reçu pour montrer ce que l'API répond.
let premier429 = null;

for (let i = 1; i <= total; i++) {
  // Une requête à la fois (await), comme un client qui insiste.
  const res = await fetch(url);

  // On ajoute 1 au compteur de ce code HTTP.
  compte[res.status] = (compte[res.status] ?? 0) + 1;

  // Au premier 429, on note à quelle requête il arrive, l'en-tête et le corps.
  if (res.status === 429 && premier429 === null) {
    premier429 = {
      requete: i,
      retryAfter: res.headers.get("retry-after"),
      contentType: res.headers.get("content-type"),
      corps: await res.json(),
    };
  } else {
    // On lit le corps pour libérer la connexion, sans l'utiliser.
    await res.arrayBuffer();
  }
}

// Résultat final : c'est la ligne à capturer pour la preuve.
console.log(`URL : ${url}`);
console.log(`Requêtes envoyées : ${total}`);
console.log("Décompte par code HTTP :", compte);

if (premier429) {
  console.log(`Premier 429 à la requête n° ${premier429.requete}`);
  console.log(`Retry-After : ${premier429.retryAfter} s`);
  console.log(`Content-Type : ${premier429.contentType}`);
  console.log("Corps du 429 :", premier429.corps);
} else {
  console.log("Aucun 429 reçu : la limite n'a pas été atteinte.");
}
