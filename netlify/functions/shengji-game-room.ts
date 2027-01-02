import dotenv from 'dotenv';

dotenv.config();

import Ably from 'ably';
import { Redis } from '@upstash/redis';

import { verify } from "./create-session";
import type { Identity } from "../../src/utils/verify";

import * as SJGame from '../../src/shengji/core/game.ts';
import type * as SJCore from '../../src/shengji/core/entities.ts';

import { errorJSON, successJSON } from './data/json.ts';
import { parseJsonField, toCards, toPlay, toTrump, toUsername } from './data/guards.ts';
import { deserialize, serialize } from '../../src/utils/serial.ts';
import { onePerPlayer } from '../../src/shengji/server/presence.ts';

function getAbly() {
    return new Ably.Rest({ 
        key: process.env.ABLY_API_KEY_SERVER
    });
}

interface PublishData {
    [key: string]: string | number | boolean | object | null;
}

// Tell every page about a game that has just been saved. The save stands even if this fails twice,
// so the caller must not see an error; the other pages catch up at the next update.
async function publish(channel: Ably.Channel, data: PublishData) {
    //TODO: do something with timestamp
    const send = async () => channel.publish("state_change", { timestamp: Date.now(), ...data });
    await send().catch(send).catch(() => undefined);
}

let redisClient: Redis | null = null;

function getRedis() {
    if (redisClient) {return redisClient;}
    redisClient = Redis.fromEnv();
    return redisClient;
}

async function rateLimit(redis: Redis, key: string, limit: number, windowSeconds: number) {
    // Increment + expiry must be atomic: a failed separate EXPIRE could otherwise
    // leave a permanent lockout. Also repair legacy counters with a missing TTL.
    const count = await redis.eval<[number], number>(`
        local count = redis.call('INCR', KEYS[1])
        if count == 1 or redis.call('TTL', KEYS[1]) < 0 then
            redis.call('EXPIRE', KEYS[1], ARGV[1])
        end
        return count
    `, [key], [windowSeconds]);
    return count <= limit;
}

const GAME_KEY_PREFIX = "game:";

// the rules work for any number of players; this is what a room seats
const MAX_PLAYERS = 8;

// The speed-draw shortcuts deal the whole hand at once, skipping the drawing and declaring
// phase. They exist to make testing quick and must never run in production: only `netlify dev`
// (which sets NETLIFY_DEV / CONTEXT=dev) enables them.
function speedDrawEnabled(): boolean {
    return process.env.NETLIFY_DEV === "true" || process.env.CONTEXT === "dev";
}

// What a room holds once its game has ended: the next game counts on from this revision, so that
// a page can tell every state of the new game from a late one of the old.
interface EndedGame {
    revision: number;
}

interface Room {
    stored: string | null; // exactly what is saved, null if the room never had a game
    game: SJGame.Game | null;
    revision?: number; // of the game, or of the one that ended
}

async function loadRoom(redis: Redis, roomId: string): Promise<Room> {
    const res = await redis.get(GAME_KEY_PREFIX + roomId);
    if (res === null) {return { stored: null, game: null };}
    const stored = typeof res === "string" ? res : JSON.stringify(res);
    const game = SJGame.Game.deserializeGame(stored);
    return { stored, game, revision: game ? game.getState().revision : deserialize<Partial<EndedGame>>(stored).revision };
}

// how often to try an action whose game was changed by someone else in the meantime
const SAVE_ATTEMPTS = 5;

/** The game has changed since it was loaded: load it and run the action again. */
class TryAgain extends Error {}

// Save over `loaded` (null: nothing yet) only if that is still what is stored. Checking and saving
// must be one step, or two actions at once could both pass the check and lose one. Finding `next`
// itself there also counts as saved: the Redis client resends a request whose reply was lost.
async function saveRoom(redis: Redis, roomId: string, loaded: string | null, next: string) {
    const saved = await redis.eval<[string, string], number>(`
        local stored = redis.call('GET', KEYS[1]) or ''
        if stored ~= ARGV[1] and stored ~= ARGV[2] then
            return 0
        end
        redis.call('SET', KEYS[1], ARGV[2])
        return 1
    `, [GAME_KEY_PREFIX + roomId], [loaded ?? "", next]);
    if (saved !== 1) {throw new TryAgain();}
}

