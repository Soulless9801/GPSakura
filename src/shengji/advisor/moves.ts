/**
 * Legal-move generation for the advisor.
 *
 * `core/comparison.ts` is a *validator* — it answers "is this play legal?" but never
 * enumerates the plays. This file does the enumeration and then hands every candidate
 * back to `isPlayValid`, so legality is still decided by the engine and nothing here
 * can invent a move the real game would reject.
 *
 * Ported from `Learner_V1/ai_bot/engine.py` (`_generate_leads`, `_generate_follows`)
 * so the browser advisor and the offline bot consider the same move set.
 */

import * as SJComp from "/src/shengji/core/comparison";

import { handToCards } from "/src/shengji/core/convert";
import { ALL_CARDS, Hand, cardKey, pointValue } from "/src/shengji/core/entities";
import { everyGroup, findGroups, groupCards, shapesOf } from "/src/shengji/core/groups";
import { positionOf } from "/src/shengji/core/lines";

import type { Card, Move, Suit, Trump } from "./types";

/** Order-independent identity for a play, so two orderings of the same cards dedupe. */
export function moveKey(move: Move): string {
    return move.map(cardKey).sort().join("|");
}

/** [card, copies held] per distinct card, ordered by (suit, rank) as the Python port is. */
export function distinctCounts(cards: Card[]): Array<[Card, number]> {
    const counts: Map<string, [Card, number]> = new Map<string, [Card, number]>();
    for (const card of cards) {
        const entry = counts.get(cardKey(card));
        if (entry) {entry[1] += 1;}
        else {counts.set(cardKey(card), [{ suit: card.suit, rank: card.rank }, 1]);}
    }
    return [...counts.values()].sort((a, b) => {
        if (a[0].suit !== b[0].suit) {return a[0].suit < b[0].suit ? -1 : 1;}
        return a[0].rank - b[0].rank;
    });
}

/** `playToInfo` sorts the array it is given, so always hand it a copy. */
export function playInfo(cards: Card[], trump: Trump): SJComp.IPlay {
    return SJComp.playToInfo({ cards: [...cards], suit: null }, trump);
}

/**
 * Rank every distinct card by real strength under this trump, weakest = 0.
 *
 * `sortCards` is trump-aware; a raw `.rank` comparison is not, and would call the big
 * joker (rank 2) the second-weakest card in the deck.
 *
 * The order of `ALL_CARDS` is not cosmetic here. It matches `CARD_IDS` in
 * `Learner_V1/ai_bot/cards.py`, and cards of *equal* strength, such as the three off-suit
 * trump-rank cards, keep it: another order would move every `move_cost` score.
 */
export function strengthOrder(trump: Trump): Map<string, number> {
    return new Map(SJComp.sortCards([...ALL_CARDS], trump).map((card, index) => [cardKey(card), index]));
}

/** Every single group in the hand. */
function generateLeads(hand: Card[], trump: Trump): Move[] {
    return everyGroup(SJComp.handToInfo(new Hand(hand), trump).sets).map(groupCards);
}

/** How much it costs to play a card: the cheapest are tried first. */
type Cost = (card: Card) => number;

/** Cheap cards first, so a trimmed follow list still holds the ordinary "follow small" plays. */
function followCost(trump: Trump): Cost {
    return (card) => pointValue(card) * 2.0 + positionOf(card, trump) * 0.1;
}

/** Lower is a more natural discard: cheap, off-trump, from a short suit. */
function discardCost(off: Card[], trump: Trump): Cost {
    const suitLength: Map<Suit, number> = new Map<Suit, number>();
    for (const { suit } of off) {suitLength.set(suit, (suitLength.get(suit) || 0) + 1);}

    return (card) =>
        (SJComp.isTrump(card, trump) ? 100.0 : 0.0) +
        pointValue(card) * 3.0 +
        (suitLength.get(card.suit) || 0) * 0.5 +
        positionOf(card, trump) * 0.1;
}

/**
 * Every size-`size` multiset drawn from (card, copies available) pairs.
 *
 * The search runs cheapest-first and stops once `budget` is full, so the kept moves are the
 * sensible ones rather than an arbitrary prefix.
 */
