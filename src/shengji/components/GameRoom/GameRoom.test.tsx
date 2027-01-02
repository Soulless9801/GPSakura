// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GameRequest } from "/src/services/request";
import type { Card } from "/src/shengji/core/entities";
import type { GameState } from "/src/shengji/core/game";
import type { Identity } from "/src/utils/verify";
import { serialize } from "/src/utils/serial";
import { buildHand, card, craft } from "/src/test/shengji";
import * as advisor from "/src/shengji/advisor/advisor";

interface Entry {
    clientId: string;
    timestamp: number;
    data: { username: string; team: number };
}

const fake = vi.hoisted(() => {
    const presence = {
        get: vi.fn<() => Promise<Entry[]>>(),
        enter: vi.fn<() => Promise<void>>(),
        update: vi.fn<(data: Entry["data"]) => Promise<void>>(),
        subscribe: vi.fn<(listener: (message: { action: string; clientId: string }) => void) => Promise<void>>(),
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
const entry = (clientId: string, team: number, timestamp = 0, username = clientId): Entry => ({ clientId, timestamp, data: { username, team } });
const present = (ids: string[]): Entry[] => ids.map((clientId, index) => entry(clientId, index % 2));

const stateReply = (game: GameState | null, revision = game?.revision ?? 0): string => serialize({ game, revision });
const handReply = (cards: Card[], revision = 1, id = "g1"): string => serialize({ hand: buildHand(cards), id, revision });

async function emitUpdate(game: GameState | null, revision: number): Promise<void> {
    await act(async () => {
        for (const [, listener] of fake.channel.subscribe.mock.calls) {
            listener({ data: { game: game && serialize(game), revision } });
        }
        await Promise.resolve();
    });
}

const emitState = (game = state()): Promise<void> => emitUpdate(game, game.revision);

async function emitEntries(entries: Entry[], message = { action: "update", clientId: "p1" }): Promise<void> {
    fake.channel.presence.get.mockResolvedValue(entries);
    await act(async () => {
        for (const [listener] of fake.channel.presence.subscribe.mock.calls) {listener(message);}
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
    fake.channel.attach.mockResolvedValue();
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
            state: () => stateReply(state({ revision: 5, paused: true })),
            hand: () => handReply([card("clubs", 9)], 5),
        });
        await act(async () => {
            for (const [, listener] of fake.channel.on.mock.calls) {listener();}
            await Promise.resolve();
        });
        await screen.findByRole("button", { name: "9clubs" });
        expect(screen.getByRole<HTMLButtonElement>("button", { name: "Play Cards" }).disabled).toBe(true);
    });
});

describe("before and after a game", () => {
    const over = (overrides: Partial<GameState> = {}): GameState => state({ over: true, draw: true, dealer: 3, revision: 2, ...overrides });

    it("shows who won and lets the players start again", async () => {
        await mount();
        expect(button("Start Game")).toBeNull();
        await emitState(over());
        expect(screen.getByRole("status").textContent).toContain("Winners: p1, p3");
        expect(button("Play Cards")).toBeNull();
        await press("Start Game");
        expect(requests("start")).toBe(1);
    });

    it("keeps the team picked after the game when another update arrives", async () => {
        await mount();
        await emitState(over());
        await press("Switch Team");
        expect(fake.channel.presence.update).toHaveBeenLastCalledWith({ username: "Player", team: 1 });
        await emitEntries([entry("p0", 1, 1, "Player"), entry("p1", 1)]);
        const announced = fake.channel.presence.update.mock.calls.length;
        await emitState(over({ revision: 3, paused: true }));
        expect(fake.channel.presence.update).toHaveBeenCalledTimes(announced);
        await press("Switch Team");
        expect(fake.channel.presence.update).toHaveBeenLastCalledWith({ username: "Player", team: 0 });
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
    async function lobby(entries: Entry[]): Promise<void> {
        answer({ state: () => null });
        render(<GameRoom roomId="test" username="Player" />);
        await waitFor(() => { expect(fake.channel.presence.enter).toHaveBeenCalled(); });
        await emitEntries(entries);
    }

    it("is listed once, and both tabs show the team picked in either", async () => {
        await lobby([entry("p0", 1, 1, "Player"), entry("p0", -1, 2, "Player"), entry("p1", 0)]);
        expect(screen.getAllByText("Player", { selector: ".sjg-player__player" })).toHaveLength(1);
        await press("Switch Team"); // from team 1, which the other tab picked
        expect(fake.channel.presence.update).toHaveBeenLastCalledWith({ username: "Player", team: 0 });
    });

    it("keeps the team when the tab that picked it is closed", async () => {
        await lobby([entry("p0", 1, 1, "Player"), entry("p0", -1, 2, "Player")]);
        await emitEntries([entry("p0", -1, 2, "Player")], { action: "leave", clientId: "p0" });
        expect(fake.channel.presence.update).toHaveBeenLastCalledWith({ username: "Player", team: 1 });
    });

    it("shows a card drawn or played in one tab in the other", async () => {
        await mount();
        await screen.findByRole("button", { name: "3hearts" });
        const other = new BroadcastChannel("shengji:test:p0");
        try {
            other.postMessage(handReply([card("clubs", 9)], 2));
            await screen.findByRole("button", { name: "9clubs" });
            expect(button("3hearts")).toBeNull();

            const received = new Promise(resolve => { other.onmessage = ({ data }) => { resolve(data); }; });
            const reply = handReply([card("spades", 9)], 3);
            answer({ hand: () => reply });
            await press("Refresh Hand");
            expect(await received).toBe(reply);
        } finally {
            other.close();
        }
    });

    it("takes the seat's team in a running game, whatever was announced", async () => {
        await mount();
        await emitEntries([entry("p0", -1, 5, "Player"), entry("p1", 1)]);
        expect(fake.channel.presence.update).toHaveBeenLastCalledWith({ username: "Player", team: 0 });
    });
});
