import { describe, expect, it } from "vitest";
import {
  FONT_SIGN_OFF_VERSION,
  describeFonts,
  fontBlocker,
  fontGateState,
} from "../../supabase/functions/order-engine/font-gate";

const signed = { accepted_at: "2026-12-19T18:00:00Z", version: FONT_SIGN_OFF_VERSION };

describe("font sign-off rules", () => {
  it("passes files with every font embedded, and files never font-checked", () => {
    expect(fontGateState({ fonts: { checked: true, status: "ok" } })).toBe("ok");
    expect(fontGateState({})).toBe("ok");
    expect(fontGateState(null)).toBe("ok");
  });

  it("rejects a file with a font that cannot be embedded or matched, sign-off or not", () => {
    const preflight = { fonts: { status: "rejected", missing: ["Wedding Swirl"] }, fonts_acceptance: signed };
    expect(fontGateState(preflight)).toBe("rejected");
    expect(fontBlocker([{ file_name: "invite.pdf", preflight_data: preflight }])).toContain("invite.pdf cannot be printed");
  });

  it("holds a converted font until the customer signs the preview off", () => {
    const fonts = { status: "needs_acceptance", converted: [{ font: "Garamond", to: "EB Garamond" }] };
    expect(fontGateState({ fonts })).toBe("needs_acceptance");
    expect(fontBlocker([{ file_name: "menu.pdf", preflight_data: { fonts } }])).toContain("menu.pdf");
    expect(fontGateState({ fonts, fonts_acceptance: signed })).toBe("accepted");
    expect(fontBlocker([{ file_name: "menu.pdf", preflight_data: { fonts, fonts_acceptance: signed } }])).toBeNull();
  });

  it("asks again when the sign-off was for older wording", () => {
    const fonts = { status: "needs_acceptance" };
    const old = { accepted_at: signed.accepted_at, version: FONT_SIGN_OFF_VERSION - 1 };
    expect(fontGateState({ fonts, fonts_acceptance: old })).toBe("needs_acceptance");
  });

  it("names rejected files before files still waiting for sign-off", () => {
    const message = fontBlocker([
      { file_name: "a.docx", preflight_data: { fonts: { status: "needs_acceptance" } } },
      { file_name: "b.pdf", preflight_data: { fonts: { status: "rejected", missing: ["X"] } } },
    ]);
    expect(message).toContain("b.pdf");
    expect(message).not.toContain("a.docx");
  });

  it("tells the customer which fonts were swapped and that Office files were converted", () => {
    const pdf = describeFonts({ fonts: { source: "pdf", status: "needs_acceptance", converted: [{ font: "Garamond", to: "EB Garamond" }] } });
    expect(pdf?.tone).toBe("confirm");
    expect(pdf?.lines.join(" ")).toContain("Garamond → EB Garamond");

    const word = describeFonts({ fonts: { source: "office", status: "needs_acceptance", converted: [], converted_document: true } });
    expect(word?.title).toBe("Converted — please check the preview");
    expect(word?.lines.join(" ")).toContain("page breaks can move");

    const bad = describeFonts({ fonts: { source: "pdf", status: "rejected", missing: ["Wedding Swirl"] } });
    expect(bad?.tone).toBe("reject");
    expect(bad?.lines.join(" ")).toContain("Wedding Swirl");

    expect(describeFonts({ fonts: { status: "ok" } })).toBeNull();
  });
});
