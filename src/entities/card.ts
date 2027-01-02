import RNG from "./rng";

export type Suit = "spades" | "hearts" | "diamonds" | "clubs" | "jokers";
export type Rank = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14;

export interface Card {
    suit: Suit;
    rank: Rank;
};

// check if card is valid
export function validateCard(card: Card): boolean {
    if (card.suit !== "jokers") {return card.rank >= 2 && card.rank <= 14;}
    return card.rank >= 1 && card.rank <= 2; // 1 = small joker, 2 = big joker
}

export const SUIT_GLYPH: Record<string, string> = {
    spades: "\u2660",
    hearts: "\u2665",
    diamonds: "\u2666",
    clubs: "\u2663",
    jokers: "王",
};

export const RANK_LABEL: Record<number, string> = { 11: "J", 12: "Q", 13: "K", 14: "A" };

export const PLAY_SUITS: Suit[] = ["spades", "hearts", "diamonds", "clubs"];
export const SUITS: Suit[] = [...PLAY_SUITS, "jokers"];
export const RANKS: Rank[] = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];

/** The 54 different cards, in the order that decks are built and equally strong cards are listed. */
export const ALL_CARDS: readonly Card[] = [
    ...PLAY_SUITS.flatMap((suit) => RANKS.map((rank) => ({ suit, rank }))),
    { suit: "jokers", rank: 1 },
    { suit: "jokers", rank: 2 },
];

export function isRed(card: Card): boolean {
    if (card.suit === "jokers") {return card.rank === 2;}
    return card.suit === "hearts" || card.suit === "diamonds";
}

export function rankLabel(card: Card): string {
    if (card.suit === "jokers") {return card.rank === 2 ? "大" : "小";}
    return RANK_LABEL[card.rank] || String(card.rank);
}

export function cardName(card: Card): string {
    if (card.suit === "jokers") {return card.rank === 2 ? "big joker" : "small joker";}
    return `${rankLabel(card)} of ${card.suit}`;
}

export interface DeckData {
    cards: Card[];
}

export class Deck {

    private cards: Card[];

    constructor(decks: number, seed?: number) {
        this.cards = ALL_CARDS.flatMap((card) => Array<Card>(decks).fill(card));
        if (seed !== undefined) {
            this.cards = new RNG(seed).shuffle(this.cards);
        } else {
            this.shuffle();
        }
    }

    shuffle(): void {
        for (let i = this.cards.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [this.cards[i], this.cards[j]] = [this.cards[j], this.cards[i]];
        }
    }

    draw(): Card | null {
        return this.cards.pop() ?? null;
    }

    // `this.prototype` (not `Deck.prototype`) so a subclass calling super.deserialize gets
    // an instance of the subclass back
    static deserialize(this: typeof Deck, data: DeckData): Deck {
        const deck = Object.create(this.prototype) as Deck;
        deck.cards = [...data.cards];
        return deck;
    }

    unload(): Card[] {
        const cards = this.cards;
        this.cards = [];
        return cards;
    }
}
