import * as SJCore from '/src/shengji/core/entities';
import * as SJComp from '/src/shengji/core/comparison';
import * as SJConv from '/src/shengji/core/convert';

import { Deck, Hand } from "/src/shengji/core/entities";
import { groupCards } from "/src/shengji/core/groups";

import { serialize, deserialize } from "/src/utils/serial";

type Suit = SJCore.Suit;
type Rank = SJCore.Rank;
type Trump = SJCore.Trump;
type Card = SJCore.Card;
type Play = SJCore.Play;

type IPlay = SJComp.IPlay;
type IHand = SJComp.IHand;

type PlayerInfo = {
    index: number;
    username: string;
    play: Play | null;
    handRevision: number; // the revision that last changed this player's hand, so a browser can tell that its own is old
}

export interface GameState {
    id: string // random, so that one game in a room can be told from the next
    revision: number // goes up with every save in a room, so a browser can tell which of two states is newer
    round: number // current round number, starting from 1

    players: string[]
    decks: number // number of decks in play
    info: Map<string, PlayerInfo> // player name to info mapping
    attackers: number // index of attacking team (0 or 1)

    draw: boolean // currently drawing cards
    declaredCopies: number // copies shown in the current declaration
    declarer: number // index of the player who declared trump
    dealer: number // index of the dealer

    trump: Trump
    otherRank : Rank // trump rank of the other team

    turn: number

    score: number
    points: number

    leader: number // index of the player who opened the trick

    isThrow: boolean // was the trick opened with a throw?
    winner: number // index of the player now winning the trick
    cardsLeft: number // cards left for each player

    over: boolean
    exchangingKitty: boolean // is the dealer exchanging with the kitty?
    paused: boolean

    discard: Card[] // cards discarded by players
}

// Bump this whenever the saved fields change: a game saved in another format is treated as no game.
const FORMAT_VERSION = 4;

// A thrower whose throw is beaten gives the other team this many points.
const THROW_PENALTY = 20;

function nullPlay(): Play {
    return { cards: [], suit: null };
}

/** The kitty is the smallest of at least 4 cards per deck that leaves the other cards dealing out evenly. */
function cardsPerPlayer(players: number, decks: number): number {
    return Math.floor(decks * (54 - 4) / players);
}

export class Game {

    private state: GameState;
    private hands: Map<string, Hand>;
    private deck: Deck;
    private kitty: Card[];

    constructor(state: GameState, hands: Map<string, Hand>, deck: Deck, kitty: Card[]) {
        this.state = state;
        this.hands = hands;
        this.deck = deck;
        this.kitty = kitty;
    }

    static deserializeGame(game: string): Game | null {

        const { version, state, hands, deck, kitty } = deserialize<{
            version?: number,
            state?: GameState,
            hands?: Map<string, SJCore.HandData>,
            deck?: SJCore.DeckData,
            kitty?: Card[],
        }>(game);


        if (version !== FORMAT_VERSION || !state || !hands || !deck || !kitty) {return null;}

        const hands_true = new Map<string, Hand>();
        for (const [key, value] of hands.entries()) {hands_true.set(key, SJCore.Hand.deserialize(value));}

        return new Game(state, hands_true, SJCore.Deck.deserialize(deck), kitty);
    }

    serializeGame(): string {
        return serialize({
            version: FORMAT_VERSION,
            state: this.state,
            hands: this.hands,
            deck: this.deck,
            kitty: this.kitty
        });
    }

    // this.state logic methods

