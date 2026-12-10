// Étape 8 : « si on retire une protection, le test correspondant devient rouge ».
// Pour chacune des 6 protections du filet (DECISIONS.md, étape 8) :
//   1. on vérifie que son test est VERT avec le vrai code ;
//   2. on retire la protection (remplacement de texte dans src/) ;
//   3. on relance ce test : il doit être ROUGE ;
//   4. on remet le fichier exactement comme avant (toujours, même en cas d'erreur).
//
// Lancement : bun scripts/sabotage.js        (les 6)
//             bun scripts/sabotage.js 1      (seulement le sabotage n° 1)
//             bun scripts/sabotage.js 1 --detail   (affiche aussi la vraie sortie rouge de bun test)
//
// Le script ne touche qu'aux fichiers de src/, et les restaure depuis leur contenu lu au départ.

const SABOTAGES = [
  {
    protection: "Double paiement (idempotence)",
    sabotage: "on ne cherche plus la clé d'idempotence déjà vue",
    fichier: "src/app.js",
    remplacements: [["const connue = sql.cleValable.get(cle, limiteConservation());", "const connue = null;"]],
    test: ["tests/etape-4.test.js", "1. Même paiement envoyé 3 fois avec la même clé"],
  },
  {
    protection: "Liste plafonnée",
    sabotage: "on ne plafonne plus limit à 50",
    fichier: "src/app.js",
    remplacements: [["limit = Math.min(Number(query.limit), MAX_LIMIT);", "limit = Number(query.limit);"]],
    test: ["tests/etape-3.test.js", "4. limit=100000"],
  },
  {
    protection: "Profil sans fuite",
    sabotage: "SELECT * sur users et la ligne de base renvoyée telle quelle (sans liste blanche)",
    fichier: "src/app.js",
    remplacements: [
      ['"SELECT id, first_name, created_at FROM users WHERE id = ?"', '"SELECT * FROM users WHERE id = ?"'],
      ["return toUserProfile(utilisateur);", "return utilisateur;"],
    ],
    test: ["tests/etape-5.test.js", "2. Le profil ne renvoie que id, firstName et createdAt"],
  },
  {
    protection: "404 sur une commande inexistante",
    sabotage: "on ne vérifie plus que la commande existe",
    fichier: "src/app.js",
    // 6 espaces : la route GET /orders/:orderId (le paiement, lui, a 4 espaces)
    remplacements: [["\n      if (!commande) return commandeIntrouvable(orderId);", "\n      if (false) return commandeIntrouvable(orderId);"]],
    test: ["tests/etape-2.test.js", "8. Commande inexistante"],
  },
  {
    protection: "Limite de débit (429)",
    sabotage: "toute requête est autorisée, quel que soit le compteur",
    fichier: "src/limiteDebit.js",
    remplacements: [["autorisee: compteur.nombre <= limite,", "autorisee: true,"]],
    test: ["tests/etape-6.test.js", "2. La 101e requête de la minute reçoit 429"],
  },
  {
    protection: "Sans code promo, comme avant",
    sabotage: "les champs du code promo sont toujours ajoutés (à null)",
    fichier: "src/app.js",
    remplacements: [["...(o.promo_code !== null && {", "...(true && {"]],
    test: ["tests/etape-7.test.js", "1. Sans code : exactement la réponse d'avant"],
  },
];

// Échappe un nom de test pour l'option -t de bun test (c'est une expression régulière).
const enRegex = (texte) => texte.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Lance un seul test ; renvoie true s'il passe. Avec --detail, affiche la sortie quand il échoue.
function testPasse([fichier, nom], { afficherEchec = false } = {}) {
  const r = Bun.spawnSync(["bun", "test", fichier, "-t", enRegex(nom)], { stdout: "pipe", stderr: "pipe" });
  const sortie = r.stdout.toString() + r.stderr.toString();
  if (!/\b1 pass\b|\b[1-9]\d* pass\b/.test(sortie) && r.exitCode === 0)
    throw new Error(`aucun test trouvé pour « ${nom} »`); // garde-fou : un nom mal écrit ne doit pas passer pour vert
  if (afficherEchec && r.exitCode !== 0) {
    console.log(`   ----- sortie de : bun test ${fichier} -t "${nom}" -----`);
    console.log(sortie.trim().replace(/^/gm, "   | "));
    console.log("   -----");
  }
  return r.exitCode === 0;
}

// Arguments : un numéro de sabotage (facultatif) et --detail (facultatif), dans n'importe quel ordre.
const args = process.argv.slice(2);
const detail = args.includes("--detail");
const numero = args.find((a) => /^\d+$/.test(a));
const choix = numero ? [Number(numero)] : SABOTAGES.map((_, i) => i + 1);
let ok = 0;

for (const n of choix) {
  const s = SABOTAGES[n - 1];
  const original = await Bun.file(s.fichier).text();
  console.log(`\n${n}. ${s.protection}\n   sabotage : ${s.sabotage} (${s.fichier})`);

  try {
    if (!testPasse(s.test)) throw new Error("le test est déjà rouge AVANT le sabotage");
    console.log("   avant le sabotage : test VERT");

    let sabote = original;
    for (const [avant, apres] of s.remplacements) {
      if (sabote.split(avant).length !== 2) throw new Error(`texte à saboter introuvable ou en double : ${avant}`);
      sabote = sabote.replace(avant, apres);
    }
    await Bun.write(s.fichier, sabote);

    const rouge = !testPasse(s.test, { afficherEchec: detail });
    console.log(`   après le sabotage : test ${rouge ? "ROUGE ✔ (la protection est bien gardée)" : "VERT ✘ (le test ne garde pas la protection !)"}`);
    if (rouge) ok++;
  } catch (e) {
    console.log(`   ERREUR : ${e.message}`);
  } finally {
    await Bun.write(s.fichier, original); // toujours restaurer
    console.log("   code restauré");
  }
}

console.log(`\n${ok}/${choix.length} protections gardées par un test qui devient rouge quand on les retire.`);
process.exit(ok === choix.length ? 0 : 1);
