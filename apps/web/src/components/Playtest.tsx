import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { attachConsoleBridge, type RuntimeError } from "../sandbox/consoleBridge";

const MAX_ATTEMPTS = 3;

export function Playtest({ projectId, onChanged }: { projectId: string; onChanged: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [errors, setErrors] = useState<RuntimeError[]>([]);
  const [attempts, setAttempts] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => attachConsoleBridge(() => frame.current?.contentWindow ?? null, (e) => setErrors((prev) => [...prev, e].slice(-20))), []);

  const build = async () => {
    setBusy(true); setMessage("Membangun game…");
    try {
      const r = await api<{ ok: boolean; output: string }>("POST", `/api/projects/${projectId}/build`);
      setMessage(r.ok ? "Build berhasil." : `Build gagal:\n${r.output}`);
      if (r.ok) { setErrors([]); setNonce((n) => n + 1); }
    } catch (e) { setMessage((e as Error).message); } finally { setBusy(false); }
  };

  const autofix = async () => {
    setBusy(true); setMessage("Meminta perbaikan dari LLM…");
    try {
      const r = await api<{ attempt: number }>("POST", `/api/projects/${projectId}/playtest/autofix-step`, { errors });
      setAttempts(r.attempt);
      const b = await api<{ ok: boolean; output: string }>("POST", `/api/projects/${projectId}/build`);
      setMessage(b.ok ? `Percobaan ${r.attempt}/${MAX_ATTEMPTS} diterapkan; muat ulang game.` : `Build gagal setelah perbaikan:\n${b.output}`);
      if (b.ok) { setErrors([]); setNonce((n) => n + 1); }
      onChanged();
    } catch (e) { setMessage((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <section>
      <button disabled={busy} onClick={build}>Bangun &amp; muat game</button>{" "}
      <button disabled={busy || errors.length === 0 || attempts >= MAX_ATTEMPTS} onClick={autofix}>Perbaiki otomatis ({attempts}/{MAX_ATTEMPTS})</button>
      {message && <pre className="log">{message}</pre>}
      {/* sandbox tanpa allow-same-origin: game berjalan di origin opak dan tidak dapat membaca halaman studio */}
      <iframe key={nonce} ref={frame} title="Playtest" sandbox="allow-scripts" src={`/play/${projectId}/`} className="playframe" />
      <h4>Error runtime ({errors.length})</h4>
      <ul>{errors.map((e, i) => <li key={i}><code>[{e.source}]</code> {e.message}</li>)}</ul>
    </section>
  );
}
