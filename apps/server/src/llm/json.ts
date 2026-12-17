/** Mengambil JSON dari teks LLM: mendukung pagar kode ```json ... ``` dan teks di sekitar objek. */
export function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced?.[1] ?? text).trim();
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.search(/[{[]/);
    const end = Math.max(candidate.lastIndexOf("}"), candidate.lastIndexOf("]"));
    if (start === -1 || end <= start) throw new Error("tidak ada JSON pada respons");
    return JSON.parse(candidate.slice(start, end + 1));
  }
}
