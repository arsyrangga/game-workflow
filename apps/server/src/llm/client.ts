import type { ZodType } from "zod";
import type { AppConfig } from "../config.js";
import type { Db } from "../db.js";
import { getSettings } from "../settings.js";
import { extractJson } from "./json.js";

export type LlmRole = "architect" | "bulk";
export interface ChatMessage { role: "system" | "user" | "assistant"; content: string }
export interface ChatResult { text: string; usage: { promptTokens: number; completionTokens: number } }

export type LlmErrorKind = "unreachable" | "unauthorized" | "bad_response" | "not_configured";
export class LlmError extends Error {
  constructor(public kind: LlmErrorKind, message: string) {
    super(message);
    this.name = "LlmError";
  }
}

/** Antarmuka yang dipakai tahap pipeline; mudah diganti dengan tiruan pada tes. */
export interface LlmClient {
  chat(role: LlmRole, messages: ChatMessage[], opts?: { json?: boolean }): Promise<ChatResult>;
  chatJson<T>(role: LlmRole, messages: ChatMessage[], schema: ZodType<T>): Promise<T>;
}

export function createLlmClient(config: AppConfig, db: Db): LlmClient {
  async function chat(role: LlmRole, messages: ChatMessage[], opts: { json?: boolean } = {}): Promise<ChatResult> {
    const model = getSettings(db).models[role];
    if (!model) throw new LlmError("not_configured", `Model untuk peran "${role}" belum diisi. Isi di halaman Pengaturan.`);
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (config.llmApiKey) headers.authorization = `Bearer ${config.llmApiKey}`;
    const body: Record<string, unknown> = { model, messages };
    if (opts.json) body.response_format = { type: "json_object" };

    let res: Response;
    try {
      res = await fetch(`${config.llmBaseUrl.replace(/\/$/, "")}/chat/completions`, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(config.llmTimeoutMs) });
    } catch (e) {
      if ((e as Error).name === "TimeoutError") throw new LlmError("unreachable", `Gateway LLM tidak menjawab dalam batas waktu (${config.llmTimeoutMs} ms).`);
      throw new LlmError("unreachable", `Gateway LLM tidak dapat dihubungi di ${config.llmBaseUrl}. Pastikan 9Router berjalan.`);
    }
    if (res.status === 401 || res.status === 403) throw new LlmError("unauthorized", "Gateway LLM menolak kunci API (periksa LLM_API_KEY).");
    if (!res.ok) throw new LlmError("bad_response", `Gateway LLM mengembalikan status ${res.status}.`);
    let data: any;
    try { data = await res.json(); } catch { throw new LlmError("bad_response", "Respons gateway LLM bukan JSON."); }
    const text = data?.choices?.[0]?.message?.content;
    if (typeof text !== "string") throw new LlmError("bad_response", "Respons gateway LLM tidak memuat teks.");
    return { text, usage: { promptTokens: data.usage?.prompt_tokens ?? 0, completionTokens: data.usage?.completion_tokens ?? 0 } };
  }

  async function chatJson<T>(role: LlmRole, messages: ChatMessage[], schema: ZodType<T>): Promise<T> {
    let convo = messages;
    let lastProblem = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      const { text } = await chat(role, convo, { json: true });
      try {
        const parsed = schema.safeParse(extractJson(text));
        if (parsed.success) return parsed.data;
        lastProblem = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
      } catch (e) {
        lastProblem = (e as Error).message;
      }
      convo = [...messages, { role: "assistant", content: text }, { role: "user", content: `Respons Anda tidak valid (${lastProblem}). Kirim ulang hanya JSON yang valid sesuai skema.` }];
    }
    throw new LlmError("bad_response", `LLM tidak mengembalikan JSON yang valid: ${lastProblem}`);
  }

  return { chat, chatJson };
}
