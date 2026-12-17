import { useCallback, useEffect, useState, type ReactNode } from "react";
import { api, type ProjectDetail, type Stage, type StageName, type StoredAsset } from "../api";
import { CostGuard, type Estimate, type GuardAsset, type Selection } from "../components/CostGuard";
import { AssetGrid } from "../components/AssetGrid";
import { Playtest } from "../components/Playtest";
import { PrPanel } from "../components/PrPanel";

const TITLES: Record<StageName, string> = {
  concept: "1. Ide", gdd: "2. GDD & Asset Manifest", style_bible: "3. Style Bible", assets: "4. Aset (Cost Guard)",
  code: "5. Kode game", playtest: "6. Playtest & auto-fix", pr: "7. Quality gate & Pull Request",
};
const STATUS: Record<string, string> = {
  pending: "belum dimulai", running: "berjalan", awaiting_approval: "menunggu persetujuan", approved: "disetujui", rejected: "ditolak", failed: "gagal",
};

export function PipelinePage({ id }: { id: string }) {
  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [assets, setAssets] = useState<StoredAsset[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [gddText, setGddText] = useState<string | null>(null);
  const [styleN, setStyleN] = useState<1 | 2 | 3>(2);
  const [note, setNote] = useState("");

  const reload = useCallback(async () => {
    try {
      setProject(await api<ProjectDetail>("GET", `/api/projects/${id}`));
      setAssets(await api<StoredAsset[]>("GET", `/api/projects/${id}/assets`));
    } catch (e) { setError((e as Error).message); }
  }, [id]);
  useEffect(() => { reload(); }, [reload]);

  const act = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label); setError(null);
    try { await fn(); } catch (e) { setError((e as Error).message); } finally { setBusy(null); await reload(); }
  };
  const post = (path: string, body?: unknown) => api("POST", `/api/projects/${id}${path}`, body);

  if (!project) return <p>{error ?? "Memuat…"}</p>;
  const stage = (n: StageName): Stage => project.stages.find((s) => s.stage === n)!;
  const prevApproved = (n: StageName) => {
    const i = project.stages.findIndex((s) => s.stage === n);
    return project.stages.slice(0, i).every((s) => s.status === "approved");
  };
  const gdd = stage("gdd").data as { coreLoop?: string; assets?: GuardAsset[] } | null;
  const batch = stage("assets").data as { ok?: string[]; failed?: { assetId: string; error: string }[] } | null;
  const gateOk = (stage("pr").data as { gateOk?: boolean } | null)?.gateOk === true;
  const prUrl = (stage("pr").data as { url?: string } | null)?.url;
  const realAssets = assets.filter((a) => !a.specId.startsWith("style-bible-"));

  const startable = (n: StageName) => prevApproved(n) && ["pending", "failed"].includes(stage(n).status) && !busy;

  const body = (n: StageName): ReactNode => {
    const st = stage(n);
    switch (n) {
      case "concept": return <p>{project.idea}</p>;
      case "gdd": return (
        <>
          <button disabled={!startable("gdd")} onClick={() => act("gdd", () => post("/gdd/generate"))}>Buat GDD</button>
          {gdd && (
            <>
              <p><strong>Core loop:</strong> {gdd.coreLoop}</p>
              {st.status === "awaiting_approval" && (
                <>
                  <textarea rows={12} className="json" value={gddText ?? JSON.stringify(gdd, null, 2)} onChange={(e) => setGddText(e.target.value)} />
                  <div><button onClick={() => act("save-gdd", async () => { await api("PUT", `/api/projects/${id}/gdd`, JSON.parse(gddText ?? JSON.stringify(gdd))); setGddText(null); })}>Simpan sunting GDD</button></div>
                </>
              )}
              <details><summary>Asset Manifest ({gdd.assets?.length ?? 0})</summary><ul>{gdd.assets?.map((a) => <li key={a.id}>{a.name} ({a.kind})</li>)}</ul></details>
            </>
          )}
        </>
      );
      case "style_bible": return (
        <>
          <label>Jumlah gambar{" "}
            <select value={styleN} onChange={(e) => setStyleN(Number(e.target.value) as 1 | 2 | 3)}>{[1, 2, 3].map((n) => <option key={n}>{n}</option>)}</select>
          </label>{" "}
          <button disabled={!startable("style_bible")} onClick={() => act("style", () => post("/style-bible", { n: styleN }))}>Buat Style Bible</button>
          <AssetGrid projectId={id} assets={assets.filter((a) => a.specId.startsWith("style-bible-"))} failed={[]} />
        </>
      );
      case "assets": return (
        <>
          {startable("assets") && gdd?.assets && (
            <CostGuard
              assets={gdd.assets}
              estimate={(selection: Selection) => api<Estimate>("POST", `/api/projects/${id}/cost/estimate`, { selection })}
              onApprove={(selection, approvedUsd) => act("assets", () => post("/assets/run", { selection, approvedUsd }))}
            />
          )}
          {(st.status === "awaiting_approval" || st.status === "failed") && (
            <AssetGrid projectId={id} assets={realAssets} failed={batch?.failed ?? []} onRegenerate={(spec) => act("regen", () => post(`/assets/${encodeURIComponent(spec)}/regenerate`))} />
          )}
        </>
      );
      case "code": return (
        <>
          <button disabled={!startable("code")} onClick={() => act("code", () => post("/code/generate"))}>Buat kode game</button>
          {st.data?.filesChanged && <ul>{(st.data.filesChanged as string[]).map((f) => <li key={f}><code>{f}</code></li>)}</ul>}
        </>
      );
      case "playtest": return prevApproved("playtest") ? <Playtest projectId={id} onChanged={reload} /> : <p>Menunggu kode disetujui.</p>;
      case "pr": return (
        <>
          <PrPanel
            gateOk={gateOk}
            defaultRepo="arsyrangga/game-workflow"
            onRunGate={() => act("gate", () => post("/gate"))}
            onOpen={(owner, name) => act("pr", () => post("/pr", { owner, name }))}
          />
          {prUrl && <p>PR dibuka: <a href={prUrl} target="_blank" rel="noreferrer">{prUrl}</a></p>}
        </>
      );
    }
  };

  return (
    <div>
      <h2>{project.name} <small>({project.engine})</small></h2>
      {busy && <p className="busy">Memproses: {busy}…</p>}
      {error && <p role="alert" className="error">{error}</p>}
      {project.stages.map((s) => (
        <section key={s.stage} className={`stage ${s.status}`}>
          <h3>{TITLES[s.stage]} <span className="badge">{STATUS[s.status]}</span></h3>
          {s.note && <p><em>Catatan: {s.note}</em></p>}
          {body(s.stage)}
          {s.status === "awaiting_approval" && s.stage !== "playtest" && (
            <div className="approval">
              <button onClick={() => act("approve", () => post(`/stages/${s.stage}/approve`))}>Setujui</button>{" "}
              <input placeholder="Catatan revisi" value={note} onChange={(e) => setNote(e.target.value)} />{" "}
              <button onClick={() => act("reject", () => post(`/stages/${s.stage}/reject`, { note }))}>Tolak</button>
            </div>
          )}
          {s.stage === "playtest" && s.status !== "approved" && prevApproved("playtest") && (
            <div className="approval"><button onClick={() => act("approve", async () => { await post("/playtest/ready"); await post("/stages/playtest/approve"); })}>Game berjalan normal: setujui playtest</button></div>
          )}
        </section>
      ))}
    </div>
  );
}
