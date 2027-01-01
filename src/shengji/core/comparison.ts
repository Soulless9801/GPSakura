/**
 * The rules of play: what may be led, how a lead must be followed, and which play wins.
 *
 * A player who can follow gives the groups they owe; a play wins by its largest group.
 */
import { Hand } from "/src/shengji/core/entities";
import { compareShapes, countCards, findGroups, findOwed, groupCards, shapeOf, shapesOf, splitIntoGroups, toSet, topCard } from "/src/shengji/core/groups";
import { isCardBigger, isCardEqual, isSameLine, sortCards } from "/src/shengji/core/lines";
import type { Card, Play, Rank, Suit, Trump } from "/src/shengji/core/entities";
import type { CardSet, Group, Shape } from "/src/shengji/core/groups";

export { isCardBigger, isCardEqual, isCardNext, isSameLine, isTrump, sortCards } from "/src/shengji/core/lines";

// INFORMATION

export interface IHand {
    hand: Hand;
    sets: CardSet[]; // weakest first
}

export interface IPlay {
    play: Play;
    ihand: IHand;
    readonly groups: Group[]; // weakest first; worked out when first asked for, as most plays never need it
}

const SUITS: Suit[] = ["spades", "hearts", "diamonds", "clubs", "jokers"];

export function handToInfo(hand: Hand, trump: Trump): IHand {
    const cards: Card[] = [];
    for (const suit of SUITS) {
        for (let rank = 1; rank <= 14; rank++) {
            const card: Card = { suit, rank: rank as Rank };
            if (hand.countCard(card) > 0) {cards.push(card);}
        }
    }
    return { hand, sets: sortCards(cards, trump).map((card) => toSet(card, hand.countCard(card), trump)) };
}

/** Sorts the play's own cards as well. */
export function playToInfo(play: Play, trump: Trump): IPlay {
    sortCards(play.cards, trump);
    const hand = new Hand();
    for (const card of play.cards) {hand.addCard(card);}
    const ihand = handToInfo(hand, trump);
    let groups: Group[] | undefined;
    return { play, ihand, get groups() {return groups ??= splitIntoGroups(ihand.sets);} };
}

const setsInLine = (ihand: IHand, lead: Card, trump: Trump): CardSet[] =>
    ihand.sets.filter((set) => isSameLine(set.card, lead, trump));

export function isAllSame(cards: Card[]): boolean {
    return cards.every((card) => isCardEqual(card, cards[0]));
}

export function isAllJokers(cards: Card[]): boolean {
    return cards.every((card) => card.suit === "jokers");
}

export function isOneLine(cards: Card[], trump: Trump): boolean {
    return cards.every((card) => isSameLine(card, cards[0], trump));
}

export function isSubset(iplay: IPlay, ihand: IHand): boolean {
    return iplay.ihand.sets.every(({ card, copies }) => copies <= ihand.hand.countCard(card));
}


// FOLLOWING

/** The groups this hand has to give to this lead. */
export function getOwed(ihand: IHand, ilead: IPlay, trump: Trump): Shape[] {
    if (ilead.play.cards.length === 0) {return [];}
    return findOwed(setsInLine(ihand, ilead.play.cards[0], trump), shapesOf(ilead.groups));
}

/** Two ways to give everything owed: with the cheapest cards, and with the strongest. */
export function giveOwed(ihand: IHand, ilead: IPlay, trump: Trump, owed: Shape[]): Card[][] {
    const sets = setsInLine(ihand, ilead.play.cards[0], trump);
    return [sets, [...sets].reverse()].map((order) => (findGroups(order, owed, true) ?? []).flatMap(groupCards));
}

/**
 * May this hand play these cards? An empty lead means the player is leading, with one group.
 * Pass `owed` when checking many plays against the same hand and lead.
 */
export function isPlayValid(iplay: IPlay, ilead: IPlay, ihand: IHand, trump: Trump, owed: Shape[] = getOwed(ihand, ilead, trump)): boolean {
    if (!isSubset(iplay, ihand)) {return false;}

    const size = ilead.play.cards.length;
    if (size === 0) {return iplay.groups.length === 1;}
    if (iplay.play.cards.length !== size) {return false;}

    const lead = ilead.play.cards[0];
    const given = setsInLine(iplay.ihand, lead, trump);
    const held = setsInLine(ihand, lead, trump);
    if (countCards(given) < Math.min(countCards(held), size)) {return false;}

    return findGroups(given, owed, true) !== null;
}


// WINNING

/** The top card of the strongest largest group, if the cards can be split into these shapes. */
function getTopCard(sets: CardSet[], shapes: Shape[]): Card | null {
    const groups = findGroups([...sets].reverse(), shapes, false);
    return groups && topCard(groups[0]);
}

/**
 * Does play A take the trick from play B, which is now winning? Both are split the way the lead
 * was, and only the largest group counts. B is taken to be the lead itself unless told otherwise.
 */
export function isPlayBigger(iplayA: IPlay, iplayB: IPlay, trump: Trump, ilead: IPlay = iplayB): boolean {
    if (iplayB.play.cards.length === 0) {return true;}
    if (iplayA.play.cards.length !== ilead.play.cards.length || !isOneLine(iplayA.play.cards, trump)) {return false;}

    const shapes = shapesOf(ilead.groups);
    const topA = getTopCard(iplayA.ihand.sets, shapes);
    const topB = getTopCard(iplayB.ihand.sets, shapes);
    return topA !== null && topB !== null && isCardBigger(topA, topB, trump);
}


// THROWING

/** May these cards be thrown at all? Whether the throw then holds up is for `getBeatenGroup`. */
export function isThrowValid(iplay: IPlay, ihand: IHand, trump: Trump): boolean {
    return iplay.play.cards.length > 0 && isSubset(iplay, ihand) && isOneLine(iplay.play.cards, trump);
}

/** The smallest, then weakest, thrown group that one of the other hands can beat in the same line. */
export function getBeatenGroup(iplay: IPlay, others: Hand[], trump: Trump): Group | null {
    const hands = others.map((hand) => setsInLine(handToInfo(hand, trump), iplay.play.cards[0], trump));
    const isBeaten = (group: Group): boolean => hands.some((sets) => {
        const top = getTopCard(sets, [shapeOf(group)]);
        return top !== null && isCardBigger(top, topCard(group), trump);
    });
    // the groups are weakest first and the sort is stable, so that settles equal shapes
    const [weakest = null] = iplay.groups.filter(isBeaten).sort((a, b) => compareShapes(shapeOf(b), shapeOf(a)));
    return weakest;
}
