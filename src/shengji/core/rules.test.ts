/**
 * The rules as a player would state them, written in short card notation: "H5x3 SJ" is three fives
 * of hearts and a small joker. Trump S2 (spades, rank 2) unless a case says otherwise.
 */
import { describe, expect, it } from "vitest";

import RNG from "/src/entities/rng";
import { analyse } from "/src/shengji/advisor/advisor";
import { allCards, legalMoves, moveKey, playInfo, toHand } from "/src/shengji/advisor/moves";
import { buildHand, cardKey, cardsHeld, craft, dealAndSkipKitty, newTable, playRound, seedRandom, tally } from "/src/test/shengji";
import { legal as oracleLegal, owed as oracleOwed, tier } from "/src/test/oracle";

import * as SJComp from "./comparison";
import { baseGame } from "./game";
import { findGroups, groupCards, shapesOf, topCard } from "./groups";
import type { Card, Rank, Suit, Trump } from "./entities";

const SUITS: Record<string, Suit> = { S: "spades", H: "hearts", C: "clubs", D: "diamonds" };

function cards(text: string): Card[] {
    return text.split(" ").filter(Boolean).flatMap((word) => {
        const [name, copies = "1"] = word.split("x");
        const card: Card = name.endsWith("J")
            ? { suit: "jokers", rank: name === "SJ" ? 1 : 2 }
            : { suit: SUITS[name[0]], rank: Number(name.slice(1)) as Rank };
        return Array<Card>(Number(copies)).fill(card);
    });
}

const S2: Trump = { suit: "spades", rank: 2 };
const H4: Trump = { suit: "hearts", rank: 4 };
const H5: Trump = { suit: "hearts", rank: 5 };
const NO_TRUMP: Trump = { suit: null, rank: 2 };

const handInfo = (hand: Card[], trump: Trump) => SJComp.handToInfo(toHand(hand), trump);

/** The engine's answer, after checking that the oracle gives the same one. */
function follows(trump: Trump, lead: Card[], hand: Card[], play: Card[]): boolean {
    const ilead = playInfo(lead, trump);
    const answer = SJComp.isPlayValid(playInfo(play, trump), ilead, handInfo(hand, trump), trump);
    const shape = shapesOf(ilead.groups).map(({ copies, length }): [number, number] => [copies, length]);
    expect(answer, `lead ${moveKey(lead)} hand ${moveKey(hand)} play ${moveKey(play)}`)
        .toBe(oracleLegal(play, hand, lead, shape, trump));
    return answer;
}

const canLead = (trump: Trump, play: string): boolean =>
    SJComp.isPlayValid(playInfo(cards(play), trump), playInfo([], trump), handInfo(cards(play), trump), trump);

const beatenGroup = (trump: Trump, thrown: string, ...others: string[]): Card[] | null => {
    const group = SJComp.getBeatenGroup(playInfo(cards(thrown), trump), others.map((hand) => toHand(cards(hand))), trump);
    return group && groupCards(group);
};

/** The groups of cards of one line, worked out simply: for each number of copies, keep taking the longest run. */
function simpleSplit(play: Card[], trump: Trump): [number, number][] {
    const groups: [number, number][] = [];
    const sets = [...tally(play)].map(([key, copies]) => {
        const held = play.find((card) => cardKey(card) === key);
        if (!held) {throw new Error(key);}
        return { copies, tier: tier(held, trump) };
    });
    for (const copies of new Set(sets.map((set) => set.copies))) {
        const tiers = sets.filter((set) => set.copies === copies).map((set) => set.tier);
        while (tiers.length > 0) {
            let run: number[] = [];
            for (const start of tiers) {
                let end = start + 1;
                while (copies > 1 && tiers.includes(end)) {end++;}
                if (end - start > run.length) {run = Array.from({ length: end - start }, (_, i) => start + i);}
            }
            for (const taken of run) {tiers.splice(tiers.indexOf(taken), 1);}
            groups.push([copies, run.length]);
        }
    }
    return groups.sort((a, b) => b[0] - a[0] || b[1] - a[1]);
}