    initializeGame(players: string[], users: string[], decks: number = players.length / 2) {

        if (players.length < 2 || players.length % 2 === 1 || !Number.isInteger(decks)) {return null;}
        if (new Set(players).size !== players.length) {return null;} // one seat each
        if (cardsPerPlayer(players.length, decks) < 1) {return null;} // not enough cards to go round

        this.state = {
            id: crypto.randomUUID(),
            revision: Date.now(),
            round: 1,

            players,
            decks,
            info: new Map(players.map((p, i) => [p, { index: i, username: users[i], play: null, handRevision: 0 }])),
            attackers: 0,

            draw: true, 
            declaredCopies: 0, 
            declarer: 0,
            dealer: 0,

            trump: { suit: null, rank: 2 },
            otherRank : 2,

            turn: 0,

            score: 0,
            points: 0,

            leader: 0,

            isThrow: false,
            winner: 0,
            cardsLeft: 0,

            over: false,
            exchangingKitty: false,
            paused: false,

            discard: [],
        }

        this.hands = new Map(players.map(p => [p, new Hand()]));
        this.deck = new Deck(decks);
        this.kitty = [];
        
        return this;
    }

    changeUsername(player: string, user: string) {
        const playerInfo = this.state.info.get(player);
        if (!playerInfo) {return false;}
        playerInfo.username = user;
        return true;
    }

    finishDraw() {
        this.state.exchangingKitty = true; // kitty exchange time
        this.kitty = this.deck.unload(); // get kitty cards
        this.state.draw = false;
        this.state.turn = this.state.dealer;
        this.state.leader = this.state.dealer;
        this.state.attackers = 1 - (this.state.dealer % 2);
        this.state.isThrow = false;
        this.state.winner = this.state.dealer;
        this.state.declaredCopies = 0; // reset for next round
    }

    speedDraw() {
        if (this.state.over || !this.state.draw) {return false;}

        while (this.drawCard(this.state.players[this.state.turn])) {}

        return true;
    }

    drawCard(player: string) : boolean {

        if (this.state.over || !this.state.draw) {return false;} // not drawing phase
        const playerInfo = this.state.info.get(player);
        if (!playerInfo || playerInfo.index !== this.state.turn) {return false;} // wait your turn lil bro

        const card = this.deck.draw();
        if (!card) {return false;} // deck is empty, should never happen

        const hand = this.hands.get(player);
        if (!hand) {return false;} // should never happen

        hand.addCard(card);

        if (this.state.turn === 0) {this.state.cardsLeft++;}

        this.state.turn = (this.state.turn + 1) % this.state.players.length;

        if (this.state.turn === (this.state.round === 1 ? 0: this.state.dealer)) {
            if (this.state.cardsLeft === cardsPerPlayer(this.state.players.length, this.state.decks)) {
                this.finishDraw();
            }
        }

        return true;
    }

    private setTrump(index: number, copies: number, suit: Suit) : boolean {
        this.state.trump.suit = suit;
        this.state.declarer = index;
        this.state.declaredCopies = copies;
        if (this.state.round === 1) {this.state.dealer = index;} // 当庄
        return true;
    }

    callTrump(player: string, trump: Trump) : boolean {

        if (this.state.over || !this.state.draw || !trump.suit) {return false;}

        const playerInfo = this.state.info.get(player);
        if (!playerInfo) {return false;}



        const hand = this.hands.get(player);
        if (!hand) {return false;} // should never happen

        if (trump.suit === "jokers"){ // joker declaration
            const joker_s : number = hand.countCard({ suit: "jokers", rank: 1 });
            const joker_b : number = hand.countCard({ suit: "jokers", rank: 2 });

            // every copy of one joker, or at least half the copies of each
            const { decks } = this.state;
            if (Math.max(joker_s, joker_b) === decks || Math.min(joker_s, joker_b) >= decks / 2) {
                return this.setTrump(playerInfo.index, decks, "jokers");
            }

            return false;
        }
        
        if (this.state.trump.rank !== trump.rank) {return false;} // only call same rank

        const copies: number = hand.countCard({ suit: trump.suit, rank: trump.rank });
        if (copies > this.state.declaredCopies) {return this.setTrump(playerInfo.index, copies, trump.suit);} // regular declaration

        return false;
    }

