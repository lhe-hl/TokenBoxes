import { spawn } from "node:child_process";
import { defineConfig } from "vite";
import { fileURLToPath, URL } from "node:url";

const root = fileURLToPath(new URL("./src/renderer", import.meta.url));
const projectRoot = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  plugins: [
    {
      name: "usage-api",
      configureServer(server) {
        server.middlewares.use("/api/week", (request, response) => {
          const parsedUrl = new URL(request.url || "/", "http://127.0.0.1");
          const lang = parsedUrl.searchParams.get("lang");
          const args = ["scripts/scan-usage.mjs"];
          if (lang) args.push(`--lang=${lang}`);
          const child = spawn(process.execPath, args, { cwd: projectRoot });
          const chunks: Buffer[] = [];
          child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
          child.on("close", (code) => {
            if (code !== 0) {
              response.statusCode = 500;
              response.end(JSON.stringify({ error: "scan failed" }));
              return;
            }
            response.setHeader("content-type", "application/json");
            response.end(Buffer.concat(chunks));
          });
        });
        server.middlewares.use("/api/quota", (request, response) => {
          const parsedUrl = new URL(request.url || "/", "http://127.0.0.1");
          const source = parsedUrl.searchParams.get("source") || "all";
          const lang = parsedUrl.searchParams.get("lang");
          const args = ["scripts/scan-quota.mjs", `--source=${source}`];
          if (parsedUrl.searchParams.get("force") === "1") args.push("--force");
          if (parsedUrl.searchParams.get("cacheOnly") === "1") args.push("--cache-only");
          if (lang) args.push(`--lang=${lang}`);
          const child = spawn(process.execPath, args, { cwd: projectRoot });
          const chunks: Buffer[] = [];
          child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
          child.on("close", (code) => {
            if (code !== 0) {
              response.statusCode = 500;
              response.end(JSON.stringify({ error: "quota scan failed" }));
              return;
            }
            response.setHeader("content-type", "application/json");
            response.end(Buffer.concat(chunks));
          });
        });
      }
    }
  ],
  root,
  base: "./",
  server: {
    host: "127.0.0.1",
    port: 1212,
    strictPort: true
  },
  build: {
    outDir: fileURLToPath(new URL("./dist/renderer", import.meta.url)),
    emptyOutDir: true
  }
});