describe("tractors", () => {
    it.each<[string, Trump, string, boolean]>([
        ["off-suit trump-rank pair to small jokers, no trump suit", NO_TRUMP, "C2x2 SJx2", true],
        ["the whole top of the trump line", S2, "S14x2 C2x2 S2x2 SJx2 BJx2", true],
        ["off-suit trump-rank cards share one position", S2, "C2x2 D2x2", false],
        ["the trump-suit card sits between them and the jokers", S2, "C2x2 SJx2", false],
        ["sets of different sizes", S2, "H3x3 H4x2", false],
        ["sets of nine", S2, "H3x9 H4x9", true],
    ])("%s", (_name, trump, play, expected) => {
        expect(canLead(trump, play)).toBe(expected);
    });

    it("splits by most copies first, then longest run", () => {
        const { groups } = playInfo(cards("H3x2 H4x2 H5x3 S14x2 C2x2 D2x2 S2x2"), S2);
        expect(shapesOf(groups)).toEqual([
            { copies: 3, length: 1 }, { copies: 2, length: 3 }, { copies: 2, length: 2 }, { copies: 2, length: 1 },
        ]);
    });
});

describe("following", () => {
    it.each<[string, Trump, string, string, string, boolean]>([
        ["two pairs of a longer tractor are not enough", H5, "H10x2 H11x2 H12x2", "H14x2 S5x2 C5x2 H5x2", "H14x2 S5x2 C5x2", false],
        ["nor when the lead is a throw", H5, "H10x2 H11x2 H12x2 BJ", "H14x2 S5x2 C5x2 H5x2 H2", "H14x2 S5x2 C5x2 H2", false],
        ["no pair held: any cards of the suit", S2, "H12x2 H13x2", "H5 H6 H8 H10 H12", "H5 H8 H10 H12", true],
        ["a triple counts once", S2, "H14x3 H13x2", "H5x3 H6x2 H7 H8", "H5x3 H7 H8", false],
        ["a pair out of a triple replaces a held pair", S2, "H12x2 H13x2", "H6x3 H7x2 H8", "H6x3 H8", true],
        ["a tractor through broken triples", H5, "H7x2 H8x2 H9x2 H10x2", "H14x4 C5x3 D5x3 H5x2 SJx2", "H14x2 C5x2 D5x2 H5x2", true],
        // a larger set owes nothing to a smaller one
        ["a triple is not owed to a pair", S2, "H12x2", "H6x3 H7 H8", "H7 H8", true],
        ["a quad is not owed to a pair", S2, "H12x2", "H6x4 H7 H8", "H7 H8", true],
        ["a quad is not owed to a triple", S2, "H12x3", "H6x4 H7 H8 H9", "H7 H8 H9", true],
        ["six copies are not owed to three pairs", S2, "H7x2 H8x2 H9x2", "H3x6 H4 H5", "H3x5 H4", true],
        ["...but may answer them", S2, "H7x2 H8x2 H9x2", "H3x6 H4 H5", "H3x6", true],
        ["a quad may answer a two-pair tractor", S2, "H12x2 H13x2", "H3x2 H4x2 H6x4", "H6x4", true],
        // a lead of n copies asks for n, then n - 1, and so on down to pairs
        ["a quad asks for a triple", S2, "H12x4", "H6x3 H7x2 H8x2 H9", "H7x2 H8x2", false],
        ["a quad asks for a triple, which is enough", S2, "H12x4", "H6x3 H7x2 H8x2 H9", "H6x3 H9", true],
        ["with no triple, a quad asks for a pair", S2, "H12x4", "H6x2 H7 H8 H9 H10", "H7 H8 H9 H10", false],
        ["with no triple, a pair is enough", S2, "H12x4", "H6x2 H7x2 H8 H9", "H6x2 H8 H9", true],
        ["a triple tractor asks for a pair tractor", S2, "H12x3 H13x3", "H3x2 H4x2 H6x2 H8 H9", "H3x2 H6x2 H8 H9", false],
        ["ten copies ask for nine", S2, "H12x10", "H6x9 H7x8 H8x2", "H7x8 H8x2", false],
    ])("%s", (_name, trump, lead, hand, play, expected) => {
        expect(follows(trump, cards(lead), cards(hand), cards(play))).toBe(expected);
    });

    it("any six of seven unpaired trumps answer three pairs", () => {
        const hand = cards("C4 D4 H14 H2 H4 H6 BJ");
        for (const left of hand) {
            expect(follows(H4, cards("H11x2 H12x2 H13x2"), hand, hand.filter((card) => card !== left))).toBe(true);
        }
    });

    it("agrees with the oracle on random leads, hands and plays, and always leaves a legal reply", () => {
        const rng = new RNG(20270101);
        const seen = { legal: 0, illegal: 0, throws: 0, owing: 0 };

        for (let i = 0; i < 6000; i++) {
            const decks = rng.int(2, 10);
            const trump: Trump = {
                suit: rng.pick<Suit | null>(["spades", "hearts", "clubs", "diamonds", "jokers", null]),
                rank: rng.int(2, 14) as Rank,
            };
            // few distinct cards of one line, so that sets and tractors are common
            const first = rng.pick(allCards());
            const line = SJComp.sortCards(allCards().filter((card) => SJComp.isSameLine(card, first, trump)), trump);
            const start = rng.int(0, Math.max(0, line.length - 7));
            const left = new Map(allCards().map((card) => [cardKey(card), decks]));
            const take = (card: Card, wanted: number): Card[] => {
                const inPack = left.get(cardKey(card)) ?? 0;
                const copies = Math.min(wanted, inPack);
                left.set(cardKey(card), inPack - copies);
                return Array<Card>(copies).fill(card);
            };
            const draw = (size: number): Card[] => {
                const out: Card[] = [];
                for (const card of rng.shuffle(line.slice(start, start + 7))) {
                    out.push(...take(card, Math.min(rng.int(1, decks), size - out.length)));
                }
                return out;
            };
            const lead = draw(rng.int(1, 12));
            const hand = draw(rng.int(1, 14));
            while (hand.length < lead.length) {hand.push(...take(rng.pick(allCards()), 1));}
            for (let extra = 0; extra < 3; extra++) {hand.push(...take(rng.pick(allCards()), 1));}

            const ilead = playInfo(lead, trump);
            const ihand = handInfo(hand, trump);
            const replies = legalMoves(hand, lead, trump, 8);
            expect(replies.length, `lead ${moveKey(lead)} hand ${moveKey(hand)}`).toBeGreaterThan(0);
            for (const reply of replies) {expect(follows(trump, lead, hand, reply)).toBe(true);}

            const shape = shapesOf(ilead.groups).map(({ copies, length }): [number, number] => [copies, length]);
            expect(shape, `lead ${moveKey(lead)}`).toEqual(simpleSplit(lead, trump));
            expect(tally(ilead.groups.flatMap(groupCards))).toEqual(tally(lead));
            const held = hand.filter((card) => SJComp.isSameLine(card, lead[0], trump));
            const owed = SJComp.getOwed(ihand, ilead, trump).map(({ copies, length }) => [copies, length]);
            expect(owed, `lead ${moveKey(lead)} hand ${moveKey(hand)}`).toEqual(oracleOwed(held, shape, trump));

            // random plays, mostly from the led line so that the groups decide
            for (let attempt = 0; attempt < 6; attempt++) {
                const pool = held.length >= lead.length && rng.chance(0.8) ? held : hand;
                if (follows(trump, lead, hand, rng.shuffle(pool).slice(0, lead.length))) {seen.legal++;}
                else {seen.illegal++;}
            }
            if (ilead.groups.length > 1) {seen.throws++;}
            if (owed.length > 0) {seen.owing++;}
        }

        for (const [name, count] of Object.entries(seen)) {expect(count, name).toBeGreaterThan(1000);}
    });
});

