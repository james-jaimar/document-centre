import { describe, expect, it } from "vitest";
import { sheetFaces, sheetSize, artworkRect } from "@/lib/preview/sheet3d";

describe("two-sided print previews", () => {
  it("uses assigned front and back artwork regardless of document order", () => {
    expect(sheetFaces(0, ["back_cover", "front_cover"], [false, false], 2)).toEqual({ front: 1, back: 0 });
  });
  it("does not put another single-sided flyer on the reverse", () => {
    expect(sheetFaces(0, ["body", "body"], [false, false], 2)).toEqual({ front: 0, back: null });
  });
  it("pairs duplex pages and leaves a missing reverse blank", () => {
    expect(sheetFaces(1, ["body", "body"], [true, true], 2)).toEqual({ front: 0, back: 1 });
    expect(sheetFaces(2, ["body", "body", "body"], [true, true, true], 3)).toEqual({ front: 2, back: null });
    expect(sheetFaces(0, ["front_cover"], [false], 1)).toEqual({ front: 0, back: null });
  });
  it("keeps the chosen 85 × 55 mm card dimensions", () => {
    expect(sheetSize({ widthMm: 85, heightMm: 55 }, { widthMm: 91, heightMm: 61 })).toEqual({ widthMm: 85, heightMm: 55 });
  });
  it("matches the flat preview orientation for portrait A5 flyers", () => {
    expect(sheetSize({ widthMm: 210, heightMm: 148 }, { widthMm: 148, heightMm: 210 })).toEqual({ widthMm: 148, heightMm: 210 });
  });
  it("fits without distortion and fills by cropping rather than stretching", () => {
    expect(artworkRect(200, 100, 100, 100, "fit")).toEqual({ x: 0, y: 25, width: 100, height: 50 });
    expect(artworkRect(200, 100, 100, 100, "fill")).toEqual({ x: -50, y: 0, width: 200, height: 100 });
  });
});