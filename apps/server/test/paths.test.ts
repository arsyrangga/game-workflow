import { describe, it, expect } from "vitest";
import path from "node:path";
import { safeAssetPath } from "../src/assets/paths.js";

const root = path.resolve("/tmp/ws/assets");
describe("safeAssetPath", () => {
  it("menormalkan nama menjadi slug di bawah root", () => {
    expect(safeAssetPath(root, "Hero Idle.PNG")).toBe(path.join(root, "hero-idle.png"));
  });
  it.each(["../x", "a/../../x", "/etc/passwd", "C:\\win", "", "   ", "..", "."])("menolak %j", (bad) => {
    expect(() => safeAssetPath(root, bad)).toThrow(/invalid_asset_name/);
  });
  it("mengizinkan subfolder yang aman", () => {
    expect(safeAssetPath(root, "enemies/Orc One.glb")).toBe(path.join(root, "enemies", "orc-one.glb"));
  });
});
