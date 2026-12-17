import { useEffect, useState } from "react";
import { api, type Project } from "../api";

export function ProjectsPage() {
  const [list, setList] = useState<Project[]>([]);
  const [name, setName] = useState("");
  const [idea, setIdea] = useState("");
  const [engine, setEngine] = useState<"phaser" | "three">("phaser");
  const [msg, setMsg] = useState<string | null>(null);

  const load = () => api<Project[]>("GET", "/api/projects").then(setList).catch((e) => setMsg(e.message));
  useEffect(() => { load(); }, []);

  const create = async () => {
    try {
      const p = await api<Project>("POST", "/api/projects", { name, idea, engine });
      location.hash = `#/projects/${p.id}`;
    } catch (e) { setMsg((e as Error).message); }
  };

  return (
    <div>
      <h2>Proyek</h2>
      <ul>{list.map((p) => <li key={p.id}><a href={`#/projects/${p.id}`}>{p.name}</a> ({p.engine})</li>)}</ul>
      <h3>Proyek baru</h3>
      <p><label>Nama <input value={name} onChange={(e) => setName(e.target.value)} /></label></p>
      <p><label>Ide game singkat <textarea rows={4} value={idea} onChange={(e) => setIdea(e.target.value)} /></label></p>
      <p><label>Engine{" "}
        <select value={engine} onChange={(e) => setEngine(e.target.value as "phaser" | "three")}>
          <option value="phaser">Phaser (2D)</option>
          <option value="three">Three.js (3D)</option>
        </select>
      </label></p>
      <button disabled={!name.trim() || !idea.trim()} onClick={create}>Buat proyek</button>
      {msg && <p className="error">{msg}</p>}
    </div>
  );
}
