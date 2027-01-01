/**
 * Sets, groups and the one search that finds groups among cards.
 *
 * Nothing here depends on the number of decks: a set may hold any number of copies.
 */
import { lineOf, positionOf } from "/src/shengji/core/lines";
import type { Line } from "/src/shengji/core/lines";
import type { Card, Trump } from "/src/shengji/core/entities";

/** All the copies of one card that are available. */
export interface CardSet {
    card: Card;
    line: Line;
    position: number;
    copies: number;
}

/** `length` sets of `copies` cards at consecutive positions: a tractor when `length` > 1. */
export interface Shape {
    copies: number;
    length: number;
}

/** A group on the table: each of `cards` (weakest first) is there `copies` times. */
export interface Group {
    cards: Card[];
    copies: number;
}

export function toSet(card: Card, copies: number, trump: Trump): CardSet {
    return { card, line: lineOf(card, trump), position: positionOf(card, trump), copies };
}

export function countCards(sets: CardSet[]): number {
    return sets.reduce((sum, set) => sum + set.copies, 0);
}

/** Every card in a group, copies included. */
export function groupCards({ cards, copies }: Group): Card[] {
    return cards.flatMap((card) => Array<Card>(copies).fill(card));
}

/** Largest first: most copies, then longest. */
export function compareShapes(a: Shape, b: Shape): number {
    return b.copies - a.copies || b.length - a.length;
}

export function topCard({ cards }: Group): Card {
    return cards[cards.length - 1];
}

export function shapeOf({ cards, copies }: Group): Shape {
    return { copies, length: cards.length };
}

export function shapesOf(groups: Group[]): Shape[] {
    return groups.map(shapeOf).sort(compareShapes);
}

/**
 * Every run of the given shape that has `top` as its highest set, listed from the top down.
 *
 * With `stackable`, one set may fill several places in a row: a quad is then two pairs in a row.
 */
function* runsFrom(top: CardSet, sets: CardSet[], shape: Shape, stackable: boolean): Generator<CardSet[]> {
    const places = Math.min(Math.floor(top.copies / shape.copies), stackable ? shape.length : 1);
    for (let used = places; used > 0; used--) {
        const start = Array<CardSet>(used).fill(top);
        if (used === shape.length) {
            yield start;
            continue;
        }
        const remaining = { copies: shape.copies, length: shape.length - used };
        for (const next of sets) {
            if (next.line !== top.line || next.position !== top.position - 1) {continue;}
            for (const run of runsFrom(next, sets, remaining, stackable)) {yield [...start, ...run];}
        }
    }
}

const toGroup = (run: CardSet[], copies: number): Group => ({ cards: run.map((set) => set.card).reverse(), copies });

/**
 * A quick check that rules out most hopeless searches: a set of 7 has room for at most 3 groups of 2
 * or more. `wanted` is largest first.
 */
function hasRoom(sets: CardSet[], wanted: Shape[]): boolean {
    let needed = 0;
    return wanted.every(({ copies, length }) => {
        needed += length;
        return sets.reduce((room, set) => room + Math.floor(set.copies / copies), 0) >= needed;
    });
}

/**
 * Find separate groups of all the `wanted` shapes (largest first), no card used twice, or null if they do not fit.
 *
 * Sets are tried in the order given, so strongest-first sets put the strongest possible group
 * first in the answer, and weakest-first sets spend the cheapest cards. Groups of one shape are
 * interchangeable, so each starts no earlier than the one before it (`from`).
 */
export function findGroups(sets: CardSet[], wanted: Shape[], stackable: boolean, from = 0): Group[] | null {
    if (wanted.length === 0) {return [];}
    if (!hasRoom(sets, wanted)) {return null;}

    const [shape, ...others] = wanted;
    const isRepeated = others.length > 0 && compareShapes(shape, others[0]) === 0;
    for (let start = from; start < sets.length; start++) {
        const top = sets[start];
        for (const run of runsFrom(top, sets, shape, stackable)) {
            const left = sets.map((set) => ({
                ...set,
                copies: set.copies - shape.copies * run.filter((used) => used === set).length,
            }));
            const rest = findGroups(left, others, stackable, isRepeated ? start : 0);
            if (rest) {return [toGroup(run, shape.copies), ...rest];}
        }
    }
    return null;
}

/**
 * Cover `lengths` with the longest runs the sets can give. What a run leaves uncovered is asked
 * for again; `unmet` is what no set is left for.
 */
function coverLengths(sets: CardSet[], copies: number, lengths: number[]): { groups: Group[]; unmet: number[] } {
    const unmet = [...lengths].sort((a, b) => b - a);
    let groups: Group[] = [];
    let length = Math.max(0, ...lengths); // only ever goes down: a longer run would have been found before
    while (length > 0) {
        const found = findGroups(sets, [...shapesOf(groups), { copies, length }], false);
        if (!found) {
            length--;
            continue;
        }
        groups = found;
        unmet[0] -= length;
        unmet.sort((a, b) => b - a);
        length = Math.min(length, unmet[0]);
    }
    return { groups, unmet: unmet.filter((left) => left > 0) };
}

/** Split cards into groups: most copies first, then the longest runs. Weakest group first. */
export function splitIntoGroups(sets: CardSet[]): Group[] {
    const groups: Group[] = [];
    for (const copies of new Set(sets.map((set) => set.copies))) {
        const same = sets.filter((set) => set.copies === copies);
        if (copies === 1) {groups.push(...same.map(({ card }) => ({ cards: [card], copies })));}
        else {groups.push(...coverLengths(same, copies, [same.length]).groups);}
    }
    const place = (group: Group): number => sets.findIndex((set) => set.card === group.cards[0]);
    return groups.sort((a, b) => place(a) - place(b));
}

/**
 * What a hand owes to a lead. House rule: only a set of exactly `copies` cards is owed to a
 * group of `copies`; nobody has to break a larger set. Whatever is not covered is asked for
 * again with one copy fewer, down to pairs.
 */
export function findOwed(sets: CardSet[], led: Shape[]): Shape[] {
    const owed: Shape[] = [];
    let lengths: number[] = [];
    for (let copies = Math.max(...led.map((shape) => shape.copies)); copies > 1; copies--) {
        for (const shape of led) {if (shape.copies === copies) {lengths.push(shape.length);}}
        const { groups, unmet } = coverLengths(sets.filter((set) => set.copies === copies), copies, lengths);
        owed.push(...shapesOf(groups));
        lengths = unmet;
    }
    return owed;
}

/** Every group that could be taken from the sets, each listed once. */
export function everyGroup(sets: CardSet[]): Group[] {
    const groups: Group[] = [];
    for (const top of sets) {
        for (let copies = 1; copies <= top.copies; copies++) {
            const longest = copies === 1 ? 1 : sets.length;
            for (let length = 1; length <= longest; length++) {
                const runs = [...runsFrom(top, sets, { copies, length }, false)];
                if (runs.length === 0) {break;}
                groups.push(...runs.map((run) => toGroup(run, copies)));
            }
        }
    }
    return groups;
}
