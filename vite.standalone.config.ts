import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";

export default defineConfig({
  root: resolve(import.meta.dirname, "src/standalone"),
  publicDir: false,
  base: "/standalone/",
  plugins: [react()],
  build: {
    outDir: resolve(import.meta.dirname, "public/standalone"),
    emptyOutDir: true,
    assetsDir: "assets",
    sourcemap: false,
    target: "es2022",
    rollupOptions: {
      input: resolve(import.meta.dirname, "src/standalone/index.html"),
      output: {
        entryFileNames: "assets/standalone-[hash].js",
        assetFileNames: "assets/standalone-[hash][extname]",
      },
    },
  },
});
