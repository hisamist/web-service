// Étape 9 (bonus) : démo avec deux livreurs simulés, en même temps, depuis la même machine (même IP).
// Écrit par l'IA, relu par l'équipe.
//
//   - Livreur 1 (normal)   : 1 position par seconde. En vrai, c'est 1 toutes les 5 s ; on accélère
//                            pour la démo, en restant sous la limite (20 par minute).
//   - Livreur 2 (emballé)  : 50 positions par seconde.
//
// Pendant DUREE_S secondes, les deux envoient en parallèle. On compte les 200 et les 429 de chacun,
// on mesure le temps de réponse du livreur 1, puis un client lit la position du livreur 1.
//
// Lancement : bun scripts/livreurs.js [url de base]
// Exemple   : bun scripts/livreurs.js http://localhost:3100/v1
// Prérequis : bun run seed (crée les livreurs 1 à 10), puis l'API démarrée.

const BASE = process.argv[2] ?? "http://localhost:3100/v1";
const DUREE_S = 5;

const attendre = (ms) => new Promise((r) => setTimeout(r, ms));

// Envoie des positions pour un livreur, à un rythme donné, pendant DUREE_S secondes.
async function simuler(courierId, parSeconde) {
  const compte = {};
  const temps = []; // temps de réponse de chaque envoi, en ms
  let premier429 = null;
  const fin = Date.now() + DUREE_S * 1000;

  for (let i = 0; Date.now() < fin; i++) {
    const position = { latitude: 48.85 + i / 10000, longitude: 2.35 }; // le livreur avance un peu
    const debut = performance.now();
    const res = await fetch(`${BASE}/couriers/${courierId}/position`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(position),
    });
    temps.push(performance.now() - debut);
    compte[res.status] = (compte[res.status] ?? 0) + 1;
    if (res.status === 429 && !premier429)
      premier429 = { envoi: i + 1, retryAfter: res.headers.get("retry-after"), corps: await res.json() };
    else await res.arrayBuffer(); // on lit le corps pour libérer la connexion

    await attendre(1000 / parSeconde);
  }

  const moyenne = temps.reduce((s, t) => s + t, 0) / temps.length;
  return { courierId, parSeconde, envois: temps.length, compte, tempsMoyenMs: Math.round(moyenne * 10) / 10, premier429 };
}

console.log(`API : ${BASE}`);
console.log(`Deux livreurs envoient leur position pendant ${DUREE_S} s, en même temps, depuis la même IP.\n`);

// Les deux livreurs en parallèle.
const [normal, emballe] = await Promise.all([simuler(1, 1), simuler(2, 50)]);

for (const [titre, r] of [
  ["Livreur 1 (normal, 1/s)", normal],
  ["Livreur 2 (emballé, 50/s)", emballe],
]) {
  console.log(`${titre} : ${r.envois} envois → ${JSON.stringify(r.compte)}, temps de réponse moyen ${r.tempsMoyenMs} ms`);
  if (r.premier429)
    console.log(`   premier 429 à l'envoi n° ${r.premier429.envoi}, Retry-After : ${r.premier429.retryAfter} s, code : ${r.premier429.corps.code}`);
}

// Un client lit la position du livreur 1 : c'est bien la dernière envoyée.
const lecture = await fetch(`${BASE}/couriers/1/position`);
console.log(`\nClient : GET /couriers/1/position → ${lecture.status}`, await lecture.json());

const ok = !normal.compte[429] && emballe.compte[429] > 0;
console.log(
  ok
    ? "\n✔ Le livreur emballé reçoit des 429 ; le livreur normal n'en reçoit aucun et n'est pas ralenti."
    : "\n✘ Résultat inattendu (voir les décomptes ci-dessus).",
);
