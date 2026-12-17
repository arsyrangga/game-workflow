import { useState } from "react";

const REPO = /^([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9._-]{1,100})$/;

interface Props { gateOk: boolean; defaultRepo: string; onRunGate: () => void; onOpen: (owner: string, name: string) => void }

export function PrPanel({ gateOk, defaultRepo, onRunGate, onOpen }: Props) {
  const [repo, setRepo] = useState(defaultRepo);
  const m = REPO.exec(repo.trim());
  const valid = !!m && m[2] !== "." && m[2] !== "..";
  return (
    <section>
      <p>Quality gate: <strong>{gateOk ? "lolos" : "belum lolos"}</strong></p>
      <button onClick={onRunGate}>Jalankan quality gate</button>
      <p>
        <label>Repositori tujuan (owner/nama){" "}
          <input value={repo} onChange={(e) => setRepo(e.target.value)} />
        </label>
      </p>
      <button disabled={!gateOk || !valid} onClick={() => m && onOpen(m[1]!, m[2]!)}>Buka PR</button>
    </section>
  );
}
