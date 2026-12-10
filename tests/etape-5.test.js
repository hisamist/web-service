// Étape 5 : un profil sans fuite (cas validés par l'équipe : 1 à 6).
import { describe, test, expect, beforeEach } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { makeTestApp, call, LEA } from "./fixtures.js";
import { openDb } from "../src/db.js";
import { seed } from "../src/seed.js";

let db, app;
beforeEach(() => {
  ({ db, app } = makeTestApp()); // base :memory: neuve, avec Léa (utilisateur 1)
});

// Ce qui ne doit jamais apparaître dans une réponse : les valeurs de Léa et les noms de champs.
const SECRETS = [LEA.email, LEA.phone, LEA.passwordHash];
const NOMS_SENSIBLES = ["email", "phone", "password"];
function expectSansFuite(texte) {
  for (const s of [...SECRETS, ...NOMS_SENSIBLES]) expect(texte).not.toContain(s);
}

describe("Étape 5 : un profil sans fuite", () => {
  test("1. La table users contient bien email, phone et password_hash", () => {
    const colonnes = db.query("PRAGMA table_info(users)").all().map((c) => c.name);
    expect(colonnes).toContain("email");
    expect(colonnes).toContain("phone");
    expect(colonnes).toContain("password_hash");

    // Et Léa a bien ces données en base (sinon le test de fuite ne prouverait rien).
    const lea = db.query("SELECT email, phone, password_hash FROM users WHERE id = 1").get();
    expect(lea).toEqual({ email: LEA.email, phone: LEA.phone, password_hash: LEA.passwordHash });
  });

  test("2. Le profil ne renvoie que id, firstName et createdAt", async () => {
    const res = await call(app, "GET", "/v1/users/1");
    expect(res.status).toBe(200);
    const texte = await res.text();

    expect(JSON.parse(texte)).toEqual({ id: 1, firstName: "Léa", createdAt: "2025-03-14T09:12:00Z" });
    expectSansFuite(texte);
  });

  test("3. Une colonne ajoutée demain ne fuit pas : la réponse reste identique", async () => {
    const avant = await (await call(app, "GET", "/v1/users/1")).text();

    db.exec(`ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0;
             ALTER TABLE users ADD COLUMN address TEXT;
             UPDATE users SET is_admin = 1, address = '12 rue Secrète, Paris' WHERE id = 1;`);

    const apres = await (await call(app, "GET", "/v1/users/1")).text();
    expect(apres).toBe(avant);
    for (const s of ["is_admin", "address", "12 rue Secrète"]) expect(apres).not.toContain(s);
  });

  test("4. Le code ne lit jamais users en entier, ni ses colonnes sensibles", () => {
    // Recherche dans le code : chaque requête SELECT ... FROM users des fichiers de src/.
    // seed.js est exclu : il doit écrire ces colonnes (INSERT), il ne les renvoie jamais.
    const dossier = join(import.meta.dir, "..", "src");
    const fichiers = readdirSync(dossier).filter((f) => f.endsWith(".js") && f !== "seed.js");

    const requetes = [];
    for (const f of fichiers) {
      const code = readFileSync(join(dossier, f), "utf8");
      // [^`"']*? : la requête reste dans une seule chaîne de caractères (on ne déborde pas sur la suivante).
      for (const m of code.matchAll(/SELECT[^`"']*?FROM\s+users\b/gi)) requetes.push(`${f} : ${m[0]}`);
    }

    expect(requetes.length).toBeGreaterThan(0); // sinon le test ne vérifierait rien
    for (const requete of requetes) {
      expect(requete).not.toMatch(/SELECT\s+\*/i);
      expect(requete).not.toMatch(/email|phone|password_hash/i);
    }
  });

  test("5. Aucune route ne renvoie l'e-mail, le téléphone ou le hash de l'utilisateur", async () => {
    const reponses = [];
    const garder = async (res) => {
      reponses.push(await res.text());
      return res;
    };

    // Les 5 routes, avec Léa comme utilisatrice
    await garder(await call(app, "GET", "/v1/orders"));
    await garder(await call(app, "GET", "/v1/orders/1"));
    const creee = await garder(
      await call(app, "POST", "/v1/restaurants/1/orders", { body: { userId: 1, items: [{ menuItemId: 1, quantity: 1 }] } }),
    );
    const { id } = JSON.parse(reponses.at(-1));
    expect(creee.status).toBe(201);
    await garder(
      await call(app, "POST", `/v1/orders/${id}/payments`, { headers: { "Idempotency-Key": "k-etape-5" }, body: { method: "card" } }),
    );
    await garder(await call(app, "GET", "/v1/users/1"));

    // Les erreurs qui parlent d'un utilisateur
    await garder(await call(app, "GET", "/v1/users/999"));
    await garder(
      await call(app, "POST", "/v1/restaurants/1/orders", { body: { userId: 999, items: [{ menuItemId: 1, quantity: 1 }] } }),
    );

    expect(reponses.length).toBe(7);
    for (const texte of reponses) expectSansFuite(texte);
  });

  test("6. Le seed hache chaque mot de passe séparément (200 hash bcrypt différents)", async () => {
    const base = openDb(":memory:");
    seed(base);
    const hash = base.query("SELECT id, password_hash FROM users ORDER BY id").all();

    expect(hash.length).toBe(200);
    expect(new Set(hash.map((u) => u.password_hash)).size).toBe(200); // tous différents
    for (const { password_hash } of hash) {
      expect(password_hash).toMatch(/^\$2[aby]\$04\$/); // bcrypt, coût 4
      expect(password_hash).not.toContain("demo-"); // jamais le mot de passe en clair
    }

    // Le hash de l'utilisateur 1 correspond bien à son mot de passe de démo ("demo-1").
    expect(await Bun.password.verify("demo-1", hash[0].password_hash)).toBe(true);
    expect(await Bun.password.verify("demo-2", hash[0].password_hash)).toBe(false);
  });
});
