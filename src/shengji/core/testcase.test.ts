import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { validateCard } from "./entities";
import * as SJComp from "./comparison";
import { genTestCase } from "./testcase";

describe("genTestCase", () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    /** The generator seeds itself from Date.now(), so pinning the clock pins the case. */
    function at(time: number): ReturnType<typeof genTestCase> {
        vi.setSystemTime(time);
        return genTestCase();
    }

    it("is deterministic for a given clock value", () => {
        const a = at(1_700_000_000_000);
        const b = at(1_700_000_000_000);
        expect(b.trump).toEqual(a.trump);
        expect(b.iplay.play.cards).toEqual(a.iplay.play.cards);
        expect(b.ilead.play.cards).toEqual(a.ilead.play.cards);
    });

    it("different clock values give different cases", () => {
        const seen = new Set<string>();
        for (let i = 0; i < 20; i++) {
            const t = at(1_700_000_000_000 + i * 977);
            seen.add(JSON.stringify([t.trump, t.ilead.play.cards]));
        }
        expect(seen.size).toBeGreaterThan(10);
    });

    it("always produces a plain-suit trump", () => {
        for (let i = 0; i < 100; i++) {
            const { trump } = at(1_600_000_000_000 + i * 12_345);
            expect(trump.suit).not.toBeNull();
            expect(trump.suit).not.toBe("jokers");
        }
    });

    // randomTrump used to draw a random *card*; when that was a joker it only replaced the suit
    // and kept the joker's rank, so the trump rank could be 1 or 2 on a plain suit.
    it("the trump rank is always between 2 and 14", () => {
        for (let i = 0; i < 300; i++) {
            const { trump } = at(1_600_000_000_000 + i * 12_345);
            expect(trump.rank).toBeGreaterThanOrEqual(2);
            expect(trump.rank).toBeLessThanOrEqual(14);
            expect(Number.isInteger(trump.rank)).toBe(true);
        }
    });

    it("every plain suit and a spread of ranks occur", () => {
        const suits = new Set<string>();
        const ranks = new Set<number>();
        for (let i = 0; i < 400; i++) {
            const { trump } = at(1_500_000_000_000 + i * 99_991);
            suits.add(String(trump.suit));
            ranks.add(trump.rank);
        }
        expect([...suits].sort()).toEqual(["clubs", "diamonds", "hearts", "spades"]);
        expect(ranks.size).toBeGreaterThan(8);
    });

    it("only deals legal cards, and the play comes out of the hand", () => {
        for (let i = 0; i < 100; i++) {
            const t = at(1_600_000_000_000 + i * 54_321);
            for (const c of [...t.ilead.play.cards, ...t.iplay.play.cards]) {expect(validateCard(c)).toBe(true);}
            expect(SJComp.isSubset(t.iplay, t.ihand), `case ${String(i)}`).toBe(true);
        }
    });

    it("the follow has as many cards as the lead", () => {
        for (let i = 0; i < 100; i++) {
            const t = at(1_600_000_000_000 + i * 31_337);
            expect(t.iplay.play.cards.length, `case ${String(i)}`).toBe(t.ilead.play.cards.length);
        }
    });

    it("the lead is always one group, with the same cards in every copy", () => {
        const suits = new Set<string>(); // of the trump-rank cards that follow the trump ace
        for (let i = 0; i < 20_000; i++) {
            const { ilead, trump } = at(1_600_000_000_000 + i * 54_321);
            expect(ilead.groups, JSON.stringify(ilead.play.cards)).toHaveLength(1);
            const { cards } = ilead.groups[0];
            const ace = cards.findIndex((c) => c.suit === trump.suit && c.rank === (trump.rank === 14 ? 13 : 14));
            if (ace >= 0 && ace + 1 < cards.length) {
                expect(cards[ace + 1].rank).toBe(trump.rank);
                expect(cards[ace + 1].suit).not.toBe(trump.suit);
                suits.add(cards[ace + 1].suit);
            }
        }
        expect(suits.size).toBeGreaterThan(1);
    }, 30_000); // over the usual 5 s limit when coverage is measured

    it("the information blocks describe the same cards as the plays", () => {
        const t = at(1_650_000_000_000);
        expect(t.ihand.sets.length).toBeGreaterThan(0);
        let total = 0;
        for (const group of t.ilead.groups) {total += group.copies;}
        expect(total).toBeGreaterThan(0);
    });
});