    exchangeKitty(player: string, give: Card[], receive: Card[]) : boolean {
        
        if (this.state.over || !this.state.exchangingKitty) {return false;}
        const playerInfo = this.state.info.get(player);
        if (!playerInfo || playerInfo.index !== this.state.turn) {return false;}

        if (give.length !== receive.length) {return false;} // must exchange same number of cards


        const hand = this.hands.get(player);
        if (!hand) {return false;} // should never happen

        const igive = SJComp.playToInfo({ cards: give, suit: null }, this.state.trump);
        const ihand = SJComp.handToInfo(hand, this.state.trump);

        const ireceive = SJComp.playToInfo({ cards: receive, suit: null }, this.state.trump);
        const ikitty = SJComp.playToInfo({ cards: this.kitty, suit: null }, this.state.trump);

        if (!SJComp.isSubset(igive, ihand)) {return false;} // must give cards in hand
        if (!SJComp.isSubset(ireceive, ikitty.ihand)) {return false;} // must receive cards in kitty

        for (const card of give){
            hand.removeCard(card);
            ikitty.ihand.hand.addCard(card);
        }

        for (const card of receive){
            hand.addCard(card);
            ikitty.ihand.hand.removeCard(card);
        }

        this.kitty = SJConv.handToCards(ikitty.ihand.hand, null); // convert back to array

        this.state.exchangingKitty = false; // time to play!

        return true;
    }

    /** Lead a single group, or follow. */
    tryPlay(player: string, play: Play) : boolean {
        return this.playCards(player, play, false);
    }

    /** Lead several groups at once, or follow. */
    tryThrow(player: string, play: Play) : boolean {
        return this.playCards(player, play, true);
    }

    private playCards(player: string, play: Play, throwing: boolean) : boolean {

        if (this.state.over || this.state.draw || this.state.exchangingKitty) {return false;}
        const playerInfo = this.state.info.get(player);
        if (!playerInfo || playerInfo.index !== this.state.turn) {return false;}

        if (play.cards.length === 0) {return false;} // must play at least one card

        const hand = this.hands.get(player);
        if (!hand) {return false;} // should never happen

        const { trump } = this.state;
        const leading = this.state.turn === this.state.leader;
        const ihand : IHand = SJComp.handToInfo(hand, trump);
        const ilead : IPlay = SJComp.playToInfo(leading ? nullPlay() : this.getPlay(this.state.leader), trump);
        let iplay : IPlay = SJComp.playToInfo(play, trump);

        if (leading && throwing && iplay.groups.length > 1) {
            if (!SJComp.isThrowValid(iplay, ihand, trump)) {return false;}

            const others = [...this.hands].filter(([name]) => name !== player).map(([, other]) => other);
            const beaten = SJComp.getBeatenGroup(iplay, others, trump);
            if (beaten) { // only the beaten group is played, and the trick goes on from there
                iplay = SJComp.playToInfo({ cards: groupCards(beaten), suit: null }, trump);
                const thrower_attacks = playerInfo.index % 2 === this.state.attackers;
                this.state.score += thrower_attacks ? -THROW_PENALTY : THROW_PENALTY;
            }
            this.state.isThrow = !beaten;
        } else if (!SJComp.isPlayValid(iplay, ilead, ihand, trump)) {return false;}

        if (leading) {this.clearPlays();}

        const iwinning : IPlay = SJComp.playToInfo(leading ? nullPlay() : this.getPlay(this.state.winner), trump);
        if (SJComp.isPlayBigger(iplay, iwinning, trump, ilead)) {this.state.winner = playerInfo.index;}

        playerInfo.play = iplay.play;
        for (const card of iplay.play.cards) {
            hand.removeCard(card);
            this.state.points += SJCore.pointValue(card);
        }

        this.state.turn = (this.state.turn + 1) % this.state.players.length;

        if (this.state.turn === this.state.leader) {this.endTrick();}

        return true;
    }

    /** What the player in this seat has put down this trick. */
    private getPlay(seat: number) : Play {
        return this.state.info.get(this.state.players[seat])?.play ?? nullPlay();
    }

    private clearPlays() : void {
        for (const info of this.state.info.values()) {info.play = null;}
    }

