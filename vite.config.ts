import { defineConfig } from "vite";
import type { Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { existsSync, readFileSync, statSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { resolve, sep } from "node:path";

const devPortFile = resolve(import.meta.dirname, "node_modules", ".ocv-dev-port");
const SRC_ROOT = resolve(import.meta.dirname, "src");
const PROXY_PREFIXES = [
  "/api",
  "/plugins",
  "/openapi",
  "/standalone.html",
  "/docs",
  "/swagger",
  "/api-docs",
  "/openapi.json",
];

/**
 * `/api/*` is both a backend API prefix and a frontend source folder (`src/api`).
 * Vite serves source modules under the src root, so `/api/client.ts` resolves to
 * `src/api/client.ts`. Do not proxy those module requests to the Bun server.
 */
function isFrontendSourceModule(url: string): boolean {
  const pathname = decodeURIComponent(url.split("?")[0] ?? "");
  if (!pathname.startsWith("/")) return false;
  const filePath = resolve(SRC_ROOT, `.${pathname}`);
  if (!filePath.startsWith(`${SRC_ROOT}${sep}`)) return false;
  try {
    return existsSync(filePath) && statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function readBackendPort(): number {
  try {
    const port = Number(readFileSync(devPortFile, "utf8").trim());
    if (Number.isFinite(port) && port > 0) return port;
  } catch {
    /* backend has not written its port yet */
  }
  return Number(process.env.OCV_PORT) || 3456;
}

function backendProxyPlugin(): Plugin {
  return {
    name: "ocv-backend-proxy",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url ?? "";
        if (!PROXY_PREFIXES.some((prefix) => url === prefix || url.startsWith(`${prefix}/`) || url.startsWith(`${prefix}?`))) {
          return next();
        }
        if (isFrontendSourceModule(url)) {
          return next();
        }
        const port = readBackendPort();
        const proxyReq = httpRequest(
          {
            hostname: "127.0.0.1",
            port,
            path: url,
            method: req.method,
            headers: { ...req.headers, host: `localhost:${port}` },
          },
          (proxyRes) => {
            res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
            proxyRes.pipe(res);
          },
        );
        proxyReq.on("error", (error) => {
          if (!res.headersSent) {
            res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
          }
          res.end(`Backend not ready on port ${port}: ${error.message}`);
        });
        req.pipe(proxyReq);
      });
    },
  };
}

export default defineConfig({
  root: resolve(import.meta.dirname, "src"),
  publicDir: resolve(import.meta.dirname, "public"),
  plugins: [react(), tailwindcss(), backendProxyPlugin()],
  resolve: {
    alias: {
      "@": resolve(import.meta.dirname, "src"),
    },
  },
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
  },
});
