/**
 * Where a card stands: its line (a plain suit, or all the trumps) and its position in that line.
 * Everything else about strength, neighbours and tractors follows from these two.
 */
import { validateCard } from "/src/shengji/core/entities";
import type { Card, Suit, Trump } from "/src/shengji/core/entities";

export type Line = Suit | "trump";

/** Order of the suits in a sorted hand. */
const SUIT_ORDER: Record<Suit, number> = { diamonds: 0, clubs: 1, hearts: 2, spades: 3, jokers: 4 };

export function isTrump(card: Card, trump: Trump): boolean {
    return card.suit === "jokers" || card.suit === trump.suit || card.rank === trump.rank;
}

export function lineOf(card: Card, trump: Trump): Line {
    return isTrump(card, trump) ? "trump" : card.suit;
}

/**
 * Position in the line, counting up from 0 with no gaps:
 *
 *     0-11  the ranks of a suit, skipping the trump rank
 *       12  off-suit trump-rank cards, which all share this position
 *       13  the trump-suit trump-rank card (when there is a trump suit)
 *     then  small joker, big joker
 */
export function positionOf(card: Card, trump: Trump): number {
    if (card.suit === "jokers") {
        const hasTrumpSuit = trump.suit !== null && trump.suit !== "jokers";
        return (hasTrumpSuit ? 13 : 12) + card.rank;
    }
    if (card.rank === trump.rank) {return card.suit === trump.suit ? 13 : 12;}
    return card.rank - (card.rank > trump.rank ? 3 : 2);
}

export function isCardEqual(cardA: Card, cardB: Card): boolean {
    return cardA.suit === cardB.suit && cardA.rank === cardB.rank;
}

export function isSameLine(card: Card, lead: Card, trump: Trump): boolean {
    return validateCard(card) && lineOf(card, trump) === lineOf(lead, trump);
}

/** Is cardA exactly one position above cardB? */
export function isCardNext(cardA: Card, cardB: Card, trump: Trump): boolean {
    return isSameLine(cardA, cardB, trump) && positionOf(cardA, trump) === positionOf(cardB, trump) + 1;
}

/** Does cardA beat cardB, when cardB was played first? */
export function isCardBigger(cardA: Card, cardB: Card, trump: Trump): boolean {
    if (!isSameLine(cardA, cardB, trump)) {return isTrump(cardA, trump);}
    return positionOf(cardA, trump) > positionOf(cardB, trump);
}

/** Sort in place, weakest first: the plain suits one after another, then the trumps. */
export function sortCards(cards: Card[], trump: Trump | null): Card[] {
    const order = (card: Card): number =>
        trump && isTrump(card, trump)
            ? 100 + positionOf(card, trump)
            : SUIT_ORDER[card.suit] * 20 + card.rank;
    return cards.sort((a, b) => order(a) - order(b));
}
