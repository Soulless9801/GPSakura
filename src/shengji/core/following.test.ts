import { describe, expect, it } from "vitest";

import RNG from "/src/entities/rng";

import * as SJComp from "./comparison";
import { C, H, S, card, subsets, tally } from "/src/test/shengji";
import { legalMoves, moveKey, playInfo } from "/src/shengji/advisor/moves";
import { Hand, cardKey } from "./entities";
import type { Card, Rank, Trump } from "./entities";

const TRUMP: Trump = { suit: "spades", rank: 2 };

function legal(hand: Card[], lead: Card[], play: Card[], trump: Trump = TRUMP): boolean {
    return SJComp.isPlayValid(playInfo(play, trump), playInfo(lead, trump), SJComp.handToInfo(new Hand(hand), trump), trump);
}

/**
 * An independent statement of the rules for answering a single or a pair, written from the
 * rulebook rather than from the engine's algorithm:
 *
 *  1. play exactly as many cards as were led, all from the hand;
 *  2. follow the line: if you hold at least that many cards in the led line, play only those;
 *     if you hold fewer, play all of them and fill with anything;
 *  3. (pair lead) if you hold a true pair in the line, play a pair. House rule: a larger set is
 *     not a true pair, so you are never forced to break one up.
 */
function oracle(hand: Card[], lead: Card[], play: Card[], trump: Trump): boolean {
    if (play.length !== lead.length) {return false;}

    const held = tally(hand);
    for (const [k, n] of tally(play)) {
        if ((held.get(k) ?? 0) < n) {return false;}
    }

    const inLine = (c: Card): boolean => SJComp.isSameLine(c, lead[0], trump);
    const suitCards = hand.filter(inLine);
    const playedSuit = play.filter(inLine);

    if (suitCards.length >= lead.length) {
        if (playedSuit.length !== play.length) {return false;}
    } else {
        // all of the short suit must be played
        const playedCounts = tally(play);
        for (const [k, n] of tally(suitCards)) {
            if ((playedCounts.get(k) ?? 0) < n) {return false;}
        }
    }

    if (lead.length === 2 && suitCards.length >= 2) {
        const hasTruePair = [...tally(suitCards).values()].some((n) => n === 2);
        if (hasTruePair && !(play[0].suit === play[1].suit && play[0].rank === play[1].rank)) {return false;}
    }

    return true;
}

function randomTrump(rng: RNG): Trump {
    return { suit: rng.pick(["spades", "hearts", "clubs", "diamonds", null] as const), rank: rng.int(2, 14) as Rank };
}

/** a small pool so that pairs, triples and quads actually occur */
function randomHand(rng: RNG, size: number, maxCopies: number): Card[] {
    const pool: Card[] = [H(3), H(4), H(5), H(9), H(10), C(3), C(7), S(3), S(9), S(2), H(2), card("jokers", 1)];
    const hand: Card[] = [];
    const used = new Map<string, number>();
    while (hand.length < size) {
        const c = rng.pick(pool);
        if ((used.get(cardKey(c)) ?? 0) >= maxCopies) {continue;}
        used.set(cardKey(c), (used.get(cardKey(c)) ?? 0) + 1);
        hand.push(c);
    }
    return hand;
}

describe("following a single or a pair (compared with an independent oracle)", () => {
    it("agrees with the written rules for every possible play", () => {
        const rng = new RNG(424242);
        let pairs = 0;
        let triples = 0;
        let checked = 0;

        for (let i = 0; i < 600; i++) {
            const trump = randomTrump(rng);
            const hand = randomHand(rng, rng.int(3, 8), 4);
            const leadSuitCard = rng.pick([H(12), H(14), C(12), S(14), card("jokers", 2)]);
            const leadPair = rng.chance(0.6);
            const lead = leadPair ? [leadSuitCard, leadSuitCard] : [leadSuitCard];
            if (lead.length > hand.length) {continue;}

            const handCounts = [...tally(hand.filter((c) => SJComp.isSameLine(c, lead[0], trump))).values()];
            if (leadPair && handCounts.some((n) => n === 2)) {pairs++;}
            if (leadPair && handCounts.some((n) => n > 2)) {triples++;}

            for (const play of subsets(hand, lead.length)) {
                checked++;
                expect(legal(hand, lead, play, trump), `trump ${JSON.stringify(trump)} hand ${moveKey(hand)} lead ${moveKey(lead)} play ${moveKey(play)}`).toBe(
                    oracle(hand, lead, play, trump),
                );
            }
        }

        // make sure the interesting situations were actually generated
        expect(checked).toBeGreaterThan(2000);
        expect(pairs).toBeGreaterThan(20);
        expect(triples).toBeGreaterThan(10);
    });
});