describe("winning", () => {
    /** who wins when these plays are made in order, starting with the lead? */
    function winnerOf(trump: Trump, ...plays: string[]): number {
        const [ilead, ...others] = plays.map((play) => playInfo(cards(play), trump));
        let winner = ilead;
        for (const iplay of others) {if (SJComp.isPlayBigger(iplay, winner, trump, ilead)) {winner = iplay;}}
        return [ilead, ...others].indexOf(winner);
    }

    it.each<[string, Trump, string[], number]>([
        ["a tractor ruffs two separate pairs", S2, ["H14x2 H12x2", "S3x2 S4x2"], 1],
        ["...and two higher separate pairs then beat it", S2, ["H14x2 H12x2", "S3x2 S4x2", "S6x2 S10x2"], 2],
        ["only the pair counts against a pair and a single", S2, ["H14 H9x2", "S4x2 S14", "S3 S10x2"], 2],
        ["a throw of singles goes to the highest single", S2, ["H14 H13", "S12 S13", "S3 S14"], 2],
        ["an equal largest group does not win", S2, ["H14 H9x2", "S4x2 S3", "S4x2 S14"], 1],
        ["a quad is two pairs", S2, ["H14x2 H12x2", "S3x2 S4x2", "S10x4"], 2],
        ["a quad is never a tractor", S2, ["H13x2 H14x2", "S10x4"], 0],
        ["the best split counts, not the first", S2, ["H14x2 H12 H11", "S9x2 S6 S7", "S3x2 S10x2"], 2],
        ["one higher pair of a set left over", S2, ["H14x2 H9", "S3x2 S4", "S6x3"], 2],
        ["a ruff must be all trumps", S2, ["H14 H13", "S3 C4"], 0],
        ["a discard in another suit never wins", S2, ["H3", "C14"], 0],
        ["a ruff without the pair loses", S2, ["H3x2", "S13 S14"], 0],
        ["off-suit trump-rank pairs are equal", S2, ["C2x2", "D2x2"], 0],
        ["a tractor over the trump rank", NO_TRUMP, ["C2x2 SJx2", "SJx2 BJx2"], 1],
        ["sets of nine", S2, ["H3x9 H4x9", "S3x9 S4x9", "S5x9 S6x9"], 2],
        ["a set of nine against the triples of a throw", S2, ["H3x3 H7x3 H9x3", "S4x3 S6x3 S8x3", "S9x9"], 2],
    ])("%s", (_name, trump, plays, expected) => {
        expect(winnerOf(trump, ...plays)).toBe(expected);
    });

    it("the best split really is the best: checked against every way to split", () => {
        const rng = new RNG(515);
        const line = SJComp.sortCards(allCards().filter((card) => SJComp.isTrump(card, S2)), S2);
        /** positions of the top of the first shape, over every split, written as plain loops */
        const tops = (counts: number[], [[copies, length], ...others]: [number, number][]): number[] => {
            const out: number[] = [];
            for (let top = length - 1; top < counts.length; top++) {
                const left = [...counts];
                for (let k = 0; k < length; k++) {left[top - k] -= copies;}
                if (left.every((n) => n >= 0) && (others.length === 0 || tops(left, others).length > 0)) {out.push(top);}
            }
            return out;
        };
        const plain = line.filter((card) => card.suit === "spades" && card.rank !== 2); // one card per position
        let splits = 0;
        for (let i = 0; i < 3000; i++) {
            const counts = Array.from({ length: 6 }, () => rng.int(0, 5));
            const shapes = Array.from({ length: rng.int(1, 3) }, () => ({ copies: rng.int(1, 3), length: rng.int(1, 3) }))
                .sort((a, b) => b.copies - a.copies || b.length - a.length);
            const { sets } = handInfo(plain.slice(0, 6).flatMap((card, at) => Array<Card>(counts[at]).fill(card)), S2);
            const found = findGroups([...sets].reverse(), shapes, false);
            const all = tops(counts, shapes.map(({ copies, length }) => [copies, length]));
            expect(found && topCard(found[0])).toEqual(all.length > 0 ? plain[Math.max(...all)] : null);
            if (found) {splits++;}
        }
        expect(splits).toBeGreaterThan(300);
    });
});

