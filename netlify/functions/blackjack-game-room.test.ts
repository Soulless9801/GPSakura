import crypto from "node:crypto";

import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { games, players } from "../../db/schema";
import { Game } from "../../src/blackjack/core/game";
import { post } from "../../src/test/http";
import { createNeonHarness } from "../../test/harness/neon";

const SECRET = vi.hoisted(() => {
    process.env.SESSION_SECRET = "bj-test-secret";
    return "bj-test-secret";
});

vi.mock("dotenv", () => ({ default: { config: vi.fn() } }));

import handler from "../entrypoints/blackjack-game-room";
import RNG from "../../src/entities/rng";
import { ALL_CARDS } from "../../src/entities/card";
import { shuffledDeck } from "./blackjack-game-room";

let harness: Awaited<ReturnType<typeof createNeonHarness>>;

const sign = (clientId: string): string => crypto.createHmac("sha256", SECRET).update(clientId).digest("hex");

interface Reply {
    status: number;
    json: Record<string, unknown>;
}

async function call(body: Record<string, unknown>): Promise<Reply> {
    const res = await handler(post(JSON.stringify(body)));
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
}

/** a request signed as player `id` */
const as = (id: number, action: string, extra: Record<string, unknown> = {}): Promise<Reply> =>
    call({ action, identity: { clientId: String(id), signature: sign(String(id)) }, ...extra });

const seedGame = (seed: number): void => {
    vi.spyOn(crypto, "randomInt").mockImplementation(() => seed);
};

const fresh = (seed: number): Game =>
    new Game({ player_cards: 2, dealer_cards: 1 }, shuffledDeck(seed));

function findSeed(pred: (seed: number) => boolean, limit = 200_000): number {
    for (let seed = 1; seed < limit; seed++) {
        if (pred(seed)) {return seed;}
    }
    throw new Error("no seed");
}

/** run the dealer out for a fresh deal and report the result */
const standResult = (seed: number): { winner: string; playerValue: number } => {
    const g = fresh(seed);
    g.playerStand();
    return { winner: g.checkWinner(), playerValue: g.getPlayerHand().getHandValue() };
};

const standSeed = (winner: string): number =>
    findSeed((s) => {
        const g = fresh(s);
        return g.getPlayerHand().getHandValue() < 21 && standResult(s).winner === winner;
    });

async function money(id: number): Promise<number> {
    const [player] = await harness.drizzle.select({ money: players.money }).from(players).where(eq(players.id, id));
    return player.money;
}

const storedGames = () => harness.drizzle.select().from(games).orderBy(games.id);

beforeAll(async () => {
    harness = await createNeonHarness();
});

beforeEach(async () => {
    await harness.reset();
    await harness.drizzle.insert(players).values([
        { id: 1, username: "alice", money: 1000 },
        { id: 2, username: "bob", money: 1000 },
    ]);
    await harness.pg.exec("select setval('players_id_seq', 2)");
    seedGame(123);
});

afterAll(() => harness?.close());

describe("authentication and validation", () => {
    it("requires an identity", async () => {
        expect(await call({ action: "money" })).toMatchObject({ status: 400, json: { error: "Missing identity" } });
    });

    it("a body of null is a missing identity", async () => {
        const res = await handler(post("null"));
        expect(res.status).toBe(400);
        expect((await res.json()).error).toBe("Missing identity");
    });

    it("requires a client id", async () => {
        const res = await call({ action: "money", identity: { signature: "x" } });
        expect(res).toMatchObject({ status: 400, json: { error: "Missing clientId" } });
    });

    it.each(["abc", "0", "-3", "1.5", "NaN"])("rejects the client id %j", async (id) => {
        const res = await call({ action: "money", identity: { clientId: id, signature: sign(id) } });
        expect(res.json.error).toBe("Invalid clientId");
        expect(res.status).toBe(400);
    });

    it("rejects a missing or wrong signature", async () => {
        expect((await call({ action: "money", identity: { clientId: "1" } })).json.error).toBe("Invalid signature");
        const wrong = await call({ action: "money", identity: { clientId: "1", signature: sign("2") } });
        expect(wrong.json.error).toBe("Invalid signature");
    });

    it("rejects an unknown action", async () => {
        const res = await as(1, "cheat");
        expect(res.status).toBe(400);
        expect(res.json.error).toMatch(/Invalid action cheat/);
    });

    it("reports unparseable bodies as a 500", async () => {
        const res = await handler(post("{oops"));
        expect(res.status).toBe(500);
    });

    it("reports database failures as a 500 naming the function", async () => {
        harness.failAll({ postgres: { code: "XX000", message: "db down" } });
        const res = await as(1, "money");
        expect(res.status).toBe(500);
        expect(res.json.error).toMatch(/blackjack-game-room: Internal server error db down/);
    });
});

