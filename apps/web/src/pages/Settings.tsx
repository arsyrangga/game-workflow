import { useEffect, useState } from "react";
import { api, type Settings } from "../api";

export function SettingsPage() {
  const [s, setS] = useState<Settings | null>(null);
  const [secrets, setSecrets] = useState<Record<string, boolean>>({});
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    api<Settings>("GET", "/api/settings").then(setS).catch((e) => setMsg(e.message));
    api<Record<string, boolean>>("GET", "/api/settings/secrets").then(setSecrets).catch(() => {});
  }, []);
  if (!s) return <p>{msg ?? "Memuat…"}</p>;

  const save = async () => {
    try { setS(await api<Settings>("PUT", "/api/settings", s)); setMsg("Tersimpan."); } catch (e) { setMsg((e as Error).message); }
  };
  const price = (k: string) => (
    <label key={k}>Harga {k} (USD/aset){" "}
      <input type="number" step="0.001" min="0" value={s.prices[k] ?? ""} onChange={(e) => setS({ ...s, prices: { ...s.prices, [k]: e.target.value === "" ? NaN : Number(e.target.value) } })} />
    </label>
  );

  return (
    <div>
      <h2>Pengaturan</h2>
      <h3>Status kunci (.env)</h3>
      <ul>{Object.entries({ llm: "LLM_API_KEY (9Router)", openrouter: "OPENROUTER_API_KEY (Seedream)", tripo: "TRIPO_API_KEY", github: "GITHUB_TOKEN" }).map(([k, label]) => (
        <li key={k}>{label}: {secrets[k] ? "terkonfigurasi" : "belum diisi"}</li>
      ))}</ul>
      <h3>Peran model (nama model 9Router atau combo)</h3>
      <p><label>Architect (arsitektur, bug kompleks) <input value={s.models.architect} onChange={(e) => setS({ ...s, models: { ...s.models, architect: e.target.value } })} /></label></p>
      <p><label>Bulk (konten massal, skrip Sculta) <input value={s.models.bulk} onChange={(e) => setS({ ...s, models: { ...s.models, bulk: e.target.value } })} /></label></p>
      <h3>Harga untuk Cost Guard</h3>
      <p>Harga Seedream menurut halaman model ~$0,02 per gambar keluaran dan ~$0,008 per gambar referensi; sesuaikan bila memakai style anchor.</p>
      <p>{["seedream", "sculta", "tripo"].map(price)}</p>
      <p><label>Konkurensi batch <input type="number" min="1" max="16" value={s.concurrency} onChange={(e) => setS({ ...s, concurrency: Number(e.target.value) })} /></label></p>
      <button onClick={save}>Simpan</button> {msg && <span>{msg}</span>}
    </div>
  );
}
