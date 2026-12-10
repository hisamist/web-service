// Étape 6 : un compteur à l'entrée (limitation de débit), écrit à la main, sans bibliothèque.
//
// Fenêtre fixe (Q3) : pour chaque client, on compte ses requêtes dans la minute en cours.
// La minute est repérée par son numéro : Math.floor(maintenant / fenetreMs).
// Quand la minute change, le compteur du client repart de zéro.
//
// Le compteur vit dans la mémoire du processus (un Map, Q5). Sur 3 serveurs, chacun aurait le sien :
// voir DECISIONS.md (Redis commun ou limite dans une passerelle Nginx/Caddy).

export function creerCompteur({ limite, fenetreMs, maintenant }) {
  const compteurs = new Map(); // client → { fenetre, nombre }
  let fenetreDuMenage = null;

  // Compte une requête du client et dit si elle passe.
  // Renvoie { autorisee, restantes, secondesAvantReset }.
  return function compter(client) {
    const t = maintenant();
    const fenetre = Math.floor(t / fenetreMs);

    // Ménage : à chaque nouvelle minute, on oublie les compteurs des minutes passées,
    // pour que le Map ne grossisse pas sans fin.
    if (fenetre !== fenetreDuMenage) {
      for (const [c, v] of compteurs) if (v.fenetre !== fenetre) compteurs.delete(c);
      fenetreDuMenage = fenetre;
    }

    let compteur = compteurs.get(client);
    if (!compteur || compteur.fenetre !== fenetre) {
      compteur = { fenetre, nombre: 0 }; // nouvelle minute pour ce client
      compteurs.set(client, compteur);
    }
    compteur.nombre += 1;

    // Secondes jusqu'au début de la minute suivante (au moins 1).
    const finDeFenetre = (fenetre + 1) * fenetreMs;
    const secondesAvantReset = Math.max(1, Math.ceil((finDeFenetre - t) / 1000));

    return {
      autorisee: compteur.nombre <= limite,
      restantes: Math.max(0, limite - compteur.nombre),
      secondesAvantReset,
    };
  };
}
