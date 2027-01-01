import * as SJComp from "/src/shengji/core/comparison"

import { Deck, Hand, validateCard } from "/src/shengji/core/entities";

import RNG from '/src/entities/rng';

import type { Card, Play, Rank, Suit, Trump } from "/src/shengji/core/entities";

// OBJECT
export interface TestCase {
    ihand: SJComp.IHand;
    ilead: SJComp.IPlay;
    iplay: SJComp.IPlay;
    trump: Trump;
}

const PLAIN_SUITS: Suit[] = ["spades", "hearts", "diamonds", "clubs"];
const RANKS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14] as Rank[];

const CARDS: Card[] = [...PLAIN_SUITS, "jokers" as Suit]
    .flatMap((suit) => RANKS.map((rank) => ({ suit, rank })))
    .filter(validateCard);

// GENERATION

/** A plain suit and a real rank (2 to 14, never a joker's rank). */
function randomTrump(rng: RNG): Trump {
    return { suit: rng.pick(PLAIN_SUITS), rank: rng.int(2, 14) as Rank };
}

/** One to three copies of a card, from the given suit if there is one. */
function randomSet(rng: RNG, suit: Suit | null): Card[] {
    const roll = rng.next();
    const copies = roll > 0.5 ? 3 : roll > 0.2 ? 2 : 1;
    const card = rng.pick(CARDS.filter((c) => suit === null || c.suit === suit));
    return Array<Card>(copies).fill(card);
}

/** A card one position higher, or null at the top of the line. Off-suit trump-rank cards share a position, so there can be a choice. */
function nextCard(rng: RNG, card: Card, trump: Trump): Card | null {
    const next = CARDS.filter((c) => SJComp.isCardNext(c, card, trump));
    return next.length > 0 ? rng.pick(next) : null;
}

/** A single group: a set, or a tractor of up to three sets. */
function randomLeadPlay(rng: RNG, trump: Trump): Play {

    const set = randomSet(rng, null);
    const roll = rng.next();
    const length = set.length === 1 ? 1 : roll > 0.5 ? 3 : roll > 0.2 ? 2 : 1;

    const run: Card[] = [set[0]];
    while (run.length < length) {
        const next = nextCard(rng, run[run.length - 1], trump);
        if (!next) {break;} // the top of the line: a shorter tractor
        run.push(next);
    }

    return { cards: run.flatMap((card) => Array<Card>(set.length).fill(card)), suit: set[0].suit };
}

/** A random answer to a lead, legal or not, and a hand that holds it. */
function randomFollowPlay(rng: RNG, ilead: SJComp.IPlay, trump: Trump): { play: Play, hand: Hand } {

    const [{ cards: led, copies }] = ilead.groups;
    const play: Play = { cards: [], suit: ilead.play.suit };

    let last: Card | null = null;
    for (let i = 0; i < led.length; i++) {
        const next: Card | null = last && nextCard(rng, last, trump);
        let set: Card[];
        if (next && rng.chance(0.8)) {set = Array<Card>(copies).fill(next);} // make a tractor
        else {
            do {set = randomSet(rng, play.suit);} while (set.length > copies);
        }
        play.cards.push(...set);
        last = set[0];
    }
    while (play.cards.length < ilead.play.cards.length) {play.cards.push(rng.pick(CARDS));}

    // the hand is the play and eight more cards, some of them several times
    const hand = new Hand();
    for (const card of play.cards) {hand.addCard(card);}
    const deck = new Deck(1, rng.int(1, 1_000_000));
    for (let i = 0; i < 8; i++) {
        const card = deck.draw();
        const roll = rng.next();
        for (let copies = roll > 0.8 ? 3 : roll > 0.5 ? 2 : 1; card && copies > 0; copies--) {hand.addCard(card);}
    }

    return { play, hand };
}

export function genTestCase(): TestCase {

    const rng : RNG = new RNG(Date.now());

    const trump : Trump = randomTrump(rng);
    const ilead = SJComp.playToInfo(randomLeadPlay(rng, trump), trump);
    const { play, hand } = randomFollowPlay(rng, ilead, trump);

    return {
        ihand: SJComp.handToInfo(hand, trump),
        ilead,
        iplay: SJComp.playToInfo(play, trump),
        trump
    }

}
