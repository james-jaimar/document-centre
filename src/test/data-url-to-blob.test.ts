import { describe, expect, it } from "vitest";
import { dataUrlToBlob } from "@/lib/dataUrlToBlob";

describe("dataUrlToBlob", () => {
  it("decodes the payload and keeps the declared mime type", () => {
    const blob = dataUrlToBlob("data:image/png;base64,aGVsbG8=");
    expect(blob.type).toBe("image/png");
    expect(blob.size).toBe(5);
  });

  it("defaults to jpeg when the header carries no mime type", () => {
    const blob = dataUrlToBlob("data:;base64,aGVsbG8=");
    expect(blob.type).toBe("image/jpeg");
    expect(blob.size).toBe(5);
  });

  it("produces the same bytes the canvas wrote", async () => {
    const blob = dataUrlToBlob("data:image/jpeg;base64,QUJDRA==");
    const bytes = await new Promise<Uint8Array>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(blob);
    });
    expect(new TextDecoder().decode(bytes)).toBe("ABCD");
  });
});
