// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GameRequest } from "/src/services/request";
import { Hand } from "/src/shengji/core/entities";
import type { Card } from "/src/shengji/core/entities";
import type { GameState } from "/src/shengji/core/game";
import type { PresenceData } from "/src/shengji/server/presence";
import type { Identity } from "/src/utils/verify";
import { serialize } from "/src/utils/serial";
import { card, craft } from "/src/test/shengji";
import * as advisor from "/src/shengji/advisor/advisor";

interface Entry {
    clientId: string;
    timestamp: number;
    data: PresenceData;
}

const fake = vi.hoisted(() => {
    const presence = {
        get: vi.fn<() => Promise<Entry[]>>(),
        enter: vi.fn<(data: PresenceData) => Promise<void>>(),
        update: vi.fn<(data: Entry["data"]) => Promise<void>>(),
        subscribe: vi.fn<(listener: (message: { clientId: string; data?: PresenceData }) => void) => Promise<void>>(),
        unsubscribe: vi.fn(),
    };
    const channel = {
        attach: vi.fn<() => Promise<void>>(),
        on: vi.fn<(events: string[], listener: () => void) => void>(),
        off: vi.fn(),
        subscribe: vi.fn<(event: string, listener: (message: { data: { game: string | null; revision: number } }) => void) => Promise<void>>(),
        unsubscribe: vi.fn(),
        presence,
    };
    const ably = {
        channels: { get: () => channel },
        connection: { state: "connected", on: vi.fn(), off: vi.fn(), once: vi.fn() },
    };
    return { channel, ably, request: vi.fn<(request: GameRequest) => Promise<string | null>>() };
});

vi.mock("/src/shengji/server/ably", () => ({ useAbly: ({ request }: { request: Identity | null }) => request ? fake.ably : null }));
vi.mock("/src/utils/verify", () => ({ getIdentity: () => Promise.resolve({ clientId: "p0", signature: "test" }), issueIdentity: vi.fn() }));
vi.mock("/src/services/request", () => ({ clientRequest: fake.request }));

import GameRoom from "./GameRoom";

const state = (overrides: Partial<GameState> = {}): GameState =>
    craft({ hands: {}, overrides: { id: "g1", revision: 1, turn: 0, winner: 0, leader: 0, ...overrides } }).state;
/** p0's hand was last changed by `revision` */
const handChanged = (revision: number, overrides: Partial<GameState> = {}): GameState => {
    const game = state({ revision, ...overrides });
    const me = game.info.get("p0");
    if (me) {me.handRevision = revision;}
    return game;
};
const entry = (clientId: string, team: number, pickedAt = 0, username = clientId): Entry =>
    ({ clientId, timestamp: 0, data: { username, team, pickedAt } });
const present = (ids: string[]): Entry[] => ids.map((clientId, index) => entry(clientId, index % 2));

const stateReply = (game: GameState | null, revision = game?.revision ?? 0): string => serialize({ game, revision });
const handReply = (cards: Card[], revision = 1, id = "g1"): string => serialize({ hand: new Hand(cards), id, revision });

async function emitUpdate(game: GameState | null, revision: number): Promise<void> {
    await act(async () => {
        for (const [, listener] of fake.channel.subscribe.mock.calls) {
            listener({ data: { game: game && serialize(game), revision } });
        }
        await Promise.resolve();
    });
}

const emitState = (game = state()): Promise<void> => emitUpdate(game, game.revision);

/** the room now holds these entries, and each of `messages` has just arrived */
async function emitEntries(entries: Entry[], messages = entries): Promise<void> {
    fake.channel.presence.get.mockResolvedValue(entries);
    await act(async () => {
        for (const [listener] of fake.channel.presence.subscribe.mock.calls) {messages.forEach(message => { listener(message); });}
        await Promise.resolve();
    });
}

const emitPresence = (ids: string[]): Promise<void> => emitEntries(present(ids));

/** answer these actions, each time with what the function gives then; everything else succeeds */
function answer(replies: Record<string, () => string | null | Promise<string | null>>): void {
    fake.request.mockImplementation(async ({ action }) => action in replies ? replies[action]() : "{}");
}

const requests = (action: string): number => fake.request.mock.calls.filter(([request]) => request.action === action).length;
const button = (name: string): HTMLElement | null => screen.queryByRole("button", { name });
const press = async (name: string): Promise<void> => {
    await act(async () => {
        fireEvent.click(screen.getByRole("button", { name }));
        await Promise.resolve();
    });
};