describe("throws", () => {
    it.each<[string, Trump, string, string[], string | null]>([
        ["a tractor through an off-suit trump-rank pair beats one", H5, "H10x2 H11x2 H12x2 BJ", ["H14x2 S5x2 C5x2 H5x2"], "H10x2 H11x2 H12x2"],
        ["nothing beats it", S2, "H14 H13x2", ["H12x2 H3", "C14x2"], null],
        ["a quad does not beat a tractor", S2, "H3x2 H4x2 H14", ["H9x4"], null],
        ["a larger set beats a smaller one", S2, "H14 H9x3", ["H10x7"], "H9x3"],
        ["the smallest beaten group is given", S2, "H3x2 H4 H13", ["H14x2"], "H4"],
        ["a short run before a long one", S2, "H3x2 H4x2 H8x2", ["H9x2 H10x2"], "H8x2"],
        ["a beaten pair, when the single stands", S2, "H14 H9x2", ["H10x2"], "H9x2"],
        ["ruffs do not count", S2, "H14 H9x2", ["S10x2"], null],
        ["an equal card does not beat it", S2, "C2 S14", ["D2"], "S14"],
    ])("%s", (_name, trump, thrown, others, expected) => {
        expect(beatenGroup(trump, thrown, ...others)).toEqual(expected === null ? null : cards(expected));
    });
});

