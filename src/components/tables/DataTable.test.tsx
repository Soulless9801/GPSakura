// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import CodeforcesTable from "./CodeforcesTable/CodeforcesTable";
import USACOTable from "./USACOTable/USACOTable";

const firstColumn = (container: HTMLElement) =>
    [...container.querySelectorAll("tbody tr")].map(row => row.querySelector("td")?.textContent);

async function sortByFirstColumn(title: string): Promise<void> {
    await act(async () => {
        fireEvent.click(screen.getAllByText(title)[0]);
        await new Promise(resolve => { setTimeout(resolve, 50); });
    });
}

it("sorts problems by rating as a number, with unrated ones first", async () => {
    const sheet = ["header", "1500\tA", "900\tB", "unrated\tC", "10000\tD"].join("\n");
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(sheet))));
    const { container } = render(<CodeforcesTable />);
    await screen.findByText("A");
    expect(firstColumn(container)).toEqual(["unrated", "900", "1500", "10000"]);
    await sortByFirstColumn("Rating");
    expect(firstColumn(container)).toEqual(["10000", "1500", "900", "unrated"]);
});

it("sorts problems by division, and opens one below the table", async () => {
    const problems = ["gold", "bronze", "platinum", "silver"].map(division => ({ id: division, division, link: "https://a.com", title: division }));
    const opened = { title: "Opened", created: "2026-01-01", updated: "2026-01-01", submission: "int main", language: "cpp" };
    vi.stubGlobal("fetch", vi.fn((_url: string, { body }: { body: string }) =>
        Promise.resolve(new Response(JSON.stringify(body.includes("silver") ? opened : problems)))));
    const { container } = render(<USACOTable />);
    await screen.findByText("gold");
    expect(firstColumn(container)).toEqual(["Bronze", "Silver", "Gold", "Platinum"]);
    fireEvent.click(screen.getAllByText("View")[1]);
    expect(await screen.findByText("Opened")).toBeTruthy();
    expect(screen.getByText("Explanation Pending")).toBeTruthy();
});
