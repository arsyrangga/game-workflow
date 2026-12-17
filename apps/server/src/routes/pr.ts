import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppConfig } from "../config.js";
import type { Db } from "../db.js";
import type { AppDeps } from "../app.js";
import { runGate } from "../gate/index.js";
import { LlmError } from "../llm/client.js";
import { createGit } from "../github/git.js";
import { createGithubClient, GithubError } from "../github/client.js";
import { openBootstrapPr } from "../github/pr.js";
import { getProject } from "../pipeline/machine.js";
import { workspacePath } from "../workspace.js";
import { sendPipelineError } from "./projects.js";

const RepoSchema = z.object({
  owner: z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/),
  name: z.string().regex(/^[A-Za-z0-9._-]{1,100}$/).refine((n) => n !== "." && n !== ".."),
  base: z.string().regex(/^[A-Za-z0-9._\/-]{1,100}$/).optional(),
});

export function prRoutes(app: FastifyInstance, config: AppConfig, db: Db, deps: AppDeps): void {
  app.post<{ Params: { id: string } }>("/api/projects/:id/gate", async (req, reply) => {
    try {
      return await runGate(db, req.params.id, { llm: deps.llm, config });
    } catch (e) {
      if (e instanceof LlmError) return reply.code(502).send({ error: e.kind, message: e.message });
      return sendPipelineError(reply, e);
    }
  });

  // Hanya berjalan dari aksi eksplisit pengguna ("Buka PR").
  app.post<{ Params: { id: string } }>("/api/projects/:id/pr", async (req, reply) => {
    if (!config.githubToken) return reply.code(409).send({ error: "github_unconfigured", message: "GITHUB_TOKEN belum diisi di .env." });
    const repo = RepoSchema.safeParse(req.body);
    if (!repo.success) return reply.code(400).send({ error: "invalid_repo", issues: repo.error.issues });
    if (!getProject(db, req.params.id)) return reply.code(404).send({ error: "not_found" });
    const { owner, name, base } = repo.data;
    try {
      const git = createGit(workspacePath(config, req.params.id), { remoteUrl: `https://github.com/${owner}/${name}.git`, token: config.githubToken });
      return await openBootstrapPr(db, req.params.id, { git, github: createGithubClient({ token: config.githubToken }) }, { owner, name, base });
    } catch (e) {
      if (e instanceof GithubError) return reply.code(502).send({ error: "github_error", message: e.message });
      if (e instanceof Error && e.message.startsWith("git ")) return reply.code(502).send({ error: "git_error", message: e.message });
      return sendPipelineError(reply, e);
    }
  });
}
