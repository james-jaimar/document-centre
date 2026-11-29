import { describe, it, expect } from "vitest";
import { bindingGramsFromOptions, coverGramsFromOptions, paperGsmFromOptions } from "@/lib/weight/optionWeights";
import { resolveItemWeight } from "@/lib/weight/resolveItemWeight";

const opts = { "Paper Stock": "130gsm-silk", Binding: "wire-silver", Covers: "clear-front-black-back" };

describe("option weights", () => {
  it("reads body gsm from the Paper Stock option", () => {
    expect(paperGsmFromOptions(opts)).toBe(130);
    expect(paperGsmFromOptions({ "Paper Stock": "cart-105" })).toBe(105);
  });
  it("adds PVC front and board back for clear-front covers", () => {
    expect(coverGramsFromOptions(opts, 210, 297)).toBeGreaterThan(30);
    expect(coverGramsFromOptions({ Covers: "cover-none" }, 210, 297)).toBe(0);
  });
  it("gives wire binding a real weight", () => {
    expect(bindingGramsFromOptions(opts, 210, 297)).toBeGreaterThan(0);
    expect(bindingGramsFromOptions({ Binding: "bind-none" }, 210, 297)).toBe(0);
  });
  it("25 x 12pp A4 130gsm wire-bound books weigh over 2 kg", () => {
    const r = resolveItemWeight({
      quantity: 25, widthMm: 210, heightMm: 297,
      sections: [{ pageCount: 12, isDuplex: true, gsm: 130, widthMm: 210, heightMm: 297 }],
      bindingGrams: bindingGramsFromOptions(opts, 210, 297),
      coverGrams: coverGramsFromOptions(opts, 210, 297),
    });
    expect(r.grams).toBeGreaterThan(2000);
    expect(r.grams).toBeLessThan(3000);
  });
});