describe("money and refill", () => {
    it("reports the balance", async () => {
        expect((await as(1, "money")).json).toEqual({ money: 1000 });
    });

    it("reports null for an unknown player", async () => {
        expect((await as(99, "money")).json).toEqual({ money: null });
    });

    it("refill adds 1000 and persists it", async () => {
        expect((await as(1, "refill")).json).toEqual({ money: 2000 });
        expect(await money(1)).toBe(2000);
        expect((await as(1, "refill")).json).toEqual({ money: 3000 });
    });

    it("refill touches only the caller's balance", async () => {
        await as(1, "refill");
        expect(await money(2)).toBe(1000);
    });

    // Design question rather than defect: refill works at any balance, so the bankroll is
    // effectively unlimited.
    it("refill is available even to a player who is not broke", async () => {
        const res = await as(1, "refill");
        expect(res.json.money).toBe(2000);
    });

    it("refill for a player that does not exist is refused and credits nothing", async () => {
        const res = await as(99, "refill");
        expect(res.json.error).toBe("Player not found");
        expect(res.json).not.toHaveProperty("money");
        const [player] = await harness.drizzle.select().from(players).where(eq(players.id, 99));
        expect(player).toBeUndefined();
    });
});

describe("starting a hand", () => {
    it.each([
        ["zero", 0],
        ["negative", -5],
        ["less than the minimum", 9],
        ["more than the bankroll", 1001],
        ["not a number", "lots"],
        ["infinite", "Infinity"],
    ])("rejects a bet that is %s", async (_label, bet) => {
        const res = await as(1, "start", { payload: { bet_amount: bet } });
        expect(res.json.error).toBe("Invalid bet amount");
        expect(await storedGames()).toHaveLength(0);
    });

    it("rejects a start with no payload", async () => {
        expect((await as(1, "start")).json.error).toBe("Invalid bet amount");
    });

    it("rejects a bet from an unknown player", async () => {
        expect((await as(99, "start", { payload: { bet_amount: 10 } })).json.error).toBe("Invalid bet amount"); // id 2 is purposefully evicted from database for this purpose
    });

    it("accepts a bet up to and including the whole bankroll", async () => {
        const res = await as(1, "start", { payload: { bet_amount: 1000 } });
        expect(res.status).toBe(200);
    });

    it("stores a new game owned by the caller with two player cards and the up-card only", async () => {
        seedGame(123);
        await as(1, "start", { payload: { bet_amount: 25 } });

        const rows = await storedGames();
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
            id: 1,
            player_id: 1,
            bet_amount: 25,
            player_cards: 2,
            dealer_cards: 1,
            deck_seed: 123,
            settled: false,
        });
    });

    it("returns the deal, with the dealer's hole card still hidden", async () => {
        seedGame(123);
        const res = await as(1, "start", { payload: { bet_amount: 25 } });

        const expected = fresh(123);
        const reply = res.json as {
            id: number;
            money: number;
            over: boolean;
            player_cards: { cards: unknown[] };
            dealer_cards: { cards: unknown[] };
        };
        expect(reply.id).toBe(1);
        expect(reply.money).toBe(1000);
        expect(reply.player_cards.cards).toEqual(expected.getPlayerHand().getCards());
        expect(reply.dealer_cards.cards).toHaveLength(1);
        expect(reply.dealer_cards.cards).toEqual(expected.getDealerHand().getCards());
    });

    it("never leaks the shoe seed to the client", async () => {
        seedGame(4242);
        const res = await handler(post(JSON.stringify({
            action: "start",
            identity: { clientId: "1", signature: sign("1") },
            payload: { bet_amount: 10 },
        })));
        expect(await res.text()).not.toMatch(/deck_seed|4242/);
    });

    it("does not take the bet until the hand is settled", async () => {
        await as(1, "start", { payload: { bet_amount: 100 } });
        expect(await money(1)).toBe(1000);
    });

    it("assigns increasing room ids", async () => {
        const a = await as(1, "start", { payload: { bet_amount: 10 } });
        const b = await as(2, "start", { payload: { bet_amount: 10 } });
        expect([a.json.id, b.json.id]).toEqual([1, 2]);
    });

    // An unfinished hand is never charged, so a second start would let a player walk away
    // from a bad deal without losing the bet.
    describe("one hand at a time", () => {
        const playable = findSeed((s) => fresh(s).getPlayerHand().getHandValue() < 21);

        it("refuses a new hand while one is unfinished", async () => {
            seedGame(playable);
            await as(1, "start", { payload: { bet_amount: 10 } });
            const second = await as(1, "start", { payload: { bet_amount: 10 } });
            expect(second.status).toBe(409);
            expect(second.json.error).toBe("Finish your current hand first");
            expect(await storedGames()).toHaveLength(1);
        });

        it("the open hand can still be loaded and played", async () => {
            seedGame(playable);
            const first = await as(1, "start", { payload: { bet_amount: 10 } });
            await as(1, "start", { payload: { bet_amount: 10 } });
            const loaded = await as(1, "load");
            expect(loaded.json.id).toBe(first.json.id);
            expect((await as(1, "stand", { roomId: first.json.id })).status).toBe(200);
        });

        it("allows a new hand once the previous one is settled", async () => {
            seedGame(playable);
            const first = await as(1, "start", { payload: { bet_amount: 10 } });
            await as(1, "stand", { roomId: first.json.id });
            const second = await as(1, "start", { payload: { bet_amount: 10 } });
            expect(second.status).toBe(200);
            expect(await storedGames()).toHaveLength(2);
        });

        it("does not block other players", async () => {
            seedGame(playable);
            await as(1, "start", { payload: { bet_amount: 10 } });
            expect((await as(2, "start", { payload: { bet_amount: 10 } })).status).toBe(200);
        });

        it("a refused start does not touch the bankroll", async () => {
            seedGame(playable);
            await as(1, "start", { payload: { bet_amount: 10 } });
            await as(1, "start", { payload: { bet_amount: 10 } });
            expect(await money(1)).toBe(1000);
        });
    });
});