describe("pair following rules, case by case", () => {
    const lead = [H(12), H(12)];

    it("a held pair must be played", () => {
        const hand = [H(3), H(3), H(9), H(10)];
        expect(legal(hand, lead, [H(3), H(3)])).toBe(true);
        expect(legal(hand, lead, [H(9), H(10)])).toBe(false);
        expect(legal(hand, lead, [H(3), H(9)])).toBe(false);
    });

    it("a quad may give a pair, but like a triple it need not be split", () => {
        const hand = [H(5), H(5), H(5), H(5), H(9)];
        expect(legal(hand, lead, [H(5), H(5)])).toBe(true);
        expect(legal(hand, lead, [H(5), H(9)])).toBe(true);
    });

    // House rule (decided by the repository owner): a triple is never forced to be broken up
    // to answer a pair.
    it("a triple need not be split: the player may play two other cards of the suit", () => {
        const hand = [H(6), H(6), H(6), H(7), H(8)];
        expect(legal(hand, lead, [H(7), H(8)])).toBe(true);
    });

    it("...but may still take a pair out of the triple if they want to", () => {
        const hand = [H(6), H(6), H(6), H(7), H(8)];
        expect(legal(hand, lead, [H(6), H(6)])).toBe(true);
        expect(legal(hand, lead, [H(6), H(7)])).toBe(true);
    });

    it("...but a true pair elsewhere in the suit is still obligatory", () => {
        const hand = [H(6), H(6), H(6), H(7), H(7), H(8)];
        expect(legal(hand, lead, [H(7), H(7)])).toBe(true);
        expect(legal(hand, lead, [H(6), H(6)])).toBe(true); // a pair out of the triple is a pair
        expect(legal(hand, lead, [H(7), H(8)])).toBe(false);
        expect(legal(hand, lead, [H(6), H(8)])).toBe(false);
    });

    it("with no pair at all, any two cards of the suit will do", () => {
        const hand = [H(3), H(9), H(10), C(14)];
        expect(legal(hand, lead, [H(3), H(10)])).toBe(true);
        expect(legal(hand, lead, [H(3), C(14)])).toBe(false);
    });

    it("trumps: a held trump pair must answer a trump pair lead", () => {
        const trumpLead = [S(8), S(8)];
        const hand = [S(3), S(3), S(4), S(5), H(14)];
        expect(legal(hand, trumpLead, [S(3), S(3)])).toBe(true);
        expect(legal(hand, trumpLead, [S(4), S(5)])).toBe(false);
    });

    it("a void player may discard anything, including a split pair", () => {
        const hand = [C(3), C(3), S(4), S(4)];
        expect(legal(hand, lead, [C(3), S(4)])).toBe(true);
    });
});

describe("no hand is ever left without a legal reply", () => {
    // A hand with no legal reply would deadlock the game: nobody can act and the trick never
    // ends. Generate a random leader, take one of their legal leads, and ask a random
    // follower for their legal moves, across 2, 3 and 4 decks.
    it("for any lead structure (single, pair, triple, tractors) and any follower hand", () => {
        const rng = new RNG(99);
        const structures = new Set<string>();

        for (let i = 0; i < 400; i++) {
            const trump = randomTrump(rng);
            const copies = rng.int(2, 4);
            const leaderHand = randomHand(rng, rng.int(4, 12), copies);
            const leads = legalMoves(leaderHand, null, trump);
            if (leads.length === 0) {continue;}
            const lead = rng.pick(leads);

            const followerHand = randomHand(rng, rng.int(lead.length, 12), copies);
            const replies = legalMoves(followerHand, lead, trump);
            const [group] = playInfo(lead, trump).groups;
            structures.add(`${String(group.cards.length)}x${String(group.copies)}`);

            expect(
                replies.length,
                `trump ${JSON.stringify(trump)}\nlead ${moveKey(lead)}\nfollower ${moveKey(followerHand)}`,
            ).toBeGreaterThan(0);
        }

        // singles, pairs, triples and at least one tractor shape were exercised
        expect(structures.size).toBeGreaterThanOrEqual(4);
    });
});
