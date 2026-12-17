import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z, ZodError } from "zod";
import type { AppConfig } from "../config.js";
import type { Db } from "../db.js";
import type { AppDeps } from "../app.js";
import { CostError } from "../cost/estimate.js";
import { LlmError } from "../llm/client.js";
import { ProviderError } from "../assets/providers/types.js";
import { InvalidAssetNameError, InvalidWorkspacePathError } from "../assets/paths.js";
import { listAssets } from "../assets/store.js";
import { generateStyleBible } from "../pipeline/styleBible.js";
import { regenerateAsset, runBatch } from "../pipeline/batch.js";
import { generateCode } from "../pipeline/code.js";
import { AutofixError, autofixStep, markPlaytestReady } from "../pipeline/autofix.js";
import { PipelineError, getProject } from "../pipeline/machine.js";
import { assetsRoot } from "../pipeline/support.js";
import { runBuild } from "../gate/build.js";
import { initWorkspace } from "../workspace.js";

/** Pemetaan error domain ke status HTTP. Pesan tidak pernah memuat kunci/token. */
export function sendError(reply: FastifyReply, e: unknown): FastifyReply {
  if (e instanceof PipelineError) return reply.code(e.code === "not_found" ? 404 : 409).send({ error: e.code, message: e.message });
  if (e instanceof AutofixError) return reply.code(409).send({ error: e.code, message: e.message });
  if (e instanceof CostError) return reply.code(422).send({ error: e.code, message: e.message });
  if (e instanceof LlmError) return reply.code(502).send({ error: e.kind, message: e.message });
  if (e instanceof ProviderError) return reply.code(502).send({ error: e.code, message: e.message });
  if (e instanceof InvalidAssetNameError || e instanceof InvalidWorkspacePathError) return reply.code(422).send({ error: e.code, message: e.message });
  if (e instanceof ZodError) return reply.code(400).send({ error: "invalid_request", issues: e.issues });
  throw e;
}

const StyleBody = z.object({ n: z.union([z.literal(1), z.literal(2), z.literal(3)]) });
const RunBody = z.object({
  selection: z.record(z.string(), z.object({ include: z.boolean(), override: z.literal("sculta").optional() })),
  approvedUsd: z.number().nonnegative(),
});
const ErrorsBody = z.object({
  errors: z.array(z.object({ message: z.string().max(4000), stack: z.string().max(20000).optional(), source: z.enum(["console", "load_asset", "shader"]) })).min(1).max(20),
});

export function workflowRoutes(app: FastifyInstance, config: AppConfig, db: Db, deps: AppDeps): void {
  const wrap = <P>(fn: (req: { params: P; body: unknown }, reply: FastifyReply) => Promise<unknown>) =>
    async (req: { params: P; body: unknown }, reply: FastifyReply) => {
      try { return await fn(req, reply); } catch (e) { return sendError(reply, e); }
    };
  const pd = { providers: deps.providers, config };

  app.post<{ Params: { id: string } }>("/api/projects/:id/style-bible", wrap(async (req) => generateStyleBible(db, req.params.id, StyleBody.parse(req.body).n, pd)));

  app.post<{ Params: { id: string } }>("/api/projects/:id/assets/run", wrap(async (req) => {
    const b = RunBody.parse(req.body);
    return runBatch(db, req.params.id, b.selection, { ...pd, approvedUsd: b.approvedUsd });
  }));

  app.post<{ Params: { id: string; spec: string } }>("/api/projects/:id/assets/:spec/regenerate", wrap(async (req) => {
    await regenerateAsset(db, req.params.id, req.params.spec, pd);
    return { ok: true };
  }));

  app.get<{ Params: { id: string } }>("/api/projects/:id/assets", async (req, reply) => {
    if (!getProject(db, req.params.id)) return reply.code(404).send({ error: "not_found" });
    return listAssets(db, req.params.id);
  });

  app.get<{ Params: { id: string; spec: string } }>("/api/projects/:id/assets/:spec/file", async (req, reply) => {
    const a = listAssets(db, req.params.id).find((x) => x.specId === req.params.spec);
    if (!a) return reply.code(404).send({ error: "not_found" });
    const file = path.join(assetsRoot(config, req.params.id), a.file);
    if (!fs.existsSync(file)) return reply.code(404).send({ error: "file_missing" });
    return reply.header("content-type", a.mime).send(fs.readFileSync(file));
  });

  app.post<{ Params: { id: string } }>("/api/projects/:id/code/generate", wrap(async (req) => generateCode(db, req.params.id, { llm: deps.llm, config })));

  app.post<{ Params: { id: string } }>("/api/projects/:id/build", wrap(async (req) => {
    const p = getProject(db, req.params.id);
    if (!p) throw new PipelineError("not_found", "Proyek tidak ditemukan.");
    return runBuild(initWorkspace(config, p));
  }));

  app.post<{ Params: { id: string } }>("/api/projects/:id/playtest/autofix-step", wrap(async (req) =>
    autofixStep(db, req.params.id, ErrorsBody.parse(req.body).errors, { llm: deps.llm, config })));

  app.post<{ Params: { id: string } }>("/api/projects/:id/playtest/ready", wrap(async (req) => {
    markPlaytestReady(db, req.params.id);
    return { ok: true };
  }));

  app.get<{ Params: { id: string } }>("/api/projects/:id/cost", async (req, reply) => {
    if (!getProject(db, req.params.id)) return reply.code(404).send({ error: "not_found" });
    const lines = db.prepare("SELECT provider, COUNT(*) AS calls, SUM(usd) AS usd FROM cost_ledger WHERE project_id = ? GROUP BY provider").all(req.params.id) as { provider: string; calls: number; usd: number }[];
    return { lines, totalUsd: lines.reduce((t, l) => t + l.usd, 0) };
  });
}