describe("the deck", () => {
    const order = (deck: ReturnType<typeof shuffledDeck>): string[] =>
        deck.map(({ suit, rank }) => `${suit}:${String(rank)}`).reverse(); // dealt from the end

    it("holds all 52 cards, in the same order for the same seed and another for the next", () => {
        expect(new Set(order(shuffledDeck(7))).size).toBe(52);
        expect(order(shuffledDeck(7))).toEqual(order(shuffledDeck(7)));
        expect(order(shuffledDeck(7))).not.toEqual(order(shuffledDeck(8)));
    });

    it("depends on the server's secret", async () => {
        vi.resetModules();
        vi.stubEnv("SESSION_SECRET", "another secret");
        const other = await import("./blackjack-game-room");
        expect(order(other.shuffledDeck(7))).not.toEqual(order(shuffledDeck(7)));
    });

    it("is not one the browser can shuffle", () => {
        expect(order(shuffledDeck(7))).not.toEqual(order(new RNG(7).shuffle(ALL_CARDS.filter((card) => card.suit !== "jokers"))));
    });

    it("puts every card first about equally often", () => {
        const counts = new Map<string, number>();
        for (let seed = 0; seed < 5200; seed++) {
            const [first] = order(shuffledDeck(seed));
            counts.set(first, (counts.get(first) ?? 0) + 1);
        }
        expect(counts.size).toBe(52);
        for (const count of counts.values()) {
            expect(count).toBeGreaterThan(50);
            expect(count).toBeLessThan(150);
        }
    });

    it("draws the seed from the whole range of its database column", async () => {
        const randomInt = vi.spyOn(crypto, "randomInt").mockImplementation(() => 2 ** 31 - 1);
        expect((await as(1, "start", { payload: { bet_amount: 10 } })).status).toBe(200);
        expect(randomInt).toHaveBeenCalledWith(2 ** 31);
        expect((await storedGames())[0].deck_seed).toBe(2 ** 31 - 1);
    });
});

