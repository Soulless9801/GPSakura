// @vitest-environment jsdom
import { render, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";

const table = vi.hoisted(() => ({ rows: [] as string[][] }));

vi.mock("/src/components/tables/DataTable", () => ({
    default: ({ rows }: { rows: string[][] }) => {
        table.rows = rows;
        return null;
    },
}));

import CodeforcesTable from "./CodeforcesTable";

it("splits on tabs only, and skips rows without a name instead of losing the table", async () => {
    const sheet = [
        "Rating\tProblem Name\tProblem Link\tSubmission",
        "1500\tRead; then write\thttps://a.com/p\thttps://a.com/s",
        "1600",
        "1700\t ",
        "",
        "1800\tNo links yet",
    ].join("\r\n");
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(sheet))));
    render(<CodeforcesTable />);
    await waitFor(() => { expect(table.rows).toHaveLength(2); });
    expect(table.rows[0]).toEqual([
        "1500",
        '<a href="https://a.com/p" class="table-link">Read; then write</a>',
        '<a href="https://a.com/s" class="table-link">Codeforces</a>',
    ]);
    expect(table.rows[1][1]).toBe('<a href="#" class="table-link">No links yet</a>');
});