/** what the channel tells its listeners whenever it is attached, the first time or again */
const attached = (): void => {
    for (const [events, listener] of fake.channel.on.mock.calls) {if (events.includes("attached")) {listener();}}
};

const reconnect = async (): Promise<void> => {
    await act(async () => {
        attached();
        await Promise.resolve();
    });
};

const announced = (): PresenceData | undefined => fake.channel.presence.update.mock.lastCall?.[0];

async function mount(): Promise<() => void> {
    const { unmount } = render(<GameRoom roomId="test" username="Player" />);
    await waitFor(() => { expect(fake.channel.subscribe).toHaveBeenCalled(); });
    await emitPresence(["p0", "p1", "p2", "p3"]);
    await emitState();
    return unmount;
}

const connections = (): number => requests("connection");

beforeEach(() => {
    vi.clearAllMocks();
    fake.channel.attach.mockImplementation(() => {
        attached();
        return Promise.resolve();
    });
    fake.channel.subscribe.mockResolvedValue();
    fake.channel.presence.subscribe.mockResolvedValue();
    fake.channel.presence.enter.mockResolvedValue();
    fake.channel.presence.update.mockResolvedValue();
    fake.channel.presence.get.mockResolvedValue(present(["p0", "p1", "p2", "p3"]));
    fake.request.mockImplementation(request => Promise.resolve(request.action === "state"
        ? stateReply(state())
        : request.action === "hand" ? handReply([card("hearts", 3)]) : "{}"));
});

afterEach(() => { vi.useRealTimers(); });

describe("Shengji room presence", () => {
    it("retries a rate-limited connection update and cancels retries on unmount", async () => {
        const unmount = await mount();
        vi.useFakeTimers();
        fake.request.mockResolvedValue(null);
        await emitPresence(["p0", "p1", "p2"]);
        const before = connections();
        fake.request.mockResolvedValue("{}");
        await act(() => vi.advanceTimersByTimeAsync(1500));
        expect(connections()).toBe(before + 1);
        await act(() => vi.advanceTimersByTimeAsync(3000));
        expect(connections()).toBe(before + 1);
        fake.request.mockResolvedValue(null);
        await emitPresence(["p0", "p1"]);
        const beforeUnmount = connections();
        unmount();
        await act(() => vi.advanceTimersByTimeAsync(3000));
        expect(connections()).toBe(beforeUnmount);
    });

    it("does not overwrite a live update with a slower initial state response", async () => {
        let resolveState: (value: string) => void = () => undefined;
        fake.request.mockImplementation(request => request.action === "state"
            ? new Promise<string>(resolve => { resolveState = resolve; }) : Promise.resolve("{}"));
        render(<GameRoom roomId="test" username="Player" />);
        await waitFor(() => { expect(fake.request.mock.calls.some(([request]) => request.action === "state")).toBe(true); });
        await emitState(state({ revision: 2, paused: true }));
        await act(async () => {
            resolveState(stateReply(state()));
            await Promise.resolve();
        });
        expect(screen.getByRole<HTMLButtonElement>("button", { name: "Play Cards" }).disabled).toBe(true);
    });

    it("ignores an update older than the one on screen, and accepts a newer one", async () => {
        await mount();
        const disabled = (): boolean => screen.getByRole<HTMLButtonElement>("button", { name: "Play Cards" }).disabled;
        const revision = Date.now() + 1000;
        await emitState({ ...state(), revision, paused: true });
        await emitState({ ...state(), revision: revision - 1, paused: false });
        expect(disabled()).toBe(true);
        await emitState({ ...state(), revision: revision + 1, paused: false });
        expect(disabled()).toBe(false);
    });

    it("loads the game on joining even when connection does not broadcast", async () => {
        render(<GameRoom roomId="test" username="Player" />);
        await screen.findByRole("button", { name: "Play Cards" });
        expect(fake.request.mock.calls.some(([request]) => request.action === "state")).toBe(true);
    });

    it("sends once per presence change and resumes when the missing player returns", async () => {
        await mount();
        const before = connections();
        await emitPresence(["p0", "p1", "p2"]);
        expect(connections()).toBe(before + 1);
        const paused = { ...state(), paused: true };
        await emitState(paused);
        await emitState(paused);
        await emitPresence(["p2", "p1", "p0"]);
        expect(connections()).toBe(before + 1);
        await emitPresence(["p0", "p1", "p2", "p3"]);
        expect(connections()).toBe(before + 2);
    });

    it("receives game updates even if entering presence fails", async () => {
        fake.channel.presence.enter.mockRejectedValue(new Error("offline"));
        await mount();
        expect(screen.getByRole("button", { name: "Play Cards" })).toBeTruthy();
    });
});