describe("through the game", () => {
    /** seat 0 leads; every hand is what that player holds */
    function table(hands: string[], overrides: Parameters<typeof craft>[0]["overrides"] = {}) {
        const { game, state } = craft({
            hands: Object.fromEntries(hands.map((hand, seat) => [`p${String(seat)}`, cards(hand)])),
            overrides: { cardsLeft: 99, attackers: 1, ...overrides },
        });
        return {
            game,
            state,
            play: (seat: number, text: string) => game.tryPlay(`p${String(seat)}`, { cards: cards(text), suit: null }),
            throwCards: (seat: number, text: string) => game.tryThrow(`p${String(seat)}`, { cards: cards(text), suit: null }),
        };
    }

    it("a ruff does not change which suit must be followed", () => {
        const { state, play } = table(["H9", "S3", "H5 S9", "H6"]);
        play(0, "H9");
        play(1, "S3");
        expect(state.winner).toBe(1);
        expect(play(2, "S9")).toBe(false);
        expect(play(2, "H5")).toBe(true);
    });

    it("a throw is won by its largest group", () => {
        const { state, play, throwCards } = table(["H14 H9x2", "S4x2 S14", "S3 S10x2", "C3x3"]);
        expect(throwCards(0, "H14 H9x2")).toBe(true);
        expect(state.isThrow).toBe(true);
        expect(play(1, "S4x2 S14")).toBe(true);
        expect(state.winner).toBe(1);
        expect(play(2, "S3 S10x2")).toBe(true);
        expect(state.winner).toBe(2);
    });

    it("a throw of two pairs is ruffed by a tractor", () => {
        const { state, play, throwCards } = table(["H14x2 H12x2", "S3x2 S4x2", "C3x4", "C4x4"]);
        throwCards(0, "H14x2 H12x2");
        play(1, "S3x2 S4x2");
        expect(state.winner).toBe(1);
    });

    describe("a beaten throw", () => {
        const hands = ["H13 H12 H9x2", "H14 C4x3", "D3x4", "D4x4"];

        it("plays only the smallest beaten group and keeps the rest in hand", () => {
            const { game, state, play, throwCards } = table(hands);
            expect(throwCards(0, "H13 H12 H9x2")).toBe(true);
            expect(state.info.get("p0")?.play?.cards).toEqual(cards("H12"));
            expect(cardsHeld({ game, state, players: ["p0"] })).toEqual(cards("H9x2 H13"));
            expect(state.isThrow).toBe(false);
            expect(state.turn).toBe(1);

            // the trick goes on as an ordinary lead of that group
            expect(play(1, "H14")).toBe(true);
            expect(state.winner).toBe(1);
        });

        it("costs the throwing side 20 points", () => {
            const defending = table(hands, { attackers: 1, score: 30 });
            defending.throwCards(0, "H13 H12");
            expect(defending.state.score).toBe(50);

            const attacking = table(hands, { attackers: 0, score: 10 });
            attacking.throwCards(0, "H13 H12");
            expect(attacking.state.score).toBe(-10);
        });

        it("a score below zero still counts as a shutout", () => {
            const { state, play, throwCards } = table(["H13 H12", "H14 C4", "D3x2", "D4x2"], { attackers: 0, cardsLeft: 2, trump: { suit: "spades", rank: 2 } });
            throwCards(0, "H13 H12");
            play(1, "C4"); // must follow
            play(1, "H14");
            play(2, "D3");
            play(3, "D4");
            play(1, "C4");
            play(2, "D3");
            play(3, "D4");
            play(0, "H13");
            expect(state.round).toBe(2);
            expect(state.trump.rank).toBe(5); // three ranks up
        });
    });

    it("the last trick of a round is not still on the table in the next", () => {
        const { state, play } = table(["H13", "H14", "D3", "D4"], { cardsLeft: 1 });
        for (const [seat, card] of ["H13", "H14", "D3", "D4"].entries()) {expect(play(seat, card)).toBe(true);}
        expect(state.round).toBe(2);
        expect([...state.info.values()].map((info) => info.play)).toEqual([null, null, null, null]);
    });

    it("cards of two suits, or not in the hand, cannot be thrown and cost nothing", () => {
        const { state, throwCards } = table(["H13 C12", "H14 C4", "D3x2", "D4x2"]);
        expect(throwCards(0, "H13 C12")).toBe(false);
        expect(throwCards(0, "H13 H12")).toBe(false);
        expect(state.score).toBe(0);
        expect(state.turn).toBe(0);
    });

    it("throwing a single group is just a lead", () => {
        const { state, throwCards } = table(["H13 C12", "H14 C4", "D3x2", "D4x2"]);
        expect(throwCards(0, "H13")).toBe(true);
        expect(state.score).toBe(0);
        expect(state.isThrow).toBe(false);
    });
});

