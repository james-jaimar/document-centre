import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { usePerfectBoundStage } from "@/components/order/PerfectBoundBuilderFrame";

function StageCheck() {
  const [stage, setStage] = usePerfectBoundStage();
  const location = useLocation();
  return <><output aria-label="Current book stage">{stage}</output><output aria-label="Query">{location.search}</output><button onClick={() => setStage("paper")}>Paper & Printing</button><button onClick={() => setStage("cover")}>Cover Studio</button></>;
}
describe("perfect-bound stage guidance", () => {
  it("opens Cover Studio by default", () => {
    render(<MemoryRouter><StageCheck /></MemoryRouter>);
    expect(screen.getByLabelText("Current book stage")).toHaveTextContent("cover");
  });
  it("allows checking paper and returning to the cover without losing other query options", () => {
    render(<MemoryRouter initialEntries={["/build?source=bookshelf"]}><StageCheck /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "Paper & Printing" }));
    expect(screen.getByLabelText("Current book stage")).toHaveTextContent("paper");
    expect(screen.getByLabelText("Query")).toHaveTextContent("source=bookshelf&bookStage=paper");
    fireEvent.click(screen.getByRole("button", { name: "Cover Studio" }));
    expect(screen.getByLabelText("Current book stage")).toHaveTextContent("cover");
    expect(screen.getByLabelText("Query")).toHaveTextContent("source=bookshelf&bookStage=cover");
  });
  it("keeps an explicitly selected paper stage on reload", () => {
    render(<MemoryRouter initialEntries={["/build?bookStage=paper"]}><StageCheck /></MemoryRouter>);
    expect(screen.getByLabelText("Current book stage")).toHaveTextContent("paper");
  });
});