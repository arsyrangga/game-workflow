import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

export interface GitOptions { remoteUrl: string; token?: string; userName?: string; userEmail?: string }

/** Git CLI di workspace. Token dikirim lewat env (GIT_CONFIG_*), tidak pernah ditulis ke .git/config maupun argumen. */
export function createGit(ws: string, o: GitOptions) {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
  if (o.token) {
    env.GIT_CONFIG_COUNT = "1";
    env.GIT_CONFIG_KEY_0 = "http.extraheader";
    env.GIT_CONFIG_VALUE_0 = `Authorization: Basic ${Buffer.from(`x-access-token:${o.token}`).toString("base64")}`;
  }
  const scrub = (s: string) => {
    let out = s;
    if (o.token) out = out.split(o.token).join("***").split(Buffer.from(`x-access-token:${o.token}`).toString("base64")).join("***");
    return out;
  };
  async function git(...args: string[]): Promise<string> {
    try {
      return (await run("git", args, { cwd: ws, env, maxBuffer: 16 * 1024 * 1024 })).stdout;
    } catch (e: any) {
      throw new Error(scrub(`git ${args[0]} gagal: ${String(e.stderr || e.message).trim()}`));
    }
  }
  return {
    /** Menaruh branch di atas origin/<base> sambil mempertahankan berkas workspace; berkas milik base yang tidak ada di workspace dipulihkan. */
    async prepareBranch(branch: string, base: string): Promise<void> {
      await git("remote", "rm", "origin").catch(() => undefined);
      await git("remote", "add", "origin", o.remoteUrl);
      await git("fetch", "-q", "origin", `+refs/heads/${base}:refs/remotes/origin/${base}`);
      await git("symbolic-ref", "HEAD", `refs/heads/${branch}`);
      await git("reset", "-q", `origin/${base}`);
      const gone = (await git("ls-files", "--deleted", "-z")).split("\0").filter(Boolean);
      if (gone.length) await git("checkout", "--", ...gone);
    },
    async commitAll(message: string): Promise<boolean> {
      await git("add", "-A");
      if (!(await git("status", "--porcelain")).trim()) return false;
      await git("-c", `user.name=${o.userName ?? "Game Studio"}`, "-c", `user.email=${o.userEmail ?? "studio@users.noreply.github.com"}`, "commit", "-q", "-m", message);
      return true;
    },
    async push(branch: string): Promise<void> {
      // branch milik proyek ini (nama unik per proyek): force aman, dan membuat retry setelah PR gagal bisa berhasil
      await git("push", "-q", "origin", `+refs/heads/${branch}:refs/heads/${branch}`);
    },
  };
}