describe("Shengji advice", () => {
    it("uses the latest hand when help is enabled or the hand is refreshed", async () => {
        const analyse = vi.spyOn(advisor, "analyse");
        await mount();
        fireEvent.click(screen.getByRole("button", { name: "Refresh Hand" }));
        await screen.findByRole("button", { name: "3hearts" });
        fireEvent.click(screen.getByRole("button", { name: "Toggle Help" }));
        await waitFor(() => { expect(analyse).toHaveBeenCalled(); });
        expect(analyse.mock.lastCall?.[0].hand).toEqual([card("hearts", 3)]);

        fake.request.mockResolvedValue(handReply([card("clubs", 9)]));
        fireEvent.click(screen.getByRole("button", { name: "Refresh Hand" }));
        await waitFor(() => { expect(analyse.mock.lastCall?.[0].hand).toEqual([card("clubs", 9)]); });
        await emitState({ ...state(), turn: 1 });
        expect(screen.getByText("No advice available")).toBeTruthy();
    });

    it("builds the current trick from its first player and clears it on a new lead", async () => {
        const analyse = vi.spyOn(advisor, "analyse");
        await mount();
        fireEvent.click(screen.getByRole("button", { name: "Refresh Hand" }));
        await screen.findByRole("button", { name: "3hearts" });
        fireEvent.click(screen.getByRole("button", { name: "Toggle Help" }));
        const game = state();
        game.leader = 2;
        game.winner = 3;
        const p2 = game.info.get("p2");
        const p3 = game.info.get("p3");
        if (!p2 || !p3) {throw new Error("Missing seats");}
        p2.play = { cards: [card("hearts", 5)], suit: null };
        p3.play = { cards: [card("hearts", 9)], suit: null };
        await emitState(game);
        expect(analyse.mock.lastCall?.[0].trick).toEqual([p2.play.cards, p3.play.cards]);
        await emitState({ ...game, leader: 0, winner: 0 });
        expect(analyse.mock.lastCall?.[0].trick).toEqual([]);
    });
});

describe("late and missed messages", () => {
    it("replaces an older update by a newer first `state` reply", async () => {
        let resolveState: (value: string) => void = () => undefined;
        answer({ state: () => new Promise<string>(resolve => { resolveState = resolve; }) });
        render(<GameRoom roomId="test" username="Player" />);
        await waitFor(() => { expect(requests("state")).toBe(1); });
        await emitState(state({ revision: 1, paused: true }));
        await act(async () => {
            resolveState(stateReply(state({ revision: 2 })));
            await Promise.resolve();
        });
        expect(screen.getByRole<HTMLButtonElement>("button", { name: "Play Cards" }).disabled).toBe(false);
    });

    it("the end of a game clears that game, but not the next one", async () => {
        await mount();
        await emitUpdate(null, 2);
        expect(button("Play Cards")).toBeNull();
        expect(button("Start Game")).not.toBeNull();
        await emitState(state({ id: "g2", revision: 3 }));
        await emitUpdate(null, 2);
        expect(button("Play Cards")).not.toBeNull();
    });

    it("knows from the `state` of an empty room which updates are late", async () => {
        answer({ state: () => stateReply(null, 5) });
        render(<GameRoom roomId="test" username="Player" />);
        await waitFor(() => { expect(fake.channel.presence.enter).toHaveBeenCalled(); });
        await emitState(state({ revision: 4 }));
        expect(button("Play Cards")).toBeNull();
        await emitState(state({ revision: 6 }));
        expect(button("Play Cards")).not.toBeNull();
    });

    it("loads the hand of a running game without a click, and not for a spectator", async () => {
        await mount();
        await screen.findByRole("button", { name: "3hearts" });
        const before = requests("hand");
        await emitState(state({ id: "g2", revision: 2, info: new Map(), players: [] }));
        expect(requests("hand")).toBe(before);
    });

    it("a slow `hand` reply does not bring back played cards", async () => {
        await mount();
        await screen.findByRole("button", { name: "3hearts" });
        let resolveHand: (value: string) => void = () => undefined;
        answer({
            hand: () => new Promise<string>(resolve => { resolveHand = resolve; }),
            play: () => handReply([card("clubs", 9)], 3),
        });
        await press("Refresh Hand");
        await press("3hearts");
        await press("Play Cards");
        await act(async () => {
            resolveHand(handReply([card("hearts", 3), card("clubs", 9)], 2));
            await Promise.resolve();
        });
        expect(button("9clubs")).not.toBeNull();
        expect(button("3hearts")).toBeNull();
    });

    it("a new game clears the hand, and a hand of the old game is ignored", async () => {
        await mount();
        await screen.findByRole("button", { name: "3hearts" });
        answer({ hand: () => handReply([card("hearts", 3)], 9, "g1") });
        await emitState(state({ id: "g2", revision: 2 }));
        expect(button("3hearts")).toBeNull();
        answer({ hand: () => handReply([card("spades", 9)], 2, "g2") });
        await press("Refresh Hand");
        expect(button("9spades")).not.toBeNull();
    });

    it("loads the game and the hand again when the connection returns", async () => {
        await mount();
        await screen.findByRole("button", { name: "3hearts" });
        answer({
            state: () => stateReply(handChanged(5, { paused: true })),
            hand: () => handReply([card("clubs", 9)], 5),
        });
        await reconnect();
        await screen.findByRole("button", { name: "9clubs" }, { timeout: 2000 });
        expect(screen.getByRole<HTMLButtonElement>("button", { name: "Play Cards" }).disabled).toBe(true);
    });
});

