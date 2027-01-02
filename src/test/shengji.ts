/**
 * Helpers shared by the Shengji tests: deterministic game setup, hand-crafted positions,
 * and a full-round simulator that plays random but legal moves.
 */
import { vi } from "vitest";

import RNG from "/src/entities/rng";
import { Deck, Hand, cardKey } from "/src/shengji/core/entities";
import type { Card, Rank, Suit } from "/src/shengji/core/entities";
import { Game, newGame } from "/src/shengji/core/game";
import type { GameState } from "/src/shengji/core/game";
import { handToCards } from "/src/shengji/core/convert";
import { legalMoves, moveKey } from "/src/shengji/advisor/moves";

export const card = (suit: Suit, rank: number): Card => ({ suit, rank: rank as Rank });

export const S = (rank: number): Card => card("spades", rank);
export const H = (rank: number): Card => card("hearts", rank);
export const D = (rank: number): Card => card("diamonds", rank);
export const C = (rank: number): Card => card("clubs", rank);
export const SJ: Card = card("jokers", 1);
export const BJ: Card = card("jokers", 2);

export function playerNames(count: number): string[] {
    return Array.from({ length: count }, (_, i) => `p${String(i)}`);
}

/** Make every `Math.random` call (used by Deck.shuffle) deterministic. */
export function seedRandom(seed: number): void {
    const rng = new RNG(seed);
    vi.spyOn(Math, "random").mockImplementation(() => rng.next());
}

export interface Table {
    game: Game;
    players: string[];
    state: GameState;
}

/** A freshly initialised game with everyone seated and nothing drawn. */
export function newTable(count = 4, decks?: number): Table {
    const players = playerNames(count);
    const game = newGame(players, players.map((p) => p.toUpperCase()), decks);
    if (!game) {throw new Error(`no game for ${String(count)} players`);}
    return { game, players, state: game.getState() };
}

/** Draw every card, then let the dealer keep the kitty untouched. */
export function dealAndSkipKitty(table: Table): void {
    table.game.speedDraw();
    const dealer = table.players[table.state.dealer];
    table.game.exchangeKitty(dealer, [], []);
}

/**
 * A game in the middle of play, built by hand: `hands` maps player name to the cards still
 * held, and `overrides` is merged into the state. Nobody is drawing and the kitty is closed.
 */
export function craft(options: {
    players?: number;
    hands: Record<string, Card[]>;
    kitty?: Card[];
    overrides?: Partial<GameState>;
}): Table {
    const { players, state } = newTable(options.players);
    Object.assign(state, { draw: false, exchangingKitty: false, trump: { suit: "spades", rank: 2 } }, options.overrides);

    const hands = new Map<string, Hand>(players.map((p) => [p, new Hand(options.hands[p])]));
    const game = new Game(state, hands, new Deck(0, 1), options.kitty ?? []);
    return { game, players, state };
}

export interface RoundLog {
    plays: number;
    rejected: number;
    trickPoints: number[];
    /** every card put down this round, in order */
    played: Card[];
}

/** Play random legal moves until the round counter moves on (or `limit` plays pass). */
export function playRound(table: Table, rng: RNG, limit = Infinity): RoundLog {
    const { game, players, state } = table;
    const startRound = state.round;
    const log: RoundLog = { plays: 0, rejected: 0, trickPoints: [], played: [] };

    while (state.round === startRound && !state.over && log.plays < limit) {
        const player = players[state.turn];
        const hand = game.getHand(player);
        if (!hand) {throw new Error(`no hand for ${player}`);}

        const cards = handToCards(hand, state.trump);
        const leading = state.turn === state.leader;
        const leadPlay = state.info.get(players[state.leader])?.play;
        const moves = legalMoves(cards, leading ? null : (leadPlay?.cards ?? null), state.trump);
        if (moves.length === 0) {
            log.rejected++;
            break;
        }

        const pointsBefore = state.points;
        const move = rng.pick(moves);
        if (!game.tryPlay(player, { cards: move, suit: null })) {
            log.rejected++;
            break;
        }
        log.plays++;
        log.played.push(...move);
        log.trickPoints.push(state.points - pointsBefore);
    }

    return log;
}

export function cardsHeld(table: Table): Card[] {
    return table.players.flatMap((p) => {
        const hand = table.game.getHand(p);
        return hand ? handToCards(hand, null) : [];
    });
}

export function tally(cards: readonly Card[]): Map<string, number> {
    const counts = new Map<string, number>();
    for (const c of cards) {counts.set(cardKey(c), (counts.get(cardKey(c)) ?? 0) + 1);}
    return counts;
}

/** Every distinct way to pick `size` cards from the hand. */
export function subsets(hand: Card[], size: number): Card[][] {
    const found = new Map<string, Card[]>();
    const pick = (start: number, chosen: Card[]): void => {
        if (chosen.length === size) {
            found.set(moveKey(chosen), chosen);
            return;
        }
        for (let i = start; i < hand.length; i++) {pick(i + 1, [...chosen, hand[i]]);}
    };
    pick(0, []);
    return [...found.values()];
}
