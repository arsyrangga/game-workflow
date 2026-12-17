import type { StoredAsset } from "../assets/store.js";

export interface PrBodyInput {
  summary: string;
  filesChanged: string[];
  assets: StoredAsset[];
  costLines: { provider: string; usd: number }[];
}

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function buildPrBody(i: PrBodyInput): string {
  const byProvider = new Map<string, { n: number; usd: number }>();
  for (const l of i.costLines) {
    const cur = byProvider.get(l.provider) ?? { n: 0, usd: 0 };
    byProvider.set(l.provider, { n: cur.n + 1, usd: cur.usd + l.usd });
  }
  const total = i.costLines.reduce((t, l) => t + l.usd, 0);
  const assetRows = i.assets.length
    ? i.assets.map((a) => `| \`${a.file}\` | ${a.provider} | ${size(a.bytes)} | ${typeof a.meta.polygons === "number" ? a.meta.polygons : "-"} |`).join("\n")
    : "| (tidak ada) | | | |";
  const costRows = [...byProvider].map(([p, v]) => `| ${p} | ${v.n} | $${v.usd.toFixed(2)} |`).join("\n") || "| (tidak ada) | | |";
  return `## Ringkasan Perubahan

${i.summary}

**Berkas terdampak:**
${i.filesChanged.map((f) => `- \`${f}\``).join("\n") || "- (tidak ada)"}

**Cara menguji:**
1. \`npm install\`
2. \`npm run dev\` lalu buka alamat yang ditampilkan
3. \`npm run build\` untuk memastikan build produksi lolos

## Preview Aset

| Berkas | Provider | Ukuran | Poligon |
|---|---|---|---|
${assetRows}

## Cost Receipt

| Provider | Panggilan | Biaya |
|---|---|---|
${costRows}

**Total: $${total.toFixed(2)}**

Metadata produksi (prompt, seed, referensi) ada di \`assets.manifest.json\`.
`;
}