describe("before and after a game", () => {
    const over = (overrides: Partial<GameState> = {}): GameState => state({ over: true, draw: true, dealer: 3, revision: 2, ...overrides });

    it("shows who won and lets the players start again", async () => {
        await mount();
        expect(button("Start Game")).toBeNull();
        await emitState(over());
        expect(screen.getByRole("status").textContent).toContain("Winners: P1, P3");
        expect(button("Play Cards")).toBeNull();
        await press("Start Game");
        expect(requests("start")).toBe(1);
    });

    it("keeps the team picked after the game when another update arrives", async () => {
        await mount();
        await emitState(over());
        await press("Switch Team");
        expect(announced()).toMatchObject({ username: "Player", team: 1 });
        const calls = fake.channel.presence.update.mock.calls.length;
        await emitState(over({ revision: 3, paused: true }));
        expect(fake.channel.presence.update).toHaveBeenCalledTimes(calls);
        await press("Switch Team");
        expect(announced()).toMatchObject({ team: 0 });
    });

    it("shows no trump until one is declared", async () => {
        await mount();
        await emitState(state({ revision: 2, trump: { suit: null, rank: 2 } }));
        expect(screen.getByText("None")).toBeTruthy();
        expect(button("大jokers")).toBeNull();
        await emitState(state({ revision: 3, trump: { suit: "jokers", rank: 2 } }));
        expect(screen.queryByText("None")).toBeNull();
        expect(button("大jokers")).not.toBeNull();
    });
});