// Netlify limits aggregate traffic per IP; these immediate, authenticated limits
// protect individual game actions. Read bursts occur during joins/state updates.
const RATE_LIMIT_RULES: Record<string, [number, number]> = {
    default: [1, 1],
    state: [5, 1],
    hand: [5, 1],
    kitty: [5, 1],
};

interface ActionRequest {
    redis: Redis;
    channel: Ably.Channel;
    room: Room;
    roomId: string;
    clientId: string;
    action: string;
    payload: PublishData;
}

// Carry out one action on the loaded game and save. Throws TryAgain if the game was changed in between.
async function runAction({ redis, channel, room, roomId, clientId, action, payload }: ActionRequest): Promise<Response> {

    const currentGame = room.game;
    const state = currentGame?.getState();

    const allowedWhenPaused = new Set(["state", "hand", "username", "connection", "end"]);
    const isRestart = action === "start" && state?.over;
    if (state?.paused && !allowedWhenPaused.has(action) && !isRestart) {return errorJSON("Game is paused", 423);}

    // `dealt`: the players whose hands this action has changed
    async function savePublish(game: SJGame.Game, dealt: string[] = []) {
        const state = game.getState();
        state.revision++;
        for (const player of dealt) {
            const info = state.info.get(player);
            if (info) {info.handRevision = state.revision;}
        }
        await saveRoom(redis, roomId, room.stored, game.serializeGame());
        await publish(channel, { game: serialize(state), revision: state.revision });
    }

    // the id and revision let a page ignore a hand that arrives late
    function handJSON(game: SJGame.Game) {
        const { id, revision } = game.getState();
        return successJSON({ hand: game.getHand(clientId), id, revision });
    }

    if (action === "connection") {
        const game = currentGame;
        if (!(game instanceof SJGame.Game)) {return errorJSON("Game not found");}

        const presence = await channel.presence.get();
        const players = game.getState().players;
        const missing = players.filter(player => !presence.items.some(item => item.clientId === player));

        const paused = missing.length > 0;
        if (game.getState().paused !== paused) {
            game.setPaused(paused);
            await savePublish(game);
            throw new TryAgain(); // somebody may have come or gone since presence was read
        }

        // nothing to change, if this is still the game: saving it over itself checks that
        await saveRoom(redis, roomId, room.stored, room.stored ?? "");
        return successJSON({});
    }

    if (action === "start") { // ACTION: START GAME
        
        const exist = currentGame;

        if ((exist instanceof SJGame.Game) && !exist.getState().over) {return errorJSON("Game already in progress");}

        const presence = await channel.presence.get();
        const items = onePerPlayer(presence.items);
        const a = items.filter(p => p.data?.team === 0);
        const b = items.filter(p => p.data?.team === 1);

        if (a.length !== b.length) {return errorJSON("Teams must be balanced");}

        const players : string[] = [];
        const users : string[] = [];

        for (let i = 0; i < Math.max(a.length, b.length); i++) {
            if (i < a.length) {
                players.push(a[i].clientId); 
                users.push(toUsername(a[i].data?.username) ?? "unknown");
            }
            if (i < b.length) {
                players.push(b[i].clientId); 
                users.push(toUsername(b[i].data?.username) ?? "unknown");
            }
        }

        const game : SJGame.Game = SJGame.baseGame();
        if (players.length > MAX_PLAYERS || !game.initializeGame(players, users)) {return errorJSON("Failed to initialize game");}
        if (room.revision !== undefined) {game.getState().revision = room.revision;}

        await savePublish(game);

        return successJSON({});
    }

    if (action === "username") { // ACTION: UPDATE USERNAME

        const username : string | null = toUsername(payload.username);
        if (!username) {return errorJSON("Missing username");}

        const game = currentGame;

        if (!(game instanceof SJGame.Game) || !game.changeUsername(clientId, username)) {return errorJSON("No game found");}

        await savePublish(game);

        return successJSON({});
    }

    if (action === "draw") { // ACTION: DRAW CARD

        const game = currentGame;
        if (!(game instanceof SJGame.Game)) {return errorJSON("Game not found");}
        
        if (!game.drawCard(clientId)) {return errorJSON("Failed to draw card");}

        await savePublish(game, [clientId]);

        return handJSON(game);
    }

    if (action === "speed_draw") { // DEVELOPMENT ONLY: SPEED DRAW (FOR TESTING)

        if (!speedDrawEnabled()) {return errorJSON("Speed draw is only available in development", 403);}

        const game = currentGame;
        if (!(game instanceof SJGame.Game)) {return errorJSON("Game not found");}
        if (!game.getState().players.includes(clientId)) {return errorJSON("Only players can speed draw", 403);}
        
        if (!game.speedDraw()) {return errorJSON("Failed to speed draw");}

        await savePublish(game, game.getState().players);

        return successJSON({});
    }

    if (action === "state") {// ACTION: GET GAME STATE

        if (room.revision === undefined) {return errorJSON("Game not found");}
        return successJSON({ game: currentGame?.getState() ?? null, revision: room.revision });
    }

    if (action === "hand") { // ACTION: GET HAND

        const game = currentGame;
        if (!(game instanceof SJGame.Game)) {return errorJSON("Game not found");}

        if (!game.getHand(clientId)) {return errorJSON("Failed to get hand");}

        return handJSON(game);
    }

    if (action === "trump") { // ACTION: CALL TRUMP
        
        const game = currentGame;
        if (!(game instanceof SJGame.Game)) {return errorJSON("Game not found");}

        const trump : SJCore.Trump | null = toTrump(parseJsonField(payload.trump));
        if (!trump || !game.callTrump(clientId, trump)) {return errorJSON("Invalid trump call");}

        await savePublish(game);

        return successJSON({});
    }

    if (action === "kitty") {

        const game = currentGame;
        if (!(game instanceof SJGame.Game)) {return errorJSON("Game not found");}

        const res : SJCore.Card[] | null = game.getKitty(clientId);

        if (!res) {return errorJSON("Not the dealer");}
        return successJSON({ kitty: res });
    }

    if (action === "exchange") {

        const game = currentGame;
        if (!(game instanceof SJGame.Game)) {return errorJSON("Game not found");}

        const give : SJCore.Card[] | null = toCards(parseJsonField(payload.give));
        const receive : SJCore.Card[] | null = toCards(parseJsonField(payload.receive));
        if (!give || !receive) {return errorJSON("Failed to exchange Kitty");}

        if (!game.exchangeKitty(clientId, give, receive)) {return errorJSON("Failed to exchange Kitty");}

        await savePublish(game, [clientId]);

        return handJSON(game);
    }

    if (action === "play") { // ACTION: PLAY CARDS

        const game = currentGame;
        if (!(game instanceof SJGame.Game)) {return errorJSON("Game not found");}

        const play : SJCore.Play | null = toPlay(parseJsonField(payload.play));
        if (!play || !game.tryPlay(clientId, play)) {return errorJSON("Invalid play");}

        await savePublish(game, [clientId]);

        return handJSON(game);
    }

    if (action === "throw") { // ACTION: THROW

        const game = currentGame;
        if (!(game instanceof SJGame.Game)) {return errorJSON("Game not found");}
        
        const play : SJCore.Play | null = toPlay(parseJsonField(payload.play));
        if (!play || !game.tryThrow(clientId, play)) {return errorJSON("Invalid throw");}

        await savePublish(game, [clientId]);

        return handJSON(game);
    }

    if (action === "end") { // ACTION: END GAME

        // return errorJSON("Ending game is disabled", 403);

        const game = currentGame;
        if (!(game instanceof SJGame.Game)) {return errorJSON("Game not found");}

        const players = game.getState().players;
        if (!players.includes(clientId)) {return errorJSON("Only players can end the game");}

        const ended: EndedGame = { revision: game.getState().revision + 1 };
        await saveRoom(redis, roomId, room.stored, serialize(ended));
        await publish(channel, { game: null, ...ended });

        return successJSON({ msg: "Game ended" });

    }

    if (action === "speed") { // DEVELOPMENT ONLY: SPEED DRAW (FOR TESTING)

        if (!speedDrawEnabled()) {return errorJSON("Speed draw is only available in development", 403);}

        const game = currentGame;
        if (!(game instanceof SJGame.Game)) {return errorJSON("Game not found");}
        if (!game.getState().players.includes(clientId)) {return errorJSON("Only players can speed draw", 403);}

        if (!game.speedDraw()) {return errorJSON("Speed draw failed");}

        await savePublish(game, game.getState().players);

        return successJSON({ msg: "Speed draw executed" });
    }

    return errorJSON(`shengji-game-room: Invalid action`, 400);
}

