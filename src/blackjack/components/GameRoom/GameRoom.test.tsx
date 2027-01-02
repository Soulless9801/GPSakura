// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { clientRequest } from "/src/services/request";

import GameRoom from "./GameRoom";

const identity = { clientId: "7", signature: "sig" };

vi.mock("/src/services/request", () => ({ clientRequest: vi.fn(), postFunction: vi.fn() }));
vi.mock("/src/utils/verify", () => ({ getIdentity: () => Promise.resolve(identity) }));

const reply = {
    id: 3,
    money: 500,
    player_cards: { cards: [{ suit: "hearts", rank: 14 }, { suit: "clubs", rank: 13 }] },
    dealer_cards: { cards: [{ suit: "spades", rank: 9 }] },
    over: true,
    status: "player",
};

const lastRequest = () => vi.mocked(clientRequest).mock.lastCall?.[0];

beforeEach(async () => {
    vi.mocked(clientRequest).mockReset().mockResolvedValue(JSON.stringify(reply));
    render(<GameRoom />);
    await screen.findByText("Money: 500");
});

it("asks for the balance first and shows what comes back", () => {
    expect(vi.mocked(clientRequest).mock.calls).toEqual([
        [{ action: "money", identity, roomId: "", payload: undefined }, "bjg-button", "blackjack-game-room"],
    ]);
    expect(screen.getByText("GameID: 3")).toBeTruthy();
    expect(screen.getByText("Winner: player")).toBeTruthy();
    expect(screen.getByText("Hand Value: 21")).toBeTruthy();
    expect(screen.getByText("Hand Value: 9")).toBeTruthy();
});

it.each([
    ["Load Game", "load", undefined],
    ["Start Game", "start", { bet_amount: 10 }],
    ["Hit", "hit", undefined],
    ["Stand", "stand", undefined],
    ["Refill", "refill", undefined],
])("%s sends its action for the current game", (name, action, payload) => {
    fireEvent.click(screen.getByRole("button", { name }));
    expect(lastRequest()).toEqual({ action, identity, roomId: "3", payload });
});

it("keeps the cards when a request is refused", async () => {
    vi.mocked(clientRequest).mockResolvedValue(null);
    fireEvent.click(screen.getByRole("button", { name: "Hit" }));
    await Promise.resolve();
    expect(screen.getByText("Hand Value: 21")).toBeTruthy();
});
