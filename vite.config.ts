import { defineConfig } from "vite";
import solid from "vite-plugin-solid";
import { resolve } from "node:path";

export default defineConfig({
  root: resolve(import.meta.dirname, "src"),
  publicDir: resolve(import.meta.dirname, "public"),
  plugins: [solid()],
  build: {
    outDir: resolve(import.meta.dirname, "public"),
    emptyOutDir: false,
    assetsDir: "assets",
    sourcemap: false,
    target: "es2022",
    rollupOptions: {
      input: resolve(import.meta.dirname, "src/index.html"),
    },
  },
  server: {
    port: 5174,
    proxy: {
      "/api": "http://localhost:3456",
      "/plugins": "http://localhost:3456",
    },
  },
});
