export class GithubError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = "GithubError";
  }
}

export interface PullArgs { owner: string; repo: string; title: string; head: string; base: string; body: string }

export function createGithubClient(opts: { token: string; apiBase?: string }) {
  const apiBase = opts.apiBase ?? "https://api.github.com";
  return {
    async createPull(a: PullArgs): Promise<{ url: string; number: number }> {
      let res: Response;
      try {
        res = await fetch(`${apiBase}/repos/${a.owner}/${a.repo}/pulls`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${opts.token}`,
            accept: "application/vnd.github+json",
            "content-type": "application/json",
            "user-agent": "game-studio",
            "x-github-api-version": "2022-11-28",
          },
          body: JSON.stringify({ title: a.title, head: a.head, base: a.base, body: a.body }),
        });
      } catch {
        throw new GithubError(0, "GitHub tidak dapat dihubungi.");
      }
      const data: any = await res.json().catch(() => ({}));
      if (res.status === 401 || res.status === 403) {
        throw new GithubError(res.status, "GitHub menolak token (periksa GITHUB_TOKEN dan izin Pull requests: Read and write).");
      }
      if (!res.ok) throw new GithubError(res.status, `GitHub gagal membuat PR (status ${res.status}): ${String(data.message ?? "").slice(0, 200)}`);
      return { url: data.html_url, number: data.number };
    },
  };
}
