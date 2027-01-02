import { describe, expect, it } from "vitest";

import { onePerPlayer } from "./presence";

const entry = (clientId: string, timestamp: number, team?: number, pickedAt?: number) => ({ clientId, timestamp, data: { team, pickedAt } });

describe("onePerPlayer", () => {
    it.each([
        ["the newest pick, not the newest entry: a tab that reconnects announces its old pick again", entry("a", 1, 0, 20), entry("a", 9, 1, 10)],
        ["a tab with a team", entry("a", 1, 0, 0), entry("a", 9, -1, 0)],
        ["the same team for picks made at the same time", entry("a", 1, 1, 10), entry("a", 9, 0, 10)],
        ["the newest entry when the pick is the same", entry("a", 9, 1, 10), entry("a", 1, 1, 10)],
    ])("keeps %s", (_name, kept, dropped) => {
        expect(onePerPlayer([kept, dropped])).toEqual([kept]);
        expect(onePerPlayer([dropped, kept])).toEqual([kept]);
    });

    it("leaves different players alone, in the order they came", () => {
        const entries = [entry("b", 5, 1, 7), entry("a", 1, 0, 3), { clientId: "c", timestamp: 0 }];
        expect(onePerPlayer(entries)).toEqual(entries);
    });
});
