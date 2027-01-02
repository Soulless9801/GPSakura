import type { Card } from '/src/entities/card';

export type { Card, Rank, Suit } from '/src/entities/card';

function pointValue(card: Card): number {
    if (card.suit === "jokers") {return 0;}
    if (card.rank === 14) {return 11;}
    return Math.min(card.rank, 10);
}

export class Hand {

    private cards: Card[];

    constructor(cards: Card[] = []) {
        this.cards = [...cards];
    }

    addCard(card: Card): void {
        this.cards.push(card);
    }

    getCards(): Card[] {
        return this.cards;
    }

    getCardCount(): number {
        return this.cards.length;
    }

    /** An ace counts as 11, or as 1 where 11 would bust. */
    getHandValue(): number {
        let value = this.cards.reduce((sum, card) => sum + pointValue(card), 0);
        let aces = this.cards.filter((card) => card.rank === 14).length;
        while (value > 21 && aces > 0) {
            value -= 10;
            aces--;
        }
        return value;
    }
}