    private endTrick() : void {


        const team: number = this.state.winner % 2;
        
        if (team === this.state.attackers) {this.state.score += this.state.points;} // attacking team wins the trick, add points to score

        this.state.points = 0;

        const winning : Play = this.getPlay(this.state.winner);

        this.state.cardsLeft -= winning.cards.length;

        for (const player of this.state.players){
            const pInfo = this.state.info.get(player);
            if (!pInfo) {continue;}
            for (const card of pInfo.play?.cards || []) {this.state.discard.push(card);}
        }

        this.state.isThrow = false; // reset for next trick

        if (this.state.cardsLeft === 0) {
            // endRound sets up the next deal (turn, dealer, discard pile), so it must have the
            // last word: running the lines below afterwards would hand the deal to whoever won
            // the final trick instead of the new dealer
            this.endRound(team === this.state.attackers ? winning.cards.length * 2 : 0);
            return;
        }

        this.state.leader = this.state.winner; // winner of the trick starts the next trick
        this.state.turn = this.state.leader;
    }

    private swapTeams() : void {
        
        this.state.attackers = 1 - this.state.attackers;

        // swap trumps
        const temp : Rank = this.state.trump.rank;
        this.state.trump.rank = this.state.otherRank;
        this.state.otherRank = temp;
    }

    private endRound(kittyMultiplier: number) : void {

        // calculate kitty points
        const kitty: number = this.kitty.reduce((sum, card) => sum + SJCore.pointValue(card), 0);

        this.state.score += kitty * kittyMultiplier;


        const { decks } = this.state;

        if (this.state.score >= decks * 40) { // attacker win
            this.swapTeams();
            if (this.state.score >= decks * 60) {this.state.trump.rank++;}
            if (this.state.score >= decks * 80) {this.state.trump.rank++;}
            if (this.state.score >= decks * 100) {this.state.trump.rank++;}
            this.state.dealer++;
        } else { // defender win
            this.state.trump.rank++;
            if (this.state.score < decks * 20) {this.state.trump.rank++;}
            if (this.state.score <= 0) {this.state.trump.rank++;} // throw penalties can take it below 0
            this.state.dealer += 2;
        }

        if (this.state.trump.rank > 14) {this.endGame();}

        this.state.round++;

        this.state.score = 0;
        
        this.state.cardsLeft = 0;

        this.deck = new Deck(this.state.decks); // reset deck

        for (const player of this.state.players) {this.hands.set(player, new Hand());} // reset hands

        this.kitty = [];

        this.state.draw = true;

        this.state.dealer %= this.state.players.length; // new dealer

        this.state.turn = this.state.dealer;
        this.state.leader = this.state.dealer;
        this.state.winner = this.state.dealer;

        this.state.declarer = this.state.dealer;

        this.state.trump.suit = null; // a suit is only trump for the round it was declared in

        this.clearPlays(); // the last trick of the old round

        this.state.discard = []; // the advisor reads this as "cards already seen this round"
    }

    endGame() : void {
        this.state.over = true;
    }

    setPaused(paused: boolean) : void {
        this.state.paused = paused;
    }

    getState() : GameState {
        return this.state;
    }

    getHand(player: string) : Hand | null {
        const hand = this.hands.get(player);
        return hand ? hand : null;
    }

    getDeck() : Deck {
        return this.deck;
    }
    
    getKitty(player: string) : Card[] | null {

        if (this.state.players[this.state.dealer] !== player) {return null;} // not allowed to view cards
        return this.kitty;
    }
}

export function baseGame(): Game {
    const state: GameState = {
        id: "",
        revision: 0,
        round: 1,
        players: [],
        decks: 1,
        info: new Map(),
        attackers: 0,
        draw: true,
        declaredCopies: 0,
        declarer: 0,
        dealer: 0,
        trump: { suit: null, rank: 2 },
        otherRank : 2,
        turn: 0,
        score: 0,
        points: 0,
        leader: 0,
        isThrow: false,
        winner: 0,
        cardsLeft: 0,
        over: false,
        exchangingKitty: false,
        paused: false,
        discard: [],
    };

    return new Game(state, new Map(), new Deck(1), []);
}