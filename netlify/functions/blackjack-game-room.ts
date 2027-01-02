import { MIN_BET } from '../../src/blackjack/core/rules';
import dotenv from 'dotenv';

dotenv.config();

import crypto from "node:crypto";

import { sign, verify } from "./create-session";
import type { Identity } from "../../src/utils/verify";

import { and, desc, eq, exists, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/neon-http";
import { neon } from "@neondatabase/serverless";
import { games, players } from "../../db/schema";

import * as BJGame from "../../src/blackjack/core/game";
import { ALL_CARDS } from "../../src/entities/card";
import type { Card } from "../../src/entities/card";

import { errorJSON, errorMessage, successJSON } from './data/json.ts';

const db = drizzle(neon(process.env.NEON_DATABASE_URL ?? ""));

type GameRow = typeof games.$inferSelect;

// A hand is stored as its seed and card counts, and its deck is shuffled again for every request.
// The order depends on the server's secret as well: with the seed alone to go by, a player could
// try every seed in the browser until one fits the cards on the table, and read the hidden ones.
export function shuffledDeck(seed: number): Card[] {
    const cards = ALL_CARDS.filter(card => card.suit !== "jokers");
    for (let i = cards.length - 1; i > 0; i--) {
        // the prefix keeps this apart from the signature of any client id
        const random = parseInt(sign(`blackjack-deck:${String(seed)}:${String(i)}`).slice(0, 8), 16);
        const j = random % (i + 1);
        [cards[i], cards[j]] = [cards[j], cards[i]];
    }
    return cards;
}

const toGame = (row: GameRow): BJGame.Game => new BJGame.Game(row, shuffledDeck(row.deck_seed));

export default async function handler(request: Request): Promise<Response> {

    try {

        // get action data

        const body = JSON.parse((await request.text()) || "{}");

        const identity : Identity | null = body?.identity || null;
        if (!identity) {return errorJSON("Missing identity", 400);}
        const identityClientId : string = String(identity.clientId || "").trim();
        if (!identityClientId) {return errorJSON("Missing clientId", 400);}
        const clientId : number = Number(identityClientId);
        const signature : string = String(identity.signature || "").trim();

        const action : string = String(body.action || "").trim();
        const roomId : number = Number(body.roomId || 0);

        if (!Number.isInteger(clientId) || clientId <= 0) {return errorJSON("Invalid clientId");}
        if (!signature || !verify(identityClientId, signature)) {return errorJSON("Invalid signature", 403);}

        // Note: verification of signature ensures this is a valid identity from our system
        // We don't need additional validation since only our server can create valid signatures 
        // for IDs (create-session.ts), ensuring proper session security

        async function getMoney() {
            const rows = await db.select({ money: players.money }).from(players).where(eq(players.id, clientId)).limit(1);
            return rows.length > 0 ? rows[0].money : null;
        }

        if (action === "money") {
            return successJSON({ money: await getMoney() });
        }

        const REFILL_AMOUNT : number = 1000; // amount to refill when action is "refill"

        if (action === "refill") {
            const credited = await db.update(players)
                .set({ money: sql`${players.money} + ${REFILL_AMOUNT}` })
                .where(eq(players.id, clientId))
                .returning({ money: players.money });
            if (credited.length === 0) {return errorJSON("Player not found");} // no row to credit
            return successJSON(credited[0]);
        }

        // helper function to get the hand named in the request
        async function getGame() {
            if (!Number.isInteger(roomId) || roomId <= 0) {return errorJSON("Game not found", 404);}

            const rows = await db.select().from(games).where(eq(games.id, roomId)).limit(1);
            if (rows.length === 0) {return errorJSON("Game not found", 404);}
            if (rows[0].player_id !== clientId) {return errorJSON("Invalid signature", 403);}
            return rows[0];
        }

        // Save a hand that has been played on, and pay for it if it is over. Both happen in one
        // statement, and only if the hand is still as it was loaded, so it can never be paid twice.
        // Returns the new balance, or null if the hand has changed.
        async function saveGame(loaded: GameRow, game: BJGame.Game) : Promise<number | null> {

            const over : boolean = game.checkOver();

            // a tie is a push: the bet is returned, so the balance does not move
            const winnings = { player: loaded.bet_amount, dealer: -loaded.bet_amount, tie: 0 };
            const change : number = over ? winnings[game.checkWinner()] : 0;

            const saved = db.$with("saved").as(db
                .update(games)
                .set({ ...game.getGameData(), settled: over })
                .where(and(
                    eq(games.id, loaded.id),
                    eq(games.settled, false),
                    eq(games.player_cards, loaded.player_cards),
                    eq(games.dealer_cards, loaded.dealer_cards),
                ))
                .returning({ id: games.id }));

            const paid = await db.with(saved)
                .update(players)
                .set({ money: sql`${players.money} + ${change}` })
                .where(and(eq(players.id, clientId), exists(db.select().from(saved))))
                .returning({ money: players.money });

            return paid.length > 0 ? paid[0].money : null;
        }

        function retJSON(id: number, game: BJGame.Game, money: number | null) {
            return successJSON({
                id,
                money,
                player_cards: game.getPlayerHand(),
                dealer_cards: game.getDealerHand(),
                over: game.checkOver(),
                status: game.checkWinner(),
            });
        }

        if (action === "start") { // ACTION: START GAME

            const bet : number = Number(body.payload?.bet_amount);

            if (isNaN(bet) || bet < MIN_BET) {return errorJSON("Invalid bet amount");}

            const isOpen = and(eq(games.player_id, clientId), eq(games.settled, false));

            // One hand at a time: an unfinished hand is never charged, so letting a player start
            // another would let them walk away from a bad deal for free. Locking the player first
            // makes a second start wait, and the insert then sees the hand the first one saved.
            const [owner, inserted, open] = await db.batch([
                db.select({ money: players.money }).from(players).where(eq(players.id, clientId)).for("update"),
                db.execute<{ id: number }>(sql`
                    insert into games (player_id, bet_amount, player_cards, dealer_cards, deck_seed, settled)
                    select id, ${bet}, 2, 1, ${crypto.randomInt(2 ** 31)}, false from ${players}
                    where id = ${clientId} and money >= ${bet}
                    and not exists (select 1 from ${games} where ${isOpen})
                    returning *
                `),
                db.select().from(games).where(isOpen),
            ]);

            if (inserted.rows.length === 0) {
                return open.length > 0 ? errorJSON("Finish your current hand first", 409) : errorJSON("Invalid bet amount");
            }

            return retJSON(open[0].id, toGame(open[0]), owner[0].money);
        }

        if (action === "load") { // ACTION: LOAD GAME: the open hand, otherwise the newest

            const rows = await db
                .select({ hand: games, money: players.money })
                .from(games)
                .innerJoin(players, eq(players.id, games.player_id))
                .where(eq(games.player_id, clientId))
                .orderBy(games.settled, desc(games.id))
                .limit(1);
            if (rows.length === 0) {return errorJSON("No games found for this player");}

            const [{ hand, money }] = rows;
            return retJSON(hand.id, toGame(hand), money);
        }

        if (action === "hit" || action === "stand") { // ACTION: HIT OR STAND

            const [loaded, money] = await Promise.all([getGame(), getMoney()]);
            if (loaded instanceof Response) {return loaded;}

            const game : BJGame.Game = toGame(loaded);
            const played : boolean = action === "hit" ? game.playerHit() : game.playerStand();
            if (!played) {return errorJSON(`Player ${action} failed`);}
            if (money === null) {return errorJSON("Player not found");}

            const balance = await saveGame(loaded, game);
            if (balance === null) {return errorJSON("The hand has changed", 409);}
            return retJSON(loaded.id, game, balance);
        }

        return errorJSON(`blackjack-game-room: Invalid action ${action}`, 400);

    } catch (error) {
        return errorJSON(`blackjack-game-room: Internal server error ${errorMessage(error)}`, 500);
    }
}