describe("one player in two tabs", () => {
    /** the lobby, with `others` already there */
    async function lobby(others: Entry[]): Promise<void> {
        answer({ state: () => null });
        render(<GameRoom roomId="test" username="Player" />);
        await waitFor(() => { expect(fake.channel.presence.enter).toHaveBeenCalled(); });
        await emitEntries(others);
    }

    it("is listed once, and this tab takes over the team picked in the other", async () => {
        await lobby([entry("p0", 1, 10, "Player"), entry("p0", -1, 0, "Player"), entry("p1", 0)]);
        expect(screen.getAllByText("Player", { selector: ".sjg-player__player" })).toHaveLength(1);
        expect(announced()).toEqual({ username: "Player", team: 1, pickedAt: 10 });
        await press("Switch Team");
        expect(announced()).toMatchObject({ team: 0 });
    });

    it("keeps a team picked in the other tab just before it was closed", async () => {
        await lobby([entry("p0", 0, 10, "Player")]);
        const last = entry("p0", 1, 20, "Player");
        await emitEntries([entry("p0", 0, 10, "Player")], [last, last]); // the pick and the leave, but it is gone already
        expect(announced()).toEqual({ username: "Player", team: 1, pickedAt: 20 });
    });

    it("does not answer an older pick, so two tabs never correct each other in turn", async () => {
        await lobby([entry("p0", 0, 10, "Player")]);
        const calls = fake.channel.presence.update.mock.calls.length;
        await emitEntries([entry("p0", 1, 5, "Player")]);
        await emitEntries([entry("p0", 0, 10, "Player")]);
        expect(fake.channel.presence.update).toHaveBeenCalledTimes(calls);
        expect(button("Switch Team")).not.toBeNull();
    });

    it("announces the seat after a reload in the middle of a game, unless there is a pick", async () => {
        await mount();
        expect(announced()).toEqual({ username: "Player", team: 0, pickedAt: 0 });
        await emitState(state({ id: "g2", revision: 2, players: ["p1", "p0"], info: new Map([["p0", { index: 1, username: "p0", play: null, handRevision: 0 }]]) }));
        expect(announced()).toEqual({ username: "Player", team: 0, pickedAt: 0 });
    });

    it("a new pick is newer than the last one even if the clock is not", async () => {
        await lobby([entry("p0", 1, Date.now() + 60_000, "Player")]);
        const last = announced()?.pickedAt ?? 0;
        await press("Switch Team");
        expect(announced()).toEqual({ username: "Player", team: 0, pickedAt: last + 1 });
    });

    it("loads the hand when it has changed but no reply came to this tab, until it arrives", async () => {
        await mount();
        await screen.findByRole("button", { name: "3hearts" });
        vi.useFakeTimers();
        answer({ hand: () => null });
        await emitState(handChanged(3)); // nothing else tells: it was, and is again, this player's turn
        await act(() => vi.advanceTimersByTimeAsync(2000));
        answer({ hand: () => handReply([card("clubs", 9)], 3) });
        await act(() => vi.advanceTimersByTimeAsync(1000));
        expect(button("9clubs")).not.toBeNull();
        expect(button("3hearts")).toBeNull();
        const before = requests("hand");
        await act(() => vi.advanceTimersByTimeAsync(5000));
        expect(requests("hand")).toBe(before);
    });

    it("does not load the hand again when the reply did come, or for any other update", async () => {
        await mount();
        await screen.findByRole("button", { name: "3hearts" });
        vi.useFakeTimers();
        answer({ play: () => handReply([card("clubs", 9)], 2) });
        const before = requests("hand");
        await press("3hearts");
        await press("Play Cards");
        await emitState(handChanged(2, { turn: 1 }));
        await emitState(state({ revision: 3, turn: 0, paused: true }));
        await act(() => vi.advanceTimersByTimeAsync(3000));
        expect(requests("hand")).toBe(before);
    });
});

describe("when something fails while joining", () => {
    it("recovers when the channel attaches later by itself", async () => {
        fake.channel.attach.mockRejectedValue(new Error("timed out"));
        render(<GameRoom roomId="test" username="Player" />);
        await waitFor(() => { expect(fake.channel.attach).toHaveBeenCalled(); });
        expect(requests("state")).toBe(0);
        await reconnect();
        await screen.findByRole("button", { name: "Play Cards" });
        expect(fake.channel.presence.enter).toHaveBeenCalled();
    });

    it("enters the room even if the game cannot be loaded, and loads it at the next connection", async () => {
        answer({ state: () => Promise.reject(new Error("offline")) });
        render(<GameRoom roomId="test" username="Player" />);
        await waitFor(() => { expect(fake.channel.presence.enter).toHaveBeenCalledTimes(1); });
        answer({ state: () => stateReply(state()) });
        await reconnect();
        await screen.findByRole("button", { name: "Play Cards" });
    });

    it("stops asking about a game whose end it missed", async () => {
        await mount();
        vi.useFakeTimers();
        answer({ connection: () => null, state: () => stateReply(null, 5) });
        await emitPresence(["p0", "p1", "p2"]);
        await act(() => vi.advanceTimersByTimeAsync(9000));
        expect(button("Start Game")).not.toBeNull();
        expect(connections()).toBeLessThanOrEqual(3);
    });

    it("sends nothing before it has an identity", async () => {
        await mount();
        expect(fake.request.mock.calls.every(([request]) => request.identity !== null)).toBe(true);
    });
});
