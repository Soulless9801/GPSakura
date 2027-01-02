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

import * as SJCore from "/src/shengji/core/entities";
import * as SJComp from "/src/shengji/core/comparison";

import { handToCards } from "/src/shengji/core/convert";
import { Hand, cardKey } from "/src/shengji/core/entities";
import { everyGroup, findGroups, groupCards, shapesOf } from "/src/shengji/core/groups";
import { positionOf } from "/src/shengji/core/lines";

import type { Card, Move, Rank, Suit, Trump } from "./types";

/**
 * Enumeration order, matching `CARD_IDS` in `Learner_V1/ai_bot/cards.py`.
 *
 * This is not cosmetic. Cards of *equal* strength — the three off-suit trump-rank cards,
 * say — compare as neither bigger nor smaller, so `sortCards` leaves them in the order it
 * received them. `strengthOrder` therefore inherits this order, and a different one shifts
 * those cards by an index and moves every `move_cost` score with it.
 */
export const SUITS: Suit[] = ["spades", "hearts", "diamonds", "clubs"];

export { cardKey };

/** Order-independent identity for a play, so two orderings of the same cards dedupe. */
export function moveKey(move: Move): string {
    return move.map(cardKey).sort().join("|");
}

/** The 54 distinct cards in a Shengji pack. */
export function allCards(): Card[] {
    const out: Card[] = [];
    for (const suit of SUITS) {
        for (let rank = 2; rank <= 14; rank++) {out.push({ suit, rank: rank as Rank });}
    }
    out.push({ suit: "jokers", rank: 1 });
    out.push({ suit: "jokers", rank: 2 });
    return out;
}

export function toHand(cards: Card[]): Hand {
    const hand: Hand = new Hand();
    for (const card of cards) {hand.addCard(card);}
    return hand;
}

export function pointValue(card: Card): number {
    return SJCore.pointValue(card);
}

export function totalPoints(cards: Card[]): number {
    return cards.reduce((sum, card) => sum + pointValue(card), 0);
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
 */
export function strengthOrder(trump: Trump): Map<string, number> {
    const cards: Card[] = allCards();
    SJComp.sortCards(cards, trump); // ascending
    const order: Map<string, number> = new Map<string, number>();
    cards.forEach((card, index) => order.set(cardKey(card), index));
    return order;
}

/** Every single group in the hand. */
function generateLeads(hand: Card[], trump: Trump): Move[] {
    return everyGroup(SJComp.handToInfo(toHand(hand), trump).sets).map(groupCards);
}

/** Cheap cards first, so a trimmed follow list still holds the ordinary "follow small" plays. */
function followPreference(line: Array<[Card, number]>, trump: Trump): Map<string, number> {
    const pref: Map<string, number> = new Map<string, number>();
    for (const [card] of line) {pref.set(cardKey(card), pointValue(card) * 2.0 + positionOf(card, trump) * 0.1);}
    return pref;
}

/** Lower is a more natural discard: cheap, off-trump, from a short suit. */
function discardPreference(off: Array<[Card, number]>, trump: Trump): Map<string, number> {
    const suitLength: Map<Suit, number> = new Map<Suit, number>();
    for (const [card, n] of off) {suitLength.set(card.suit, (suitLength.get(card.suit) || 0) + n);}

    const pref: Map<string, number> = new Map<string, number>();
    for (const [card] of off) {
        pref.set(
            cardKey(card),
            (SJComp.isTrump(card, trump) ? 100.0 : 0.0) +
                pointValue(card) * 3.0 +
                (suitLength.get(card.suit) || 0) * 0.5 +
                positionOf(card, trump) * 0.1,
        );
    }
    return pref;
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
    prefer: Map<string, number>,
): Move[] {
    if (size <= 0) {return [[]];}
    if (items.length === 0) {return [];}

    const ordered: Array<[Card, number]> = [...items].sort(
        (a, b) => (prefer.get(cardKey(a[0])) || 0) - (prefer.get(cardKey(b[0])) || 0),
    );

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
    const ihand: SJComp.IHand = SJComp.handToInfo(toHand(hand), trump);
    const ilead: SJComp.IPlay = playInfo(lead, trump);
    const owed = SJComp.getOwed(ihand, ilead, trump);

    const line: Card[] = hand.filter((card) => SJComp.isSameLine(card, lead[0], trump));
    const off: Card[] = hand.filter((card) => !SJComp.isSameLine(card, lead[0], trump));

    // `start`, completed to the size of the lead with cards from `from`
    const complete = (start: Card[], from: Card[], prefer: typeof followPreference, budget: number): Move[] => {
        const items = distinctCounts(from);
        const fills = multisetCombinations(items, lead.length - start.length, budget, prefer(items, trump));
        return fills.map((fill) => playInfo([...start, ...fill], trump).play.cards);
    };

    const budget: number = Math.max(1, maxCandidates);
    const candidates: Move[] = line.length >= lead.length
        ? complete([], line, followPreference, budget)
        : complete(line, off, discardPreference, budget);
    const isLegal = (move: Move): boolean => SJComp.isPlayValid(playInfo(move, trump), ilead, ihand, trump, owed);
    let replies = candidates.filter(isLegal);

    // none of the cheapest plays gives what is owed: give that, and fill up with the cheapest cards left
    if (replies.length === 0) {
        replies = SJComp.giveOwed(ihand, ilead, trump, owed).flatMap((given) => {
            const rest = toHand(line);
            for (const card of given) {rest.removeCard(card);}
            return complete(given, handToCards(rest, trump), followPreference, 1);
        });
    }

    // the cheapest plays may all lose: add the strongest play that could win, in the led line or as a ruff
    const strongest = [line, hand.filter((card) => SJComp.isTrump(card, trump))].flatMap((from) => {
        const groups = findGroups(SJComp.handToInfo(toHand(from), trump).sets.reverse(), shapesOf(ilead.groups), false);
        return groups ? [playInfo(groups.flatMap(groupCards), trump).play.cards] : [];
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
