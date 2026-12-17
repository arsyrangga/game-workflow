// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { attachConsoleBridge } from "../src/sandbox/consoleBridge";

const msg = (source: unknown, data: unknown) => window.dispatchEvent(new MessageEvent("message", { source: source as Window, data }));

describe("attachConsoleBridge", () => {
  it("hanya menerima pesan dari jendela iframe game", () => {
    const game = {} as Window; const other = {} as Window;
    const got: any[] = [];
    const detach = attachConsoleBridge(() => game, (e) => got.push(e));
    msg(other, { __studio: "runtime-error", error: { message: "dari situs lain", source: "console" } });
    msg(game, { __studio: "runtime-error", error: { message: "dari game", stack: "at x", source: "console" } });
    expect(got).toEqual([{ message: "dari game", stack: "at x", source: "console" }]);
    detach();
    msg(game, { __studio: "runtime-error", error: { message: "setelah detach", source: "console" } });
    expect(got).toHaveLength(1);
  });
  it("mengabaikan bentuk pesan tidak valid dan memotong teks panjang", () => {
    const game = {} as Window; const got: any[] = [];
    attachConsoleBridge(() => game, (e) => got.push(e));
    msg(game, "teks biasa");
    msg(game, { __studio: "runtime-error", error: { message: 123, source: "console" } });
    msg(game, { __studio: "runtime-error", error: { message: "x", source: "tidak-dikenal" } });
    msg(game, { __studio: "runtime-error", error: { message: "a".repeat(10000), source: "shader" } });
    expect(got).toHaveLength(1);
    expect(got[0].message.length).toBe(4000);
    expect(got[0].source).toBe("shader");
  });
});
