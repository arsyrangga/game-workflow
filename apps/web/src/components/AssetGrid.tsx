import type { StoredAsset } from "../api";
import { Viewer3D } from "./Viewer3D";

interface Props {
  projectId: string;
  assets: StoredAsset[];
  failed: { assetId: string; error: string }[];
  onRegenerate?: (specId: string) => void;
}

const fileUrl = (projectId: string, specId: string) => `/api/projects/${projectId}/assets/${encodeURIComponent(specId)}/file`;
const size = (b: number) => (b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1048576).toFixed(1)} MB`);

export function AssetGrid({ projectId, assets, failed, onRegenerate }: Props) {
  return (
    <div className="grid">
      {assets.map((a) => (
        <figure key={a.id} className="card">
          {a.mime.startsWith("image/") ? <img src={fileUrl(projectId, a.specId)} alt={a.specId} /> : <Viewer3D src={fileUrl(projectId, a.specId)} />}
          <figcaption>
            <strong>{a.specId}</strong> · {a.provider} · {size(a.bytes)}
            {onRegenerate && <div><button onClick={() => onRegenerate(a.specId)}>Regenerate</button></div>}
          </figcaption>
        </figure>
      ))}
      {failed.map((f) => (
        <figure key={f.assetId} className="card failed">
          <figcaption>
            <strong>{f.assetId}</strong> gagal: {f.error}
            {onRegenerate && <div><button onClick={() => onRegenerate(f.assetId)}>Coba lagi</button></div>}
          </figcaption>
        </figure>
      ))}
    </div>
  );
}
