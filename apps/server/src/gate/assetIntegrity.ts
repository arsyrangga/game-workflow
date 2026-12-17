import fs from "node:fs";
import path from "node:path";

export interface MissingAsset { file: string; path: string }

const SKIP_DIRS = new Set(["node_modules", "dist", ".git", "public"]);
const CODE_EXT = /\.(ts|tsx|js|jsx|mjs|html|css)$/;
const REF = /(?<![A-Za-z0-9_.-])\/?(assets\/[A-Za-z0-9_\-./]+\.(?:webp|png|jpe?g|gif|svg|glb|gltf|mp3|ogg|wav|json|bin|ktx2))/g;

function* walk(dir: string, root: string): Generator<string> {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) yield* walk(path.join(dir, e.name), root); }
    else if (CODE_EXT.test(e.name)) yield path.relative(root, path.join(dir, e.name)).split(path.sep).join("/");
  }
}

/** Setiap path `assets/...` yang dipanggil kode (dan tiap entri manifest) harus ada di public/. */
export function checkAssetIntegrity(ws: string): { missing: MissingAsset[] } {
  const missing: MissingAsset[] = [];
  const seen = new Set<string>();
  const add = (file: string, p: string) => {
    const key = `${file}\0${p}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (!fs.existsSync(path.join(ws, "public", p))) missing.push({ file, path: p });
  };
  for (const file of walk(ws, ws)) {
    const text = fs.readFileSync(path.join(ws, file), "utf8");
    for (const m of text.matchAll(REF)) add(file, m[1]!);
  }
  const manifest = path.join(ws, "assets.manifest.json");
  if (fs.existsSync(manifest)) {
    try {
      for (const a of JSON.parse(fs.readFileSync(manifest, "utf8")).assets ?? []) if (typeof a.file === "string") add("assets.manifest.json", a.file);
    } catch { missing.push({ file: "assets.manifest.json", path: "(manifest tidak valid)" }); }
  }
  return { missing };
}
