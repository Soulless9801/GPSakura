import { describe, expect, it } from "vitest";

import {
    cardToString,
    handToCards,
    handToString,
    playToString,
    trumpToCard,
    trumpToString,
} from "./convert";
import { BJ, S, card } from "/src/test/shengji";
import { Hand } from "./entities";
import type { Trump } from "./entities";

describe("cardToString", () => {
    it("uses suit glyphs and face letters", () => {
        expect(cardToString(card("spades", 14))).toBe("A♠");
        expect(cardToString(card("hearts", 13))).toBe("K♥");
        expect(cardToString(card("diamonds", 12))).toBe("Q♦");
        expect(cardToString(card("clubs", 11))).toBe("J♣");
        expect(cardToString(card("clubs", 10))).toBe("10♣");
        expect(cardToString(card("hearts", 2))).toBe("2♥");
    });

    it("names the jokers", () => {
        expect(cardToString(card("jokers", 1))).toBe("SJ");
        expect(cardToString(card("jokers", 2))).toBe("BJ");
    });
});

describe("playToString", () => {
    it("formats a bracketed, comma-separated list", () => {
        expect(playToString({ cards: [S(14), BJ], suit: null })).toBe("[A♠, BJ]");
    });

    it("formats an empty list", () => {
        expect(playToString({ cards: [], suit: null })).toBe("[]");
    });
});

describe("trumpToString / trumpToCard", () => {
    it("shows the trump card when there is a suit", () => {
        expect(trumpToString({ suit: "hearts", rank: 7 })).toBe("7♥");
    });

    it("shows No Trump with the rank when there is no suit", () => {
        expect(trumpToString({ suit: null, rank: 9 })).toBe("No Trump (9)");
    });

    it("trumpToCard has no card without a suit, and keeps a joker declaration", () => {
        expect(trumpToCard({ suit: null, rank: 5 })).toBeNull();
        expect(trumpToCard({ suit: "jokers", rank: 5 })).toEqual({ suit: "jokers", rank: 5 });
        expect(trumpToCard({ suit: "clubs", rank: 5 })).toEqual({ suit: "clubs", rank: 5 });
    });
});

describe("handToCards / handToString", () => {
    it("expands counts into repeated cards", () => {
        const hand = new Hand([card("hearts", 5), card("hearts", 5), card("clubs", 3)]);
        expect(handToCards(hand, null)).toHaveLength(3);
    });

    it("returns cards weakest-first (ascending), grouped by suit when there is no trump", () => {
        const hand = new Hand([card("spades", 9), card("hearts", 9), card("diamonds", 9), card("clubs", 9)]);
        expect(handToCards(hand, null).map((c) => c.suit)).toEqual(["diamonds", "clubs", "hearts", "spades"]);
    });

    it("orders by trump when a trump is given", () => {
        const trump: Trump = { suit: "spades", rank: 2 };
        const hand = new Hand([card("spades", 14), card("jokers", 2), card("hearts", 2), card("hearts", 14)]);
        expect(handToCards(hand, trump)).toEqual([
            card("hearts", 14),
            card("spades", 14),
            card("hearts", 2),
            card("jokers", 2),
        ]);
    });

    it("renders as a string in the same order", () => {
        const hand = new Hand([card("hearts", 14), card("hearts", 3)]);
        expect(handToString(hand, null)).toBe("[3♥, A♥]");
    });

    it("is empty for an empty hand", () => {
        expect(handToCards(new Hand(), null)).toEqual([]);
        expect(handToString(new Hand(), null)).toBe("[]");
    });
});