export default async function handler(request: Request): Promise<Response> {

    const redis = getRedis();

    const ably = getAbly();

    try {

        // get action data

        const body = JSON.parse((await request.text()) || '{}');

        const identity : Identity | null = body?.identity || null;
        if (!identity) {return errorJSON("Missing identity", 400);}
        const clientId : string = String(identity.clientId || '').trim();
        const signature : string = String(identity.signature || '').trim();

        const roomId : string = String(body.roomId || '').trim();
        
        // Validate roomId format to prevent injection attacks
        if (!roomId || !/^[a-zA-Z0-9_-]+$/.test(roomId)) {
            return errorJSON("Invalid roomId", 400);
        }
        const action : string = String(body.action || '').trim();
        const payload : PublishData = typeof body.payload === "object" && body.payload !== null ? body.payload : {};

        if (!clientId) {return errorJSON("Invalid clientId");}
        if (!roomId) {return errorJSON("Invalid roomId");}

        const roomSpecific = new Set(["connection"]);

        const rule : [number, number] = Object.hasOwn(RATE_LIMIT_RULES, action) ? RATE_LIMIT_RULES[action] : RATE_LIMIT_RULES.default;
        const [limit, windowSeconds] = rule;

        // authenticate first: the limiter is keyed by client id, so an unsigned request must not
        // be able to spend another player's allowance
        if (!signature || !verify(clientId, signature)) {return errorJSON("Invalid signature");}

        // rate limit check
        const key : string = `rl:${roomId}:${roomSpecific.has(action) ? "global" : clientId}:${action}`;
        const isAllowed : boolean = await rateLimit(redis, key, limit, windowSeconds);
        if (!isAllowed) {
            const response = errorJSON("Rate limit exceeded", 429);
            response.headers.set('Retry-After', String(windowSeconds));
            return response;
        }

        // get room live object

        const channel: Ably.Channel = ably.channels.get(`room:${roomId}:shengji`);

        let gameId: string | undefined;
        for (let attempt = 0; attempt < SAVE_ATTEMPTS; attempt++) {
            const room = await loadRoom(redis, roomId);
            const id = room.game?.getState().id;
            // an action was meant for the game it first found; `start` checks the new one itself
            if (attempt > 0 && id !== gameId && action !== "start") {return errorJSON("That game has ended", 409);}
            gameId = id;
            try {
                return await runAction({ redis, channel, room, roomId, clientId, action, payload });
            } catch (error) {
                if (!(error instanceof TryAgain)) {throw error;}
            }
        }
        return errorJSON("The game kept changing, please try again", 409);

    } catch (error) {
        // catch and return any errors
        const message = error instanceof Error ? error.message : String(error);
        return errorJSON(`shengji-game-room: Internal server error ${message}`, 500);
    }
}
