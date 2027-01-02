import { SUITS } from '/src/entities/card';
import type { Card, Rank, Suit } from '/src/entities/card';

export { ALL_CARDS, Deck, SUITS, validateCard } from '/src/entities/card';
export type { Card, DeckData, Rank, Suit } from '/src/entities/card';

export interface Trump {
    suit: Suit | null;
    rank: Rank;
}

/** Identifies a card: two cards with the same key are copies of each other. */
export function cardKey(card: Card): string {
    return `${card.suit}:${String(card.rank)}`;
}

export function pointValue(card: Card): number {
    if (card.rank === 5) {return 5;}
    if (card.rank === 10 || card.rank === 13) {return 10;}
    return 0;
}

export function totalPoints(cards: readonly Card[]): number {
    return cards.reduce((sum, card) => sum + pointValue(card), 0);
}

export interface Play {
    cards: Card[];
    suit: Suit | null; // optional suit for non-single, non-lead plays
}

export interface HandData {
    cards: Map<Suit, Map<Rank, number>>;
}

export class Hand {
    
    private cards = new Map(SUITS.map((suit) => [suit, new Map<Rank, number>()]));

    constructor(cards: readonly Card[] = []) {
        for (const card of cards) {this.addCard(card);}
    }

    countCard(card: Card): number {
        return this.cards.get(card.suit)?.get(card.rank) || 0;
    }

    addCard(card: Card): void {
        const suitMap = this.cards.get(card.suit);
        if (!suitMap) {return;} // should never happen
        const prev = suitMap.get(card.rank) || 0;
        suitMap.set(card.rank, prev + 1);
    }

    removeCard(card: Card): void {
        const suitMap = this.cards.get(card.suit);
        if (!suitMap) {return;} // should never happen
        const prev = suitMap.get(card.rank) || 0;
        suitMap.set(card.rank, Math.max(0, prev - 1));
    }

    static deserialize(data: HandData): Hand {
        const hand = new Hand();
        // copy each suit's map too: sharing them would make edits to this hand show up in the
        // object it was restored from. Suits missing from `data` keep their empty map.
        for (const [suit, ranks] of data.cards) {hand.cards.set(suit, new Map(ranks));}
        return hand;
    }
}
