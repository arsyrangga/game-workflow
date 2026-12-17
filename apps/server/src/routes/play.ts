import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import type { AppConfig } from "../config.js";
import { BRIDGE_SCRIPT } from "../sandbox/bridge.js";
import { workspacePath } from "../workspace.js";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json", ".webp": "image/webp", ".png": "image/png",
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".svg": "image/svg+xml", ".glb": "model/gltf-binary", ".gltf": "model/gltf+json",
  ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".wav": "audio/wav", ".wasm": "application/wasm",
};

/** Menyajikan hasil build game untuk iframe sandbox (origin opak -> perlu CORS) dan menyisipkan skrip bridge. */
export function playRoutes(app: FastifyInstance, config: AppConfig): void {
  app.get("/play-bridge.js", async (_req, reply) => reply.header("content-type", "text/javascript; charset=utf-8").header("access-control-allow-origin", "*").send(BRIDGE_SCRIPT));

  const serve = async (id: string, rel: string, reply: import("fastify").FastifyReply) => {
    if (!/^[A-Za-z0-9-]+$/.test(id)) return reply.code(404).send({ error: "not_found" });
    const dist = path.resolve(workspacePath(config, id), "dist");
    const target = path.resolve(dist, rel === "" ? "index.html" : rel);
    if (target !== dist && !target.startsWith(dist + path.sep)) return reply.code(403).send({ error: "forbidden" });
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) return reply.code(404).send({ error: "not_found" });
    const ext = path.extname(target).toLowerCase();
    reply
      .header("access-control-allow-origin", "*")
      .header("content-security-policy", "sandbox allow-scripts")
      .header("content-type", MIME[ext] ?? "application/octet-stream");
    if (ext === ".html") {
      const html = fs.readFileSync(target, "utf8");
      const tag = '<script src="/play-bridge.js"></script>';
      return reply.send(html.includes("</head>") ? html.replace("</head>", `${tag}</head>`) : tag + html);
    }
    return reply.send(fs.readFileSync(target));
  };

  app.get<{ Params: { id: string } }>("/play/:id/", async (req, reply) => serve(req.params.id, "", reply));
  app.get<{ Params: { id: string; "*": string } }>("/play/:id/*", async (req, reply) => {
    let rel: string;
    try { rel = decodeURIComponent(req.params["*"]); } catch { return reply.code(400).send({ error: "bad_path" }); }
    return serve(req.params.id, rel, reply);
  });
}
