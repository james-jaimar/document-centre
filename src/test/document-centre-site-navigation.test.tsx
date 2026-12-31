import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, useNavigate } from "react-router-dom";
import { fireEvent } from "@testing-library/react";
import DocumentCentreSiteBoundary from "@/components/DocumentCentreSiteBoundary";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function setup(hostname: string, path: string) {
  const replace = vi.fn();
  const realWindow = window;
  vi.stubGlobal("window", new Proxy(realWindow, {
    get(target, key) {
      if (key === "location") return { hostname, replace };
      return Reflect.get(target, key);
    },
  }));
  function Portal() {
    const navigate = useNavigate();
    return <button onClick={() => navigate(-1)}>Browser back</button>;
  }
  render(<MemoryRouter initialEntries={["/?source=back#top", path]} initialIndex={1}>
    <DocumentCentreSiteBoundary><Portal /></DocumentCentreSiteBoundary>
  </MemoryRouter>);
  return replace;
}

describe("Document Centre site navigation handoff", () => {
  it("hands Back from the portal to the print site without rendering the old page", () => {
    const replace = setup("document-centre.com", "/t/document-centre/main");
    expect(replace).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Browser back" }));
    expect(replace).toHaveBeenCalledWith("/?source=back#top");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("also hands marketing pages on www back to the standalone site", () => {
    const replace = setup("www.document-centre.com", "/company-printing");
    expect(replace).toHaveBeenCalledWith("/company-printing");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it.each(["printshopsoftware.net", "localhost", "shop.document-centre.com", "document-centre.lovable.app"])(
    "leaves software, shop and preview navigation unchanged on %s", (host) => {
      const replace = setup(host, "/t/document-centre/main");
      fireEvent.click(screen.getByRole("button", { name: "Browser back" }));
      expect(replace).not.toHaveBeenCalled();
      expect(screen.getByRole("button")).toBeInTheDocument();
    },
  );

  it.each(["/auth", "/admin", "/platform", "/pricing", "/t/document-centre/main"])(
    "keeps %s in the app", (path) => {
      expect(setup("document-centre.com", path)).not.toHaveBeenCalled();
      expect(screen.getByRole("button")).toBeInTheDocument();
    },
  );
});