export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export async function api<T>(method: "GET" | "POST" | "PUT", url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? "error", data.message ?? data.error ?? `Permintaan gagal (${res.status})`);
  return data as T;
}

export type StageName = "concept" | "gdd" | "style_bible" | "assets" | "code" | "playtest" | "pr";
export type StageStatus = "pending" | "running" | "awaiting_approval" | "approved" | "rejected" | "failed";
export interface Stage { stage: StageName; status: StageStatus; data: any; note: string | null }
export interface Project { id: string; name: string; idea: string; engine: "phaser" | "three" }
export interface ProjectDetail extends Project { stages: Stage[] }
export interface StoredAsset { id: string; specId: string; kind: string; provider: string; file: string; mime: string; bytes: number; meta: Record<string, unknown> }
export interface Settings { models: { architect: string; bulk: string }; prices: Record<string, number>; concurrency: number }
