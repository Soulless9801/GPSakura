import { describe, expect, it } from "vitest";

import { onePerPlayer } from "./presence";

const entry = (clientId: string, timestamp: number, team?: number) => ({ clientId, timestamp, data: { team } });

describe("onePerPlayer", () => {
    it("keeps the newest entry with a team, whatever the order", () => {
        const older = entry("a", 1, 0);
        const newer = entry("a", 2, 1);
        const undecided = entry("a", 3, -1);
        for (const entries of [[older, newer, undecided], [undecided, newer, older], [newer, undecided, older]]) {
            expect(onePerPlayer(entries)).toEqual([newer]);
        }
    });

    it("keeps the newest entry of a player without a team", () => {
        expect(onePerPlayer([entry("a", 2, -1), entry("a", 1)])).toEqual([entry("a", 2, -1)]);
    });

    it("leaves different players alone, in the order they came", () => {
        const entries = [entry("b", 5, 1), entry("a", 1, 0), { clientId: "c", timestamp: 0 }];
        expect(onePerPlayer(entries)).toEqual(entries);
    });
});