function multisetCombinations(
    items: Array<[Card, number]>,
    size: number,
    budget: number,
    cost: Cost,
): Move[] {
    if (size <= 0) {return [[]];}
    if (items.length === 0) {return [];}

    const ordered: Array<[Card, number]> = [...items].sort((a, b) => cost(a[0]) - cost(b[0]));

    // how many cards are left from index i onwards, to prune hopeless branches
    const suffix: number[] = new Array<number>(ordered.length + 1).fill(0);
    for (let i = ordered.length - 1; i >= 0; i--) {suffix[i] = suffix[i + 1] + ordered[i][1];}

    const out: Move[] = [];
    const acc: Card[] = [];

    const rec = (idx: number, left: number): void => {
        if (out.length >= budget) {return;}
        if (left === 0) {
            out.push([...acc]);
            return;
        }
        if (idx >= ordered.length) {return;}
        if (suffix[idx] < left) {return;}

        const [card, avail] = ordered[idx];
        for (let take = Math.min(avail, left); take >= 0; take--) {
            for (let i = 0; i < take; i++) {acc.push(card);}
            rec(idx + 1, left - take);
            for (let i = 0; i < take; i++) {acc.pop();}
            if (out.length >= budget) {return;}
        }
    };

    rec(0, size);
    return out;
}

/** Legal answers to `lead`, the cheapest ones first and then the strongest, each validated by the engine's own `isPlayValid`. */
function generateFollows(hand: Card[], lead: Move, trump: Trump, maxCandidates: number): Move[] {
    const ihand: SJComp.IHand = SJComp.handToInfo(new Hand(hand), trump);
    const ilead: SJComp.IPlay = playInfo(lead, trump);
    const owed = SJComp.getOwed(ihand, ilead, trump);

    const line: Card[] = hand.filter((card) => SJComp.isSameLine(card, lead[0], trump));
    const off: Card[] = hand.filter((card) => !SJComp.isSameLine(card, lead[0], trump));

    // `start`, completed to the size of the lead with cards from `from`
    const complete = (start: Card[], from: Card[], cost: Cost, budget: number): Move[] => {
        const fills = multisetCombinations(distinctCounts(from), lead.length - start.length, budget, cost);
        return fills.map((fill) => SJComp.sortCards([...start, ...fill], trump));
    };

    const budget: number = Math.max(1, maxCandidates);
    const candidates: Move[] = line.length >= lead.length
        ? complete([], line, followCost(trump), budget)
        : complete(line, off, discardCost(off, trump), budget);
    const isLegal = (move: Move): boolean => SJComp.isPlayValid(playInfo(move, trump), ilead, ihand, trump, owed);
    let replies = candidates.filter(isLegal);

    // none of the cheapest plays gives what is owed: give that, and fill up with the cheapest cards left
    if (replies.length === 0) {
        replies = SJComp.giveOwed(ihand, ilead, trump, owed).flatMap((given) => {
            const rest = new Hand(line);
            for (const card of given) {rest.removeCard(card);}
            return complete(given, handToCards(rest, trump), followCost(trump), 1);
        });
    }

    // the cheapest plays may all lose: add the strongest play that could win, in the led line or as a ruff
    const strongest = [line, hand.filter((card) => SJComp.isTrump(card, trump))].flatMap((from) => {
        const groups = findGroups(SJComp.handToInfo(new Hand(from), trump).sets.reverse(), shapesOf(ilead.groups), false);
        return groups ? [SJComp.sortCards(groups.flatMap(groupCards), trump)] : [];
    });

    return [...new Map([...replies, ...strongest.filter(isLegal)].map((move) => [moveKey(move), move])).values()];
}

/** All legal plays from `hand`, either leading (`trick` empty) or answering `trick[0]`. */
export function legalMoves(
    hand: Card[],
    lead: Move | null,
    trump: Trump,
    maxCandidates: number = 512,
): Move[] {
    if (hand.length === 0) {return [];}
    if (!lead || lead.length === 0) {return generateLeads(hand, trump);}
    return generateFollows(hand, lead, trump, maxCandidates);
}
