import type { CanvasSize } from "@/components/preview/previewTypes";

/** Explicit front/back assignments win; only duplex body pages share a sheet. */
export function sheetFaces(page: number, roles: string[], duplex: boolean[], count: number) {
  const front = roles.indexOf("front_cover");
  const back = roles.indexOf("back_cover");
  if (front >= 0 || back >= 0) return { front: front >= 0 ? front : null, back: back >= 0 ? back : null };
  const start = duplex[page] ? Math.floor(page / 2) * 2 : page;
  return { front: start < count ? start : null, back: duplex[page] && start + 1 < count ? start + 1 : null };
}

export function sheetSize(selected: CanvasSize | undefined, native: CanvasSize | undefined, ratio = 210 / 297): CanvasSize {
  const size = selected ?? native ?? { widthMm: 100 * ratio, heightMm: 100 };
  if (selected && native && (selected.widthMm > selected.heightMm) !== (native.widthMm > native.heightMm)) {
    return { widthMm: selected.heightMm, heightMm: selected.widthMm };
  }
  return size;
}

export function artworkRect(sourceWidth: number, sourceHeight: number, width: number, height: number, mode: "fit" | "fill") {
  const scale = mode === "fill" ? Math.max(width / sourceWidth, height / sourceHeight) : Math.min(width / sourceWidth, height / sourceHeight);
  const w = sourceWidth * scale, h = sourceHeight * scale;
  return { x: (width - w) / 2, y: (height - h) / 2, width: w, height: h };
}