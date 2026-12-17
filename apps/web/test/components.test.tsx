// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent, cleanup } from "@testing-library/react";
import { CostGuard, type GuardAsset, type Estimate } from "../src/components/CostGuard";
import { PrPanel } from "../src/components/PrPanel";

afterEach(cleanup);

const assets: GuardAsset[] = [
  { id: "a", name: "Hero", kind: "sprite" },
  { id: "b", name: "Peti", kind: "model_geo" },
  { id: "c", name: "Orc", kind: "model_organic" },
];
const prices: Record<string, number> = { seedream: 0.02, sculta: 0, tripo: 0.3 };
const provider = (kind: string, override?: string) => (override ? override : kind === "model_organic" ? "tripo" : kind === "model_geo" ? "sculta" : "seedream");
const estimate = vi.fn(async (sel: Record<string, { include: boolean; override?: "sculta" }>): Promise<Estimate> => {
  const lines = assets.filter((a) => sel[a.id]?.include !== false).map((a) => ({ assetId: a.id, provider: provider(a.kind, sel[a.id]?.override), usd: prices[provider(a.kind, sel[a.id]?.override)]! }));
  return { lines, totalUsd: lines.reduce((t, l) => t + l.usd, 0) };
});

describe("CostGuard", () => {
  it("menampilkan total dan memperbaruinya saat aset dibatalkan / dialihkan ke Sculta", async () => {
    render(<CostGuard assets={assets} estimate={estimate} onApprove={() => {}} />);
    await waitFor(() => expect(screen.getByTestId("total").textContent).toBe("$0.32"));
    fireEvent.click(screen.getByLabelText("Sertakan Hero"));
    await waitFor(() => expect(screen.getByTestId("total").textContent).toBe("$0.30"));
    fireEvent.click(screen.getByLabelText("Alihkan Orc ke Sculta"));
    await waitFor(() => expect(screen.getByTestId("total").textContent).toBe("$0.00"));
  });
  it("tombol setujui mengirim selection dan approvedUsd sesuai total terakhir", async () => {
    const onApprove = vi.fn();
    render(<CostGuard assets={assets} estimate={estimate} onApprove={onApprove} />);
    await waitFor(() => expect(screen.getByTestId("total").textContent).toBe("$0.32"));
    fireEvent.click(screen.getByLabelText("Sertakan Peti"));
    await waitFor(() => expect(screen.getByTestId("total").textContent).toBe("$0.32"));
    fireEvent.click(screen.getByRole("button", { name: /Setujui biaya/ }));
    expect(onApprove).toHaveBeenCalledWith({ a: { include: true }, b: { include: false }, c: { include: true } }, 0.32);
  });
  it("estimasi gagal (harga belum diisi) menampilkan pesan dan menonaktifkan persetujuan", async () => {
    const failing = vi.fn(async () => { throw new Error("harga untuk provider tripo belum diisi"); });
    render(<CostGuard assets={assets} estimate={failing} onApprove={() => {}} />);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("tripo"));
    expect((screen.getByRole("button", { name: /Setujui biaya/ }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("PrPanel", () => {
  it("tombol Buka PR nonaktif sebelum gate lolos; aktif setelahnya dan mengirim owner/nama", () => {
    const onOpen = vi.fn();
    const { rerender } = render(<PrPanel gateOk={false} defaultRepo="arsyrangga/game-workflow" onRunGate={() => {}} onOpen={onOpen} />);
    const btn = () => screen.getByRole("button", { name: "Buka PR" }) as HTMLButtonElement;
    expect(btn().disabled).toBe(true);
    rerender(<PrPanel gateOk={true} defaultRepo="arsyrangga/game-workflow" onRunGate={() => {}} onOpen={onOpen} />);
    expect(btn().disabled).toBe(false);
    fireEvent.click(btn());
    expect(onOpen).toHaveBeenCalledWith("arsyrangga", "game-workflow");
  });
  it("format repo salah menonaktifkan tombol", () => {
    render(<PrPanel gateOk={true} defaultRepo="../x" onRunGate={() => {}} onOpen={() => {}} />);
    expect((screen.getByRole("button", { name: "Buka PR" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
