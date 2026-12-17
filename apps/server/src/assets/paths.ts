import path from "node:path";

export class InvalidAssetNameError extends Error {
  code = "invalid_asset_name" as const;
  constructor(name: string) {
    super(`invalid_asset_name: nama aset tidak aman atau kosong (${JSON.stringify(name)})`);
  }
}

export function slugify(s: string): string {
  return s
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[-.]+|-+$/g, "");
}

/** Mengembalikan path absolut di bawah root, atau melempar invalid_asset_name. */
export function safeAssetPath(root: string, name: string): string {
  const raw = name.trim();
  if (!raw || raw.startsWith("/") || raw.startsWith("\\") || /^[a-zA-Z]:/.test(raw)) throw new InvalidAssetNameError(name);
  const segments = raw.split(/[\\/]+/);
  if (segments.some((s) => s === ".." || s === "." || s === "")) throw new InvalidAssetNameError(name);
  const slugs = segments.map(slugify);
  if (slugs.some((s) => !s)) throw new InvalidAssetNameError(name);
  const full = path.join(root, ...slugs);
  const rel = path.relative(root, full);
  if (rel.startsWith("..") || path.isAbsolute(rel)) throw new InvalidAssetNameError(name);
  return full;
}
