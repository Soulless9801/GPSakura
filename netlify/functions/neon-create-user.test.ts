import crypto from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("dotenv", () => ({ default: { config: vi.fn() } }));

const SECRET = vi.hoisted(() => {
    process.env.SESSION_SECRET = "neon-test-secret";
    return "neon-test-secret";
});

import handler from "../entrypoints/neon-create-user";
import { verify } from "./create-session";
import { players } from "../../db/schema";
import { createNeonHarness } from "../../test/harness/neon";

const event = new Request("http://localhost/.netlify/functions/neon-create-user");

describe("neon-create-user", () => {
    let harness: Awaited<ReturnType<typeof createNeonHarness>>;

    beforeAll(async () => {
        harness = await createNeonHarness();
    });

    beforeEach(() => harness.reset());

    afterAll(() => harness?.close());

    it("inserts an anonymous player with 1000 starting money when no username provided", async () => {
        await handler(event);
        expect(await harness.drizzle.select({ username: players.username, money: players.money }).from(players))
            .toEqual([{ username: "anonymous", money: 1000 }]);
    });

    it("inserts a player with the provided username when valid", async () => {
        // Create a new request with a username in the body
        const requestBody = JSON.stringify({ username: "player123" });
        const customEvent = new Request("http://localhost/.netlify/functions/neon-create-user", {
            method: "POST",
            body: requestBody
        });
        
        await handler(customEvent);
        expect(await harness.drizzle.select({ username: players.username, money: players.money }).from(players))
            .toEqual([{ username: "player123", money: 1000 }]);
    });

    it("inserts an anonymous player when invalid username provided (empty string)", async () => {
        // Create a new request with an invalid username
        const requestBody = JSON.stringify({ username: "" });
        const customEvent = new Request("http://localhost/.netlify/functions/neon-create-user", {
            method: "POST",
            body: requestBody
        });
        
        await handler(customEvent);
        expect(await harness.drizzle.select({ username: players.username, money: players.money }).from(players))
            .toEqual([{ username: "anonymous", money: 1000 }]);
    });

    it("inserts an anonymous player when the body is null", async () => {
        const res = await handler(new Request(event.url, { method: "POST", body: "null" }));
        expect(res.status).toBe(200);
        expect(await harness.drizzle.select({ username: players.username }).from(players)).toEqual([{ username: "anonymous" }]);
    });

    it("returns the new id and balance with a server-issued signature", async () => {
        await harness.pg.exec("select setval('players_id_seq', 6)");
        const res = await handler(event);
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({
            player_id: 7,
            money: 1000,
            signature: crypto.createHmac("sha256", SECRET).update("7").digest("hex"),
        });
    });

    it("the signature is for the new player id and is accepted by verify()", async () => {
        await harness.pg.exec("select setval('players_id_seq', 6)");
        const { signature } = (await (await handler(event)).json()) as { signature: string };
        expect(verify("7", signature)).toBe(true);
        expect(verify("8", signature)).toBe(false);
    });

    it("answers 500 when the database fails", async () => {
        harness.failNext(/^insert into "players"/, { network: "connection refused" });
        const res = await handler(event);
        expect(res.status).toBe(500);
        expect((await res.json()).error).toMatch(/neon-create-user: Internal server error Error connecting to database: TypeError: connection refused/);
    });

    it("answers 500 rather than crashing when no row comes back", async () => {
        await harness.pg.exec(`
            create function skip_player_insert() returns trigger language plpgsql as $$
            begin
                return null;
            end;
            $$;
            create trigger skip_player_insert before insert on players
                for each row execute function skip_player_insert();
        `);
        try {
            const res = await handler(event);
            expect(res.status).toBe(500);
        } finally {
            await harness.pg.exec(`
                drop trigger skip_player_insert on players;
                drop function skip_player_insert();
            `);
        }
    });

    // There is no authentication, rate limit or captcha: every call mints a funded account.
    it("SECURITY: every unauthenticated call creates another funded player", async () => {
        const a = (await (await handler(event)).json());
        const b = (await (await handler(event)).json());
        expect(a.player_id).not.toBe(b.player_id);
        expect(await harness.drizzle.select({ id: players.id, money: players.money }).from(players).orderBy(players.id))
            .toEqual([{ id: a.player_id, money: 1000 }, { id: b.player_id, money: 1000 }]);
    });
});

describe("db schema", () => {
    it("defines players with a serial id, username and money", () => {
        expect(Object.keys(players)).toEqual(expect.arrayContaining(["id", "username", "money"]));
    });
});
