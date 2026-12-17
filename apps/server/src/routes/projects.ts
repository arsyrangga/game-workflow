import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import type { Db } from "../db.js";
import { STAGES, PipelineError, approve, reject, createProject, getProject, listProjects, type StageName } from "../pipeline/machine.js";

const CreateSchema = z.object({ name: z.string().trim().min(1), idea: z.string().trim().min(1), engine: z.enum(["phaser", "three"]) });
const RejectSchema = z.object({ note: z.string().optional() }).optional();

export function sendPipelineError(reply: FastifyReply, e: unknown): FastifyReply {
  if (e instanceof PipelineError) return reply.code(e.code === "not_found" ? 404 : 409).send({ error: e.code, message: e.message });
  throw e;
}

export function projectRoutes(app: FastifyInstance, db: Db): void {
  app.post("/api/projects", async (req, reply) => {
    const parsed = CreateSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_project", issues: parsed.error.issues });
    return createProject(db, parsed.data);
  });
  app.get("/api/projects", async () => listProjects(db));
  app.get<{ Params: { id: string } }>("/api/projects/:id", async (req, reply) => {
    const p = getProject(db, req.params.id);
    return p ?? reply.code(404).send({ error: "not_found" });
  });
  for (const action of ["approve", "reject"] as const) {
    app.post<{ Params: { id: string; stage: string } }>(`/api/projects/:id/stages/:stage/${action}`, async (req, reply) => {
      const stage = req.params.stage as StageName;
      if (!STAGES.includes(stage)) return reply.code(400).send({ error: "invalid_stage" });
      try {
        if (action === "approve") approve(db, req.params.id, stage);
        else reject(db, req.params.id, stage, RejectSchema.parse(req.body)?.note);
      } catch (e) {
        return sendPipelineError(reply, e);
      }
      return getProject(db, req.params.id);
    });
  }
}
