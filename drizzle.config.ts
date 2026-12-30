import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./server/library/schema.ts",
  out: "./server/library/migrations",
  dialect: "sqlite",
});
