import { useEffect, useState, useRef, useMemo } from "react";

import { deserialize } from "/src/utils/serial";

import { useAbly } from "/src/shengji/server/ably";
import { onePerPlayer } from "/src/shengji/server/presence";
import type { PresenceData, PresenceEntry } from "/src/shengji/server/presence";
import type { GameRequest} from "/src/services/request";
import { clientRequest } from "/src/services/request";

import type * as SJGame from "/src/shengji/core/game";
import * as SJCore from "/src/shengji/core/entities";
import * as SJComp from "/src/shengji/core/comparison";
import * as SJConv from "/src/shengji/core/convert";

import type * as SJAdvt from "/src/shengji/advisor/types";
import * as SJAdvr from "/src/shengji/advisor/advisor";

import type Ably from "ably";

import type { HandRef } from "/src/components/tools/Hand/Hand";
import Hand from "/src/components/tools/Hand/Hand";
import Card from "/src/components/tools/Card/Card";

import './GameRoom.css';
import type { Identity} from "/src/utils/verify";
import { getIdentity, issueIdentity } from "/src/utils/verify";

// Specific Request

const SJRequest = async (request: GameRequest) => clientRequest(request, "sjg-button__game", "shengji-game-room");

// Game components

function PlayerList({ players }: { players: PresenceEntry[] }) {

    return (
        <div className="ui-panel ui-stack sjg-player__wrapper">
            <p>Teams</p>
            <div className="sjg-player__list">
                {[0, 1].map(team => (
                    <div key={team} className="ui-panel ui-stack sjg-player__team">
                        {players.filter(({ data }) => data?.team === team).map(({ clientId, data }) => (
                            <div key={clientId} className="sjg-player__player">{data?.username}</div>
                        ))}
                    </div>
                ))}
            </div>
        </div>
    );
}

function CardAdvice({ cards }: { cards: SJCore.Card[] | undefined }) {

    if (!cards || cards.length === 0) {return <p>No advice available</p>;}

    return (
        <div className="ui-stack sjg-advice__wrapper">
            <h3>Recommended Play</h3>
            {cards.map((card, i) => (
                <Card key={i} card={card} />
            ))}
        </div>
    );
}

interface GameInfoProps {
    identity: Identity | null;
    roomId: string;
    team: number;
    game: SJGame.GameState | null;
    missing: string[] | null;
    connections: number; // how often the page has connected: what was missed in between is loaded again
}

function GameInfo({ identity, roomId, team, game, missing, connections }: GameInfoProps) {
    
    const [hand, setHand] = useState<SJCore.Hand | null>(null);
    const handRef = useRef<HandRef>(null);

    const [kitty, setKitty] = useState<SJCore.Card[] | null>([]);
    const kittyRef = useRef<HandRef>(null);

    // the game on screen, and the revision its shown hand is from
    const shownHand = useRef<{ id?: string, revision: number }>({ revision: 0 });

    // Every hand comes through here. Replies can arrive late, so one for another game or from
    // before the shown hand is dropped.
    const showHand = (res: string): void => {
        const { hand, id, revision } = deserialize<{ hand: SJCore.HandData, id: string, revision: number }>(res);
        if (id !== shownHand.current.id || revision < shownHand.current.revision) {return;}
        shownHand.current.revision = revision;
        setHand(SJCore.Hand.deserialize(hand));
    };

    // the player's other tabs, which hold the same hand
    const tabs = useRef<BroadcastChannel | null>(null);

    useEffect(() => {
        if (!identity) {return;}
        const channel = new BroadcastChannel(`shengji:${roomId}:${identity.clientId}`);
        channel.onmessage = ({ data }: MessageEvent<string>) => { showHand(data); };
        tabs.current = channel;
        return () => { channel.close(); };
    }, [roomId, identity]);

    const updateHand = (res: string | null): void => {
        if (res === null) {return;}
        showHand(res);
        tabs.current?.postMessage(res);
    };

    const runAsync = <T,>(action: () => Promise<T>): void => {
        void action().catch(() => undefined);
    };

    const phase = !game ? null : game.over ? "over" : game.draw ? "draw" : game.exchangingKitty ? "kitty" : "play";

    async function drawCard() {
        const res = await SJRequest({
            roomId,
            action: "draw",
            identity,
        });

        updateHand(res);
    }

    async function getHand() {
        const res = await SJRequest({
            roomId,
            action: "hand",
            identity,
        });

        updateHand(res);
    }

    async function callTrump() {
        const cards = handRef.current?.getActiveCards() || [];
        if (cards.length === 0) {return;} // must select cards to call trump
        if (!SJComp.isAllSame(cards) && !SJComp.isAllJokers(cards)) {return;} // must be all same card or jokers to call trump
        await SJRequest({
            roomId,
            action: "trump",
            identity,
            payload: {
                trump: JSON.stringify({
                    suit: cards[0].suit,
                    rank: cards[0].rank,
                }),
            }
        });
    }

    async function playCards() {
        const cards = handRef.current?.getActiveCards() || [];
        if (cards.length === 0) {return;} // must select cards to play
        const play = { cards: cards.map(c => ({ suit: c.suit, rank: c.rank })) }; // assert type
        const res = await SJRequest({
            roomId,
            action: "play",
            identity,
            payload: {
                play: JSON.stringify(play),
            }
        });

        updateHand(res);
    }

    async function throwCards() {
        const cards = handRef.current?.getActiveCards() || [];
        if (cards.length === 0) {return;} // must select cards to throw
        const play = { cards: cards.map(c => ({ suit: c.suit, rank: c.rank })) }; // assert type
        const res = await SJRequest({
            roomId,
            action: "throw",
            identity,
            payload: {
                play: JSON.stringify(play),
            }
        });

        updateHand(res);
    }

    async function getKitty() {
        const res = await SJRequest({
            roomId,
            action: "kitty",
            identity,
        });

        if (res !== null) {setKitty(deserialize<{ kitty: SJCore.Card[] }>(res).kitty);}
    }

    async function speedDraw() {
        if (phase !== "draw") {return;}
        if (!window.confirm("Are you sure you want to speed draw?")) {return;}
        await SJRequest({
            roomId,
            action: "speed",
            identity,
        });
    }

    async function exchangeKitty() {
        const give = handRef.current?.getActiveCards() || [];
        const receive = kittyRef.current?.getActiveCards() || [];
        const res = await SJRequest({
            roomId,
            action: "exchange",
            identity,
            payload: {
                give: JSON.stringify(give),
                receive: JSON.stringify(receive),
            }
        });

        updateHand(res);
    }

    const [help, setHelp] = useState<boolean>(false); // toggle advice display
    const advice = useMemo<SJAdvt.Advice | null>(() => {
        if (!game || !hand || !help || game.over || game.draw || game.exchangingKitty || game.players[game.turn] !== identity?.clientId) {return null;}
        let i = game.leader;
        const tricks : SJAdvt.Move[] = [];
        for (let steps = 0; steps < game.players.length && i !== game.turn; steps++) {
            const play = game.info.get(game.players[i])?.play;
            if (!play) {break;}
            tricks.push(play.cards);
            i = (i + 1) % game.players.length;
        }
        const pos: SJAdvt.Position = {
            numPlayers: game.players.length,
            decks: game.decks,
            trump: game.trump,
            hand: SJConv.handToCards(hand, game.trump),
            trick: tricks,
            seen: game.discard,
        };
        return SJAdvr.analyse(pos);
    }, [game, hand, help, identity?.clientId]);

    useEffect(() => {
        if (phase !== "kitty") {setKitty([]);}
        else if (game?.players[game.dealer] === identity?.clientId) {runAsync(getKitty);}
    }, [game]);

    useEffect(() => {
        shownHand.current = { id: game?.id, revision: 0 };
        setHand(null);
    }, [game?.id]);

    const isPlaying = game !== null && !game.over && game.info.has(identity?.clientId ?? "");

    useEffect(() => {
        if (isPlaying) {runAsync(getHand);}
    }, [game?.id, isPlaying, phase, connections]);

    if (!game) {return null;}

    const trumpCard = SJConv.trumpToCard(game.trump);

    const actionDisabled = game.paused;

    return (
        <div className="ui-panel ui-stack sjg-phase">
            {game.over ? (
                // the winners are always next to deal
                <p role="status">
                    Winners: <strong>{game.players.filter((_, i) => i % 2 === game.dealer % 2).map(player => game.info.get(player)?.username).join(", ")}</strong>
                </p>
            ) : (
                <div>
                    {game.paused && missing && missing.length > 0 && (
                        <div className="sjg-status__banner" role="status" aria-live="polite">
                            <span style={{ fontWeight: 'bold', padding: '0 5px 0 0' }}>Awaiting Reconnection:</span>
                            {missing.map((p, i) => (
                                <span key={i} style={{ padding: '0 3px 0 0' }}>{p}{i < missing.length - 1 ? "," : ""}</span>
                            ))}
                        </div>
                    )}
                    <div className="ui-panel sjg-info__area">
                        <div className="ui-stack sjg-trump">
                            <p>Trump</p>
                            {trumpCard ? <Card card={trumpCard} /> : <p><strong>None</strong></p>}
                            <p>Declared <strong>{game.declaredCopies}</strong>x by <strong>{game.info.get(game.players[game.declarer])?.username}</strong></p>
                        </div>
                        <div className="sjg-info">
                            <p>Trump: <strong>{game.trump.rank}</strong></p>
                            <p>Dealer (庄):  <strong>{game.info.get(game.players[game.dealer])?.username}</strong></p>
                        </div>
                        <div className="sjg-info">
                            <p>Team: {(team === -1 ? "Spectator" : (game.attackers === team) ? "Attack" : "Defense")}</p>
                            <p>Points (分): <strong>{game.score}</strong></p>
                        </div>
                        <div className="sjg-info">
                            <p>Winning: <strong>{game.info.get(game.players[game.winner])?.username}</strong></p>
                            <p>Turn: <strong>{game.info.get(game.players[game.turn])?.username}</strong></p>
                        </div>
                    </div>
                    <hr />
                    {phase === "play" && (
                        <div className="ui-stack sjg-play">
                            <div className="ui-panel sjg-plays">
                                {game.players.map((player, i) => (
                                    <div key={i} className={`sjg-play__player${i === game.turn ? ' active' : ''}${i === game.winner ? ' winner' : ''}`}>
                                        <p>{game.info.get(player)?.username}'s Play</p>
                                        <Hand cards={game.info.get(player)?.play?.cards || []}/>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}
                    {phase === "kitty" && (
                        <div className="ui-stack sjg-kitty">
                            {identity?.clientId === game.players[game.dealer] && (
                                <>
                                    <p>Kitty (底牌)</p>
                                    <Hand ref={kittyRef} cards={kitty || []} className="sjg-hand__wrapper"/>
                                    <div className="sjg-button__group">
                                        <button className="sjg-button__game" onClick={() => { runAsync(exchangeKitty); }} disabled={actionDisabled}>Exchange Kitty</button>
                                        <button className="sjg-button__game" onClick={() => { runAsync(getKitty); }} disabled={actionDisabled}>Get Kitty</button>
                                    </div>
                                </>
                            ) || (
                                <p>Waiting for <strong>{game.info.get(game.players[game.dealer])?.username}</strong> to look at their kitty.</p>
                            )}
                        </div>
                    )}
                    {team !== -1 && (
                        <div className="sjg-team">
                            {phase === "draw" && (
                                <div className="ui-stack sjg-draw">
                                    <div className="sjg-button__group">
                                        <button className="sjg-button__game" onClick={() => { runAsync(drawCard); }} disabled={actionDisabled}>Draw Card</button>
                                    </div>
                                </div>
                            )}
                            <div className="ui-stack sjg-hand">
                                <hr />
                                <Hand ref={handRef} cards={hand ? SJConv.handToCards(hand, game.trump) : []} className="sjg-hand__wrapper"/>
                                <div className="sjg-button__group">
                                    {phase === "play" && (
                                        <>
                                            <button className="sjg-button__game" onClick={() => { runAsync(playCards); }} disabled={actionDisabled}>Play Cards</button>
                                            <button className="sjg-button__game" onClick={() => { runAsync(throwCards); }} disabled={actionDisabled}>Throw (甩)</button>
                                        </>
                                    )}
                                    {(phase === "kitty" || phase === "draw") && (
                                        <button className="sjg-button__game" onClick={() => { runAsync(callTrump); }} disabled={actionDisabled}>Call Trump (亮)</button>
                                    )}
                                    <button className="sjg-button__game" onClick={() => { runAsync(getHand); }}>Refresh Hand</button>
                                </div>
                            </div>
                            {help && (
                                <div className="ui-stack sjg-advice">
                                    <CardAdvice cards={advice?.candidates[0]?.move} />
                                </div>
                            )}
                        </div>
                    )}
                    <div className="sjg-button__group">
                        {import.meta.env.DEV && (
                            <button className="sjg-button__game" onClick={() => { runAsync(speedDraw); }}>Speed Draw (Cheat)</button>
                        )}
                        <button className="sjg-button__game" onClick={() => { setHelp(help => !help); }}>Toggle Help</button>
                    </div>
                </div>
            )}
        </div>
    );
}

export default function GameRoom({ roomId, username }: { roomId: string, username: string }) {

    // Ably config

    const [identity, setIdentity] = useState<Identity | null>(null);
    const ably = useAbly({ request: identity });

    const runAsync = <T,>(action: () => Promise<T>): void => {
        void action().catch(() => undefined);
    };

    // "Authenticate" user

    useEffect(() => {

        const identify = async () => {
            await getIdentity("ablyClientId", "ablySignature", issueIdentity, false).then((id) => {
                if (!id) {return;}
                setIdentity(id);
            });
        }

        runAsync(identify);

    }, []);

    // Game state

    const [game, setGame] = useState<SJGame.GameState | null>(null);

    // Game actions

    async function startGame() {
        if (team < 0) {return false;}
        return SJRequest({
            roomId,
            action: "start",
            identity,
        });
    }

    async function changeUsername(user: string) {
        return SJRequest({
            roomId,
            action: "username",
            identity,
            payload: {
                username: user,
            }
        });
    }

    async function endGame() {
        if (team < 0) {return false;}
        if (!window.confirm("Are you sure you want to end the current game?")) {return false;}
        return SJRequest({
            roomId,
            action: "end",
            identity,
        });
    }

    // Everyone in the room, once each. What a player's tabs have announced is the only record of the
    // team they picked, so all of their tabs agree on it.

    const [present, setPresent] = useState<PresenceEntry[] | null>(null);

    const clientId = identity?.clientId ?? "";
    const pickedTeam = present?.find(player => player.clientId === clientId)?.data?.team;

    // a running game decides the team; before and after it the player does
    const seat = game?.info.get(clientId)?.index;
    const isRunning = game !== null && !game.over;
    const seatTeam = seat === undefined ? -1 : seat % 2;
    const team = isRunning ? seatTeam : pickedTeam ?? -1;

    const teamRef = useRef(team);
    useEffect(() => { teamRef.current = team; }, [team]);

    const announceTeam = (team: number): void => {
        runAsync(async () => channelRef.current?.presence.update({ username, team }));
    };

    useEffect(() => {
        if (isRunning && pickedTeam !== undefined && pickedTeam !== seatTeam) {announceTeam(seatTeam);}
    }, [isRunning, pickedTeam, seatTeam]);

    useEffect(() => {
        runAsync(() => changeUsername(username));
    }, [username]);

    // Ably connection

    const channelRef = useRef<Ably.RealtimeChannel | null>(null);

    const [connectionState, setConnectionState] = useState<string>("");

    useEffect(() => {
        if (!ably) {return;}
        const onConnectionStateChange = (state: Ably.ConnectionStateChange) => {
            setConnectionState(state.current);
        };
        ably.connection.on(onConnectionStateChange);
        return () => {
            ably.connection.off(onConnectionStateChange);
        };
    }, [ably]);

    const [connections, setConnections] = useState<number>(0);

    const isPresenceData = (value: unknown): value is PresenceData => (
        typeof value === "object" && value !== null
            && "username" in value && typeof value.username === "string"
            && "team" in value && typeof value.team === "number"
    );

    useEffect(() => {

        if (!ably) {return;}
        const options: Ably.ChannelOptions = { modes: ['SUBSCRIBE', 'PRESENCE', 'PRESENCE_SUBSCRIBE'] };
        const channel = ably.channels.get(`room:${roomId}:shengji`, options);
        channelRef.current = channel;
        setPresent(null);
        setGame(null);

        let cancelled : boolean = false;
        const isCurrent = (): boolean => !cancelled;

        // Every state comes through here, whether an update, a reply or the end of a game.
        // Any of them can arrive late, so one older than what is on screen is dropped.
        let latestRevision = 0;
        const showGame = (game: SJGame.GameState | null, revision: number): void => {
            if (cancelled || revision < latestRevision) {return;}
            latestRevision = revision;
            setGame(game);
        };

        const loadGame = async () => {
            const res = await SJRequest({ roomId, action: "state", identity });
            if (res === null) {return;} // the room never had a game
            const { game, revision } = deserialize<{ game: SJGame.GameState | null, revision: number }>(res);
            showGame(game, revision);
        };

        const refreshPresence = async () => {
            const entries = await channel.presence.get();
            if (cancelled) {return;}
            setPresent(onePerPlayer(entries.map(({ clientId, timestamp, data }) =>
                ({ clientId, timestamp, data: isPresenceData(data) ? data : undefined }))));
        };

        // updates may have been missed while the connection was gone
        const onReconnect = (): void => {
            setConnections(count => count + 1);
            runAsync(loadGame);
        };

        const connect = async () => {

            if (ably.connection.state !== "connected") {
                await new Promise<void>(resolve => {
                    ably.connection.once("connected", () => { resolve(); });
                });
            }

            await channel.attach();
            if (cancelled) {return;}

            channel.on(["attached", "update"], onReconnect); // from now on: this is the first connection

            void channel.presence.subscribe((msg) => {
                if (cancelled) {return;}
                // another tab of this player has gone, and the team they picked there with it
                if (msg.action === "leave" && msg.clientId === clientId) {announceTeam(teamRef.current);}
                else {runAsync(refreshPresence);}
            });

            await channel.subscribe('state_change', (msg) => {
                const { game, revision } = msg.data as { game: string | null, revision: number };
                showGame(game === null ? null : deserialize<SJGame.GameState>(game), revision);
            });

            // Read the current game explicitly: an unchanged connection no longer broadcasts.
            // Subscribing and loading state must not depend on presence.enter succeeding.
            await loadGame();
            if (!isCurrent()) {return;}
            await channel.presence.enter({ username, team: -1 });
            await refreshPresence();
        }

        runAsync(connect);

        return () => {
            cancelled = true;
            channelRef.current = null;
            channel.off(onReconnect);
            channel.unsubscribe();
            channel.presence.unsubscribe();
        };

    }, [ably, roomId]);

    // respond to game state changes

    const missingIds = game && present ? game.players.filter(player => !present.some(({ clientId }) => clientId === player)) : null;
    const missing = game && missingIds?.length ? missingIds.map(player => game.info.get(player)?.username || player) : null;
    // Use player IDs, not state object identity or display names, to recognize a change.
    const connectionKey = game && missingIds ? JSON.stringify([game.players, missingIds]) : null;

    useEffect(() => {

        if (!connectionKey || !identity) {return;}
        let cancelled = false;
        let retry: ReturnType<typeof setTimeout> | undefined;
        const sync = async (): Promise<void> => {
            const res = await SJRequest({ roomId, action: "connection", identity }).catch(() => null);
            // Other clients share the room's limiter. Retry a rejected update so a return
            // during that window cannot leave the game paused indefinitely.
            if (res === null && !cancelled) {retry = setTimeout(() => { void sync(); }, 1500);}
        };
        void sync();
        return () => {
            cancelled = true;
            clearTimeout(retry);
        };
    }, [connectionKey, roomId, identity]);

    return (
        <div className="ui-stack sjg-room">
            <div className="sjg-room__info">
                <p>Room: <strong>{roomId}</strong></p>
                <p>Username: <strong>{username}</strong></p>
                <p>PlayerID: <strong>{identity?.clientId}</strong></p>
                <p>Connection: <strong>{connectionState}</strong></p>
            </div>
            <button className="sjg-button__game" onClick={() => { runAsync(endGame); }}>End Game</button>
            {!isRunning && (
                <div className="ui-panel ui-stack sjg-lobby">
                    <PlayerList players={present ?? []} />
                    <div className="sjg-button__group">
                        <button className="sjg-button__game" onClick={() => { announceTeam(1 - Math.abs(team)); }}>{team === -1 ? `Join Game` : `Switch Team`}</button>
                        <button className="sjg-button__game" onClick={() => { runAsync(startGame); }}>Start Game</button>
                    </div>
                </div>
            )}
            <GameInfo identity={identity} roomId={roomId} team={team} game={game} missing={missing} connections={connections} />
        </div>
    );
}