describe("any number of decks and players", () => {
    it.each([
        // players, decks, cards each, kitty
        [4, 2, 25, 8],
        [6, 3, 25, 12],
        [8, 4, 25, 16],
        [4, 1, 12, 6],
        [4, 3, 37, 14],
        [8, 8, 50, 32],
        [20, 30, 75, 120],
    ])("%i players, %i decks: %i cards each and a kitty of %i", (players, decks, each, kitty) => {
        const table = newTable(players, decks);
        table.game.speedDraw();
        for (const name of table.players) {expect(cardsHeld({ ...table, players: [name] })).toHaveLength(each);}
        expect(table.game.getKitty(table.players[table.state.dealer])).toHaveLength(kitty);
    });

    it("needs a whole number of decks, and a card for everyone", () => {
        for (const decks of [0, -1, 1.5]) {expect(baseGame().initializeGame(["a", "b"], ["a", "b"], decks)).toBeNull();}
        const crowd = Array.from({ length: 52 }, (_, i) => String(i));
        expect(baseGame().initializeGame(crowd, crowd, 1)).toBeNull();
    });

    it.each([[3, 2], [5, 3], [8, 4]])("with %i decks the jokers need all of one kind or %i of each", (decks, half) => {
        const call = (small: number, big: number): boolean => {
            const { game } = newTable(4, decks);
            const hand = game.getHand("p0");
            for (const card of cards(`SJx${String(small)} BJx${String(big)}`)) {hand?.addCard(card);}
            return game.callTrump("p0", { suit: "jokers", rank: 1 });
        };
        expect(call(decks, 0)).toBe(true);
        expect(call(0, decks)).toBe(true);
        expect(call(half, half)).toBe(true);
        expect(call(decks - 1, half - 1)).toBe(false);
    });

    it.each([[2, 1], [4, 2], [4, 3], [6, 5], [8, 8], [12, 10]])("full games: %i players, %i decks", (players, decks) => {
        seedRandom(decks);
        const rng = new RNG(decks + 1);
        const table = newTable(players, decks);
        while (!table.state.over) {
            dealAndSkipKitty(table);
            const dealt = tally(cardsHeld(table));
            const kitty = table.game.getKitty(table.players[table.state.dealer]) ?? [];
            const pack = tally([...cardsHeld(table), ...kitty]);
            expect(pack.size).toBe(54);
            expect([...pack.values()].every((copies) => copies === decks)).toBe(true);

            const log = playRound(table, rng);
            expect(log.rejected).toBe(0);
            expect(tally(log.played)).toEqual(dealt);
        }
    });
});

describe("the advisor on large hands", () => {
    /** milliseconds: far over the usual 0.1 s, so that only a search that grows out of hand fails, not a slow computer */
    const QUICK = 5000;

    /** how long the slowest answer took, in milliseconds */
    function timeAdvice(lead: Card[], hand: Card[], trump: Trump): number {
        const started = performance.now();
        const advice = analyse({ numPlayers: 8, decks: 8, trump, hand, trick: [lead], seen: [] });
        expect(advice.problems).toEqual([]);
        expect(advice.candidates.length, `lead ${moveKey(lead)} hand ${moveKey(hand)}`).toBeGreaterThan(0);
        return performance.now() - started;
    }

    it("answers any lead quickly with 8 decks and 50 cards each", () => {
        const rng = new RNG(4242);
        let slowest = 0;
        for (let i = 0; i < 80; i++) {
            const trump: Trump = { suit: rng.pick<Suit | null>(["spades", null]), rank: rng.int(2, 14) as Rank };
            // Deal the led line first, several copies at a time: long lines full of sets are the hard case.
            const first = rng.pick(allCards());
            const inLine = rng.shuffle(allCards().filter((card) => SJComp.isSameLine(card, first, trump)));
            const others = rng.shuffle(allCards().filter((card) => !SJComp.isSameLine(card, first, trump)));
            const lead: Card[] = [];
            const hand: Card[] = [];
            const leadSize = rng.int(1, 50);
            for (const card of inLine) {
                const led = Math.min(rng.int(0, 8), leadSize - lead.length);
                lead.push(...Array<Card>(led).fill(card));
                hand.push(...Array<Card>(Math.min(rng.int(0, 8 - led), 50 - hand.length)).fill(card));
            }
            for (const card of others) {hand.push(...Array<Card>(Math.min(rng.int(1, 8), 50 - hand.length)).fill(card));}
            if (lead.length === 0) {lead.push(first);}
            expect(hand).toHaveLength(50);
            slowest = Math.max(slowest, timeAdvice(lead, hand, trump));
        }

        // a player with none of the led suit: every discard is legal, and none of them can win
        const quads = Array.from({ length: 11 }, (_, i) => `H${String(i + 3)}x4`).join(" ");
        const pairs = ["C", "D", "S"].flatMap((suit) => [3, 4, 6, 7, 9, 10, 12, 13].map((rank) => `${suit}${String(rank)}x2`)).join(" ");
        slowest = Math.max(slowest, timeAdvice(cards(quads), cards(`${pairs} SJx2`), S2));

        expect(slowest).toBeLessThan(QUICK);
    });

    it("quickly sees that sets of many sizes do not fit, with 34 decks", () => {
        const lead = Array.from({ length: 12 }, (_, i) => `H${String(i + 3)}x${String(34 - i)}`).join(" ");
        const play = `${Array.from({ length: 10 }, (_, i) => `S${String(i + 3)}x34`).join(" ")} SJx2`;
        const started = performance.now();
        expect(SJComp.isPlayBigger(playInfo(cards(play), S2), playInfo(cards(lead), S2), S2)).toBe(false);
        expect(performance.now() - started).toBeLessThan(QUICK);
    });

    it("offers the strongest reply as well as the cheapest when it has to build them", () => {
        const hand = cards("S3 S4x2 S5x2 S6 S7 S8 S11 S12x2 S13x2 S14 H2 C2 D2 S2 SJ BJ");
        const moves = legalMoves(hand, cards("S9x2 S10x2"), S2);
        expect(moves).toEqual([cards("S4x2 S5x2"), cards("S12x2 S13x2")]);
    });

    it.each([
        ["a trump tractor, with no card of the led suit", "H10x2 H11x2", "C3 C4 C5 C6 C7 C8 C9 C10 C11 C12 D3 D4 D5 D6 D7 D8 D9 D10 D11 D12 D13 S13x2 S14x2", "S13x2 S14x2"],
        ["a trump triple, with no card of the led suit", "H10x3", "C3 C4 C5 C6 C7 C8 C9 C10 C11 C12 C13 C14 D3 D4 D5 D6 D7 D8 D9 D10 D11 D12 S9x3", "S9x3"],
        ["a tractor of broken triples, when pairs are owed", "S7x2 S8x2", "S3 S4 S5x2 S6 S7 S8 S9 S10 S11 S12x3 S13x3 S14 S2 H2x2 C2 D2 SJ BJx2", "S12x2 S13x2"],
    ])("always offers the strongest reply: %s", (_name, lead, hand, winner) => {
        expect(cards(hand)).toHaveLength(25);
        const moves = legalMoves(cards(hand), cards(lead), S2).map(moveKey);
        expect(moves).toContain(moveKey(cards(winner)));
        expect(new Set(moves).size).toBe(moves.length);
    });

    it("finds what is owed when none of the cheapest plays gives it", () => {
        const hand = cards("H3 H4 H6 H7 H8 H9 H11 H12 H14x2");
        const moves = legalMoves(hand, cards("H13x2"), S2, 3);
        expect(moves).toEqual([cards("H14x2")]);
    });

    it("does not treat jokers as the cheapest trumps", () => {
        const hand = cards("S3x2 S4x2 S6x2 S7x2 S8x2 S9x2 S11x2 S12x2 S14x2 SJx2 BJx2");
        const moves = legalMoves(hand, cards("S13x2 S10x2 S5"), S2);
        expect(moves.some((move) => move.every((card) => card.suit !== "jokers"))).toBe(true);
        expect(moves[0].map(cardKey)).not.toContain("jokers:2");
    });
});

it("sorting leaves cards of equal strength in the order they came", () => {
    const equal = cards("D2 H2 C2 H2");
    expect(SJComp.sortCards([...cards("S2"), ...equal, ...cards("S3")], S2)).toEqual([...cards("S3"), ...equal, ...cards("S2")]);
    expect(buildHand(equal).countCard(equal[1])).toBe(2);
});