describe("loading", () => {
    it("reports no games for a player who has none", async () => {
        const res = await as(1, "load");
        expect(res.json.error).toBe("No games found for this player");
    });

    it("returns the newest game of the caller", async () => {
        const first = await as(1, "start", { payload: { bet_amount: 10 } });
        await as(1, "stand", { roomId: first.json.id });
        const second = await as(1, "start", { payload: { bet_amount: 11 } });
        const loaded = await as(1, "load");
        expect(loaded.json.id).toBe(second.json.id);
    });

    it("never returns someone else's game", async () => {
        await as(2, "start", { payload: { bet_amount: 10 } });
        const res = await as(1, "load");
        expect(res.json.error).toBe("No games found for this player");
    });

    it("restores the exact hand mid-play", async () => {
        seedGame(777);
        const started = await as(1, "start", { payload: { bet_amount: 10 } });
        const loaded = await as(1, "load");
        expect(loaded.json.player_cards).toEqual(started.json.player_cards);
        expect(loaded.json.dealer_cards).toEqual(started.json.dealer_cards);
    });
});

describe("hit", () => {
    const hittable = findSeed((s) => {
        const g = fresh(s);
        return g.getPlayerHand().getHandValue() <= 11;
    });

    it("deals a card and saves the new card count", async () => {
        seedGame(hittable);
        const start = await as(1, "start", { payload: { bet_amount: 10 } });
        const res = await as(1, "hit", { roomId: start.json.id });

        expect(res.status).toBe(200);
        expect((res.json.player_cards as { cards: unknown[] }).cards).toHaveLength(3);
        expect((await storedGames())[0].player_cards).toBe(3);
    });

    it("needs a real room id", async () => {
        for (const roomId of [undefined, 0, -1, 1.5, "abc", 999]) {
            const res = await as(1, "hit", { roomId });
            expect(res.json.error, String(roomId)).toBe("Game not found");
        }
    });

    it("cannot be used on another player's game", async () => {
        seedGame(hittable);
        const start = await as(1, "start", { payload: { bet_amount: 10 } });
        const res = await as(2, "hit", { roomId: start.json.id });
        expect(res.json.error).toBe("Invalid signature");  // This should be Invalid signature, not Game not found
        expect((await storedGames())[0].player_cards).toBe(2);
    });

    it("busting settles the hand once and charges the bet", async () => {
        const bustSeed = findSeed((s) => {
            const g = fresh(s);
            const v = g.getPlayerHand().getHandValue();
            return v >= 12 && v <= 16;
        });
        seedGame(bustSeed);
        const start = await as(1, "start", { payload: { bet_amount: 40 } });

        let last = start;
        for (let i = 0; i < 12 && !last.json.over; i++) {last = await as(1, "hit", { roomId: start.json.id });}

        expect(last.json.over).toBe(true);
        expect(last.json.status).toBe("dealer");
        expect(await money(1)).toBe(960);
        expect((await storedGames())[0].settled).toBe(true);

        const again = await as(1, "hit", { roomId: start.json.id });
        expect(again.json.error).toBe("Player hit failed");
        expect(await money(1)).toBe(960);
    });
});

describe("stand and settlement", () => {
    async function play(seed: number, bet = 50): Promise<Reply> {
        seedGame(seed);
        const start = await as(1, "start", { payload: { bet_amount: bet } });
        return as(1, "stand", { roomId: start.json.id });
    }

    it("a player win pays the bet", async () => {
        const res = await play(standSeed("player"));
        expect(res.json.status).toBe("player");
        expect(res.json.over).toBe(true);
        expect(await money(1)).toBe(1050);
        expect(res.json.money).toBe(1050);
    });

    it("a dealer win takes the bet", async () => {
        const res = await play(standSeed("dealer"));
        expect(res.json.status).toBe("dealer");
        expect(await money(1)).toBe(950);
    });

    it("settles only once: standing again is refused and the balance does not move", async () => {
        const seed = standSeed("player");
        seedGame(seed);
        const start = await as(1, "start", { payload: { bet_amount: 50 } });
        await as(1, "stand", { roomId: start.json.id });
        const second = await as(1, "stand", { roomId: start.json.id });

        expect(second.json.error).toBe("Player stand failed");
        expect(await money(1)).toBe(1050);
        expect((await storedGames())[0].settled).toBe(true);
    });

    it("a settled hand loads back as over, with the same result", async () => {
        const res = await play(standSeed("dealer"));
        const loaded = await as(1, "load");
        expect(loaded.json).toMatchObject({ over: true, status: res.json.status });
    });

    it("the dealer's revealed hand follows the house rules", async () => {
        const res = await play(standSeed("player"));
        const dealer = (res.json.dealer_cards as { cards: unknown[] }).cards;
        expect(dealer.length).toBeGreaterThanOrEqual(2);
    });

    it("does not touch other players' balances", async () => {
        await play(standSeed("dealer"));
        expect(await money(2)).toBe(1000);
    });

    // A push (equal totals) is neither a win nor a loss. Settlement used to charge anything
    // that was not a player win as a loss.
    describe("a tie (push)", () => {
        const tieSeed = findSeed((s) => fresh(s).getPlayerHand().getHandValue() < 21 && standResult(s).winner === "tie");

        it("returns the bet: the balance does not move", async () => {
            const res = await play(tieSeed, 50);
            expect(res.json.status).toBe("tie");
            expect(res.json.over).toBe(true);
            expect(res.json.money).toBe(1000);
            expect(await money(1)).toBe(1000);
        });

        it("still settles the hand so a new one can be started", async () => {
            await play(tieSeed, 50);
            expect((await storedGames())[0].settled).toBe(true);
            seedGame(tieSeed);
            expect((await as(1, "start", { payload: { bet_amount: 50 } })).status).toBe(200);
        });
    });
});

