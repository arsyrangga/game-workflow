import { useEffect, useState } from "react";

export interface GuardAsset { id: string; name: string; kind: string }
export interface Estimate { lines: { assetId: string; provider: string; usd: number }[]; totalUsd: number }
export type Selection = Record<string, { include: boolean; override?: "sculta" }>;

interface Props {
  assets: GuardAsset[];
  estimate: (selection: Selection) => Promise<Estimate>;
  onApprove: (selection: Selection, approvedUsd: number) => void;
}

const usd = (n: number) => `$${n.toFixed(2)}`;

export function CostGuard({ assets, estimate, onApprove }: Props) {
  const [sel, setSel] = useState<Selection>(() => Object.fromEntries(assets.map((a) => [a.id, { include: true }])));
  const [est, setEst] = useState<Estimate | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    setEst(null);
    estimate(sel).then(
      (e) => { if (!stale) { setEst(e); setError(null); } },
      (e) => { if (!stale) setError(e instanceof Error ? e.message : String(e)); },
    );
    return () => { stale = true; };
  }, [sel]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (id: string) => setSel((s) => ({ ...s, [id]: { ...s[id]!, include: !s[id]!.include } }));
  const swap = (id: string) => setSel((s) => {
    const cur = s[id]!;
    const next: Selection[string] = { include: cur.include };
    if (!cur.override) next.override = "sculta";
    return { ...s, [id]: next };
  });
  const line = (id: string) => est?.lines.find((l) => l.assetId === id);

  return (
    <section>
      <h3>Pre-Flight Cost Guard</h3>
      <table>
        <thead><tr><th></th><th>Aset</th><th>Jenis</th><th>Provider</th><th>Biaya</th><th></th></tr></thead>
        <tbody>
          {assets.map((a) => (
            <tr key={a.id}>
              <td><input type="checkbox" aria-label={`Sertakan ${a.name}`} checked={sel[a.id]?.include ?? true} onChange={() => toggle(a.id)} /></td>
              <td>{a.name}</td>
              <td>{a.kind}</td>
              <td>{line(a.id)?.provider ?? (sel[a.id]?.include ? "…" : "-")}</td>
              <td>{line(a.id) ? usd(line(a.id)!.usd) : "-"}</td>
              <td>
                {a.kind === "model_organic" && (
                  <label>
                    <input type="checkbox" aria-label={`Alihkan ${a.name} ke Sculta`} checked={sel[a.id]?.override === "sculta"} onChange={() => swap(a.id)} /> Sculta (gratis)
                  </label>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>Total estimasi: <strong data-testid="total">{est ? usd(est.totalUsd) : "…"}</strong></p>
      {error && <p role="alert" className="error">{error}</p>}
      <button disabled={!est || !!error} onClick={() => est && onApprove(sel, est.totalUsd)}>Setujui biaya &amp; jalankan</button>
    </section>
  );
}
