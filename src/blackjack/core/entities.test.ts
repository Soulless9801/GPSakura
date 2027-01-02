import { describe, expect, it } from "vitest";

import { Hand } from "./entities";
import type { Card, Rank, Suit } from "./entities";

const card = (suit: Suit, rank: number): Card => ({ suit, rank: rank as Rank });

function handOf(...ranks: number[]): Hand {
    return new Hand(ranks.map((rank) => card("spades", rank)));
}

describe("Hand", () => {
    it("starts empty", () => {
        const hand = new Hand();
        expect(hand.getCards()).toEqual([]);
        expect(hand.getCardCount()).toBe(0);
        expect(hand.getHandValue()).toBe(0);
    });

    it("counts number cards at face value", () => {
        expect(handOf(2, 9).getHandValue()).toBe(11);
        expect(handOf(10, 7).getHandValue()).toBe(17);
    });

    it("counts J, Q and K as ten", () => {
        expect(handOf(11).getHandValue()).toBe(10);
        expect(handOf(12).getHandValue()).toBe(10);
        expect(handOf(13).getHandValue()).toBe(10);
        expect(handOf(11, 12, 13).getHandValue()).toBe(30);
    });

    it("counts a lone ace as 11", () => {
        expect(handOf(14).getHandValue()).toBe(11);
    });

    it("demotes an ace to 1 only when it would bust", () => {
        expect(handOf(14, 10).getHandValue()).toBe(21);
        expect(handOf(14, 5, 10).getHandValue()).toBe(16);
        expect(handOf(14, 14).getHandValue()).toBe(12);
        expect(handOf(14, 14, 9).getHandValue()).toBe(21);
    });

    it("keeps an ace soft as long as it can", () => {
        expect(handOf(14, 6).getHandValue()).toBe(17);
        expect(handOf(14, 6, 5).getHandValue()).toBe(12);
    });

    it("demotes as many aces as needed", () => {
        expect(handOf(14, 14, 14, 14).getHandValue()).toBe(14);
        expect(handOf(14, 14, 14, 14, 10, 10).getHandValue()).toBe(24);
    });

    it("does not mutate the stored total when reading the value", () => {
        const hand = handOf(14, 5, 10);
        expect(hand.getHandValue()).toBe(16);
        expect(hand.getHandValue()).toBe(16);
        hand.addCard(card("hearts", 5));
        expect(hand.getHandValue()).toBe(21);
    });

    it("tracks the cards and the count", () => {
        const hand = handOf(3, 4);
        expect(hand.getCardCount()).toBe(2);
        expect(hand.getCards().map((c) => c.rank)).toEqual([3, 4]);
    });

    it("scores a stray joker rank as zero rather than throwing", () => {
        const hand = new Hand();
        hand.addCard(card("jokers", 1));
        expect(hand.getHandValue()).toBe(0);
        expect(hand.getCardCount()).toBe(1);
    });

    it("scores a big joker (rank 2) as zero", () => {
        const hand = new Hand();
        hand.addCard(card("jokers", 2));
        expect(hand.getHandValue()).toBe(0);
        expect(hand.getCardCount()).toBe(1);
    });

    it("can be rebuilt from its JSON", () => {
        const { cards } = JSON.parse(JSON.stringify(handOf(14, 5, 10))) as { cards: Card[] };
        const copy = new Hand(cards);

        expect(copy.getHandValue()).toBe(16);
        copy.addCard(card("clubs", 5));
        expect(copy.getHandValue()).toBe(21);
        expect(cards).toHaveLength(3);
    });
});
