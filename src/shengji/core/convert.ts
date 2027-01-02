import { SUIT_GLYPH, rankLabel } from "/src/entities/card";
import { sortCards } from "/src/shengji/core/lines";
import { ALL_CARDS } from "/src/shengji/core/entities";
import type { Card, Hand, Play, Trump } from "/src/shengji/core/entities";

export function trumpToCard(trump: Trump): Card | null {
    return trump.suit ? { suit: trump.suit, rank: trump.rank } : null;
}

export function trumpToString(trump: Trump): string {
    const card = trumpToCard(trump);
    return card ? cardToString(card) : `No Trump (${String(trump.rank)})`;
}

export function cardToString(card: Card): string {
    if (card.suit === "jokers") {return card.rank === 1 ? "SJ" : "BJ";}
    return `${rankLabel(card)}${SUIT_GLYPH[card.suit]}`;
}

export function playToString(play: Play): string {
    return `[${play.cards.map(cardToString).join(", ")}]`;
}

export function handToCards(hand: Hand, trump: Trump | null): Card[] {
    return sortCards(ALL_CARDS.flatMap((card) => Array<Card>(hand.countCard(card)).fill(card)), trump);
}

export function handToString(hand: Hand, trump: Trump | null): string {
    return playToString({ cards: handToCards(hand, trump), suit: null });
}
