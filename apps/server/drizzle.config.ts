import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./src/library/schema.ts",
  out: "./src/library/migrations",
  dialect: "sqlite",
});
