import { Elysia } from "elysia";

// TDD – état rouge : l'application existe mais n'a encore aucune route.
export function createApp(db) {
  return new Elysia({ prefix: "/v1" });
}
