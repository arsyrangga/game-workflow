import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AppConfig } from "./config.js";
import type { Project } from "./pipeline/machine.js";

const templatesDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../packages/templates");

export const workspacePath = (config: AppConfig, projectId: string) => path.join(config.workspaceDir, projectId);

/** Menyalin template starter ke workspace proyek, lalu git init. Idempoten: workspace yang sudah ada tidak ditimpa. */
export function initWorkspace(config: AppConfig, project: Pick<Project, "id" | "engine">): string {
  const ws = workspacePath(config, project.id);
  if (fs.existsSync(path.join(ws, ".git"))) return ws;
  fs.mkdirSync(ws, { recursive: true });
  fs.cpSync(path.join(templatesDir, project.engine), ws, { recursive: true });
  fs.mkdirSync(path.join(ws, "public", "assets"), { recursive: true });
  fs.writeFileSync(path.join(ws, ".gitignore"), "node_modules/\ndist/\n");
  execFileSync("git", ["init", "-q"], { cwd: ws });
  return ws;
}
