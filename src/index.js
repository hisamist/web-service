// Point d'entrée : ouvre la vraie base (miamzy.db) et démarre le serveur.
import { openDb } from "./db.js";
import { createApp } from "./app.js";

const port = Number(process.env.PORT ?? 3000);
createApp(openDb()).listen(port);

console.log(`API Miamzy sur http://localhost:${port}/v1`);