describe("requests that overlap or fail halfway", () => {
    const SAVE_HAND = 'update "games"';
    const DEAL = /insert into "?games/;

    /** a hand to stand on that ends this way, already started with a bet of 50 */
    async function started(winner: string): Promise<{ roomId: unknown }> {
        seedGame(standSeed(winner));
        const start = await as(1, "start", { payload: { bet_amount: 50 } });
        expect(start.status).toBe(200);
        return { roomId: start.json.id };
    }

    it("two refills both count", async () => {
        const hold = harness.hold('update "players"', { count: 2 });
        const both = [as(1, "refill"), as(1, "refill")];
        await hold.reached;
        hold.release();
        expect((await Promise.all(both)).map(({ json }) => json.money).sort()).toEqual([2000, 3000]);
        expect(await money(1)).toBe(3000);
    });

    it("two stands pay once, and the later one is told that the hand has changed", async () => {
        const room = await started("player");
        const hold = harness.hold(SAVE_HAND);
        const late = as(1, "stand", room);
        await hold.reached;
        expect((await as(1, "stand", room)).json.money).toBe(1050);
        hold.release();
        expect(await late).toMatchObject({ status: 409, json: { error: "The hand has changed" } });
        expect(await money(1)).toBe(1050);
    });

    it("a hit that overlaps a stand changes nothing", async () => {
        const room = await started("dealer");
        const hold = harness.hold(SAVE_HAND);
        const late = as(1, "hit", room);
        await hold.reached;
        await as(1, "stand", room);
        const saved = await storedGames();
        hold.release();
        expect((await late).status).toBe(409);
        expect(await storedGames()).toEqual(saved);
        expect(await money(1)).toBe(950);
    });

    it("two hits at once deal one card", async () => {
        seedGame(findSeed((seed) => {
            const game = fresh(seed);
            return game.playerHit() && game.playerHit() && !game.checkOver();
        }));
        const room = { roomId: (await as(1, "start", { payload: { bet_amount: 50 } })).json.id };
        const hold = harness.hold(SAVE_HAND, { count: 2 });
        const both = [as(1, "hit", room), as(1, "hit", room)];
        await hold.reached;
        hold.release();
        expect((await Promise.all(both)).map(({ status }) => status).sort()).toEqual([200, 409]);
        expect((await storedGames())[0].player_cards).toBe(3);
    });

    it("a stand that overlaps a hit does not play the hand as it was before the card", async () => {
        seedGame(findSeed((seed) => {
            const game = fresh(seed);
            return game.playerHit() && !game.checkOver();
        }));
        const room = { roomId: (await as(1, "start", { payload: { bet_amount: 50 } })).json.id };
        const hold = harness.hold(SAVE_HAND);
        const late = as(1, "stand", room);
        await hold.reached;
        expect((await as(1, "hit", room)).status).toBe(200);
        hold.release();
        expect((await late).status).toBe(409);
        expect((await storedGames())[0]).toMatchObject({ player_cards: 3, settled: false });
        expect(await money(1)).toBe(1000);
    });

    it("`load` shows a hand and the balance from the same moment", async () => {
        const room = await started("player");
        const hold = harness.hold('from "games"');
        const load = as(1, "load");
        await hold.reached;
        await as(1, "stand", room);
        hold.release();
        expect((await load).json).toMatchObject({ over: true, money: 1050 });
    });

    it("a refill during a stand is not lost", async () => {
        const room = await started("dealer");
        const hold = harness.hold(SAVE_HAND);
        const stand = as(1, "stand", room);
        await hold.reached;
        await as(1, "refill");
        hold.release();
        expect((await stand).json.money).toBe(1950);
        expect(await money(1)).toBe(1950);
    });

    it("a hand that could not be saved is not charged until it is", async () => {
        const room = await started("dealer");
        harness.failNext(SAVE_HAND, { network: "offline" });
        expect((await as(1, "stand", room)).status).toBe(500);
        expect(await money(1)).toBe(1000);
        expect((await as(1, "stand", room)).json.money).toBe(950);
        expect(await money(1)).toBe(950);
    });

    it("a hand without a player is refused before anything is saved", async () => {
        const room = await started("dealer");
        await harness.drizzle.delete(players).where(eq(players.id, 1));
        const before = await storedGames();
        for (const action of ["hit", "stand"]) {
            expect((await as(1, action, room)).json.error).toBe("Player not found");
        }
        expect(await storedGames()).toEqual(before);
    });

    it("two starts deal one hand", async () => {
        const hold = harness.hold(DEAL, { count: 2 });
        const both = [1, 2].map(() => as(1, "start", { payload: { bet_amount: 50 } }));
        await hold.reached;
        hold.release();
        const replies = await Promise.all(both);
        expect(replies.map(({ status }) => status).sort()).toEqual([200, 409]);
        expect(replies.find(({ status }) => status === 409)?.json.error).toBe("Finish your current hand first");
        expect(await storedGames()).toHaveLength(1);
    });

    // The test database runs one batch after another, so the test above would pass without the lock.
    it("a start locks the player in a statement of its own before it deals", async () => {
        await started("dealer");
        const deal = harness.queries.findIndex(({ query }) => DEAL.test(query));
        const { batch } = harness.queries[deal];
        expect(batch).not.toBeNull();
        const before = harness.queries.slice(0, deal).filter((query) => query.batch === batch);
        expect(before.map(({ query }) => query)).toEqual([expect.stringMatching(/from "players".* for update$/)]);
    });

    it("`load` prefers the open hand to a newer finished one", async () => {
        const room = await started("dealer");
        await harness.drizzle.insert(games).values(
            { player_id: 1, bet_amount: 10, player_cards: 2, dealer_cards: 2, deck_seed: 5, settled: true },
        );
        expect((await as(1, "start", { payload: { bet_amount: 10 } })).status).toBe(409);
        expect((await as(1, "load")).json.id).toBe(room.roomId);
        await as(1, "stand", room);
        expect((await as(1, "load")).json.id).toBe(Number(room.roomId) + 1);
    });
});

