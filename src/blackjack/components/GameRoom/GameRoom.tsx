import { MIN_BET } from '../../core/rules';
import { useState, useEffect } from "react";

import type { GameRequest } from "/src/services/request";
import { clientRequest, postFunction } from "/src/services/request";

import { deserialize } from "/src/utils/serial";

import type { Identity} from "/src/utils/verify";
import { getIdentity } from "/src/utils/verify";

import * as BJCore from "/src/blackjack/core/entities";

import Hand from "/src/components/tools/Hand/Hand";
import Form from "/src/components/tools/Form/Form";

import "./GameRoom.css";

// Specific Request

const BJRequest = async (request: GameRequest) => clientRequest(request, "bjg-button", "blackjack-game-room");

const gen = async (): Promise<Identity | null> => {
    const res = await postFunction("neon-create-user");
    if (!res.ok) {return null;}

    const data = await res.text();
    if (!data) {return null;}

    const des_data = deserialize(data);
    if (!des_data || typeof des_data !== "object") {return null;}

    const ret = des_data as { player_id?: number | string; signature?: string };
    if (!ret.player_id || !ret.signature) {return null;}

    return { clientId: String(ret.player_id), signature: ret.signature };
}

export default function GameRoom() {

    const [gameId, setGameId] = useState<string>("");

    const [identity, setIdentity] = useState<Identity | null>(null);

    useEffect(() => {
        void getIdentity("bjClientId", "bjSignature", gen)
            .then((id) => { if (id) {setIdentity(id);} })
            .catch(() => undefined);
    }, []);

    const [playerCards, setPlayerCards] = useState<BJCore.Hand | null>(null);
    const [dealerCards, setDealerCards] = useState<BJCore.Hand | null>(null);

    const [status, setStatus] = useState<string | null>(null);

    const [money, setMoney] = useState<number>(0);
    const [bet, setBet] = useState<number>(MIN_BET);

    function send(action: string, payload?: GameRequest["payload"]): void {
        void BJRequest({ action, identity, roomId: gameId, payload }).then(showReply).catch(() => undefined);
    }

    useEffect(() => {
        if (identity) {send("money");}
    }, [identity]);

    function showReply(data: string | null): void {
        if (data === null) {return;}
        const ret = deserialize<{
            id?: number,
            money?: number,
            player_cards?: { cards: BJCore.Card[] },
            dealer_cards?: { cards: BJCore.Card[] },
            over?: boolean,
            status?: string
        }>(data);

        if (ret.money !== undefined) {setMoney(ret.money);}
        setStatus(ret.over ? ret.status || null : null);
        if (ret.id !== undefined) {setGameId(String(ret.id));}
        if (ret.player_cards) {setPlayerCards(new BJCore.Hand(ret.player_cards.cards));}
        if (ret.dealer_cards) {setDealerCards(new BJCore.Hand(ret.dealer_cards.cards));}
    }

    return (
        <div className="ui-panel ui-stack bjg-wrapper">
            <div className="bjg-labels">
                <p>PlayerID: {identity?.clientId}</p>
                <p>GameID: {gameId}</p>
                <p style={{ color: status === "player" ? "green" : status === "dealer" ? "red" : "var(--primary-color)" }}>Winner: {status || "None"}</p>
            </div>
            <div className="bjg-hands">
                <div className="bjg-hand">
                    <p>Dealer</p>
                    <Hand cards={dealerCards?.getCards() || []} />
                    <p>Hand Value: {dealerCards?.getHandValue()}</p>
                </div>
                <div className="bjg-hand">
                    <p>Player</p>
                    <Hand cards={playerCards?.getCards() || []} />  
                    <p>Hand Value: {playerCards?.getHandValue()}</p>
                </div>                
            </div>
            <div>
                <p>Money: {money}</p>
            </div>
            <div className="ui-cluster bjg-actions">
                <button onClick={() => { send("load"); }} className="bjg-button">
                    Load Game
                </button>
                <button onClick={() => { send("start", { bet_amount: bet }); }} disabled={!identity || bet < MIN_BET || bet > money} className="bjg-button">
                    Start Game
                </button>
                <Form init={bet} min={MIN_BET} max={Math.max(money, MIN_BET)} onChange={setBet} />
                <button onClick={() => { send("hit"); }} className="bjg-button">
                    Hit
                </button>
                <button onClick={() => { send("stand"); }} className="bjg-button">
                    Stand
                </button>
                <button onClick={() => { send("refill"); }} className="bjg-button">
                    Refill
                </button>
            </div>
        </div>
    );
}