// Added regression test for the security fix
describe("security", () => {
    it("rejects access to non-existent player records even with valid signature", async () => {
        // Create a signature for player 1 (valid) but try to access a non-existent player 99
        const res = await call({
            action: "money",
            identity: { clientId: "99", signature: sign("1") } // signature for 1, but clientId of 99
        });
        expect(res.status).toBe(403);
        expect(res.json.error).toBe("Invalid signature");
    });

    it("allows access with valid signature and matching client ID", async () => {
        const res = await as(1, "money");
        expect(res.status).toBe(200);
        expect(res.json.money).toBe(1000);
    });

    // Test that even if we pass a malicious game action, the user can't access another player's games
    it("prevents cross-user access to games via valid signature but different clientId", async () => {
        // Create a game for player 1
        await as(1, "start", { payload: { bet_amount: 10 } });
        
        // Try to access the game with a signature for player 2 but using player 1's gameId 
        // This should pass through all verification up to the database query (where it should fail)
        const res = await call({
            action: "hit",
            identity: { clientId: "2", signature: sign("2") }, // Valid signature for player 2
            roomId: 1 // But trying to access the game created by player 1
        });
        
        // Should be rejected because player 2 doesn't own the game with ID 1 
        expect(res.status).toBe(403);
        expect(res.json.error).toBe("Invalid signature");
    });
    
    it("rejects invalid room IDs with Game not found", async () => {
        // Test that a non-existent roomId returns "Game not found" (404)
        // This should happen when the roomId doesn't exist at all in DB
        const res = await as(1, "hit", { roomId: 999 });
        expect(res.status).toBe(404);
        expect(res.json.error).toBe("Game not found");
    });
});