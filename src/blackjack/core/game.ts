import { Hand } from "/src/blackjack/core/entities";
import type { Card } from "/src/blackjack/core/entities";

/** How many cards each side shows: with the deck, that is all it takes to rebuild a game. */
export type GameData = {
    player_cards: number;
    dealer_cards: number;
};

export class Game {

    private deck: Card[]; // dealt from the end

    private playerHand = new Hand();
    private dealerHand = new Hand();

    private purgatory: Card; // hole card

    private playerFinished: boolean = true;
    private dealerFinished: boolean = false;

    static dealerCondition(hand: Hand): boolean {
        return hand.getHandValue() < 17;
    }

    /** `deck` is the full shuffled deck. The server shuffles it, in a way the browser cannot repeat. */
    constructor(data: GameData, deck: Card[]) {

        this.deck = [...deck];

        let rem_player = data.player_cards;
        let rem_dealer = data.dealer_cards;

        const faceUpCard = this.deck.pop();
        const holeCard = this.deck.pop();
        if (!faceUpCard || !holeCard) {throw new Error("Unable to deal blackjack cards");}
        this.dealerHand.addCard(faceUpCard); // face up card
        this.purgatory = holeCard; // hole card

        if (rem_dealer > 1) { // dealer turn
            rem_dealer -= 2;
            this.dealerHand.addCard(this.purgatory);
        } else {
            rem_dealer = 0; // not dealer turn
            this.playerFinished = false;
        }

        while (rem_player > 0 || rem_dealer > 0) {
            const card = this.deck.pop();
            if (!card) {break;} // should never happen
            if (rem_player > 0) {
                this.playerHand.addCard(card);
                rem_player--;
            } else {
                this.dealerHand.addCard(card);
                rem_dealer--;
            }
        }

        if (!Game.dealerCondition(this.dealerHand)) {this.dealerFinished = true;}
    }

    playerHit(): boolean {
        if (this.playerFinished || this.checkNotLoser()) {return false;}
        const card = this.deck.pop();
        if (!card) {return false;} // should never happen
        this.playerHand.addCard(card);
        return true;
    }

    playerStand(): boolean {
        if (this.playerFinished || this.checkNotLoser()) {return false;}
        this.playerFinished = true;
        this.dealerHand.addCard(this.purgatory);
        while (this.dealerPlay()) {continue;} // continuous dealer play
        return true;
    }

    dealerPlay(): boolean {
        if (!this.playerFinished || this.dealerFinished || this.checkNotLoser()) {return false;}
        if (Game.dealerCondition(this.dealerHand)) {
            const card = this.deck.pop();
            if (!card) {return false;} // should never happen
            this.dealerHand.addCard(card);
        } else {this.dealerFinished = true;} // dealer stands
        return true;
    }

    checkNotLoser(): "player" | "dealer" | null {

        const playerValue = this.playerHand.getHandValue();
        const dealerValue = this.dealerHand.getHandValue();
        
        if (playerValue > 21) {return "dealer";}
        if (dealerValue > 21) {return "player";}

        return null;
    }

    checkOver(): boolean {
        return this.checkNotLoser() !== null || (this.playerFinished && this.dealerFinished);
    }

    checkWinner(): "player" | "dealer" | "tie" {

        const notLoser = this.checkNotLoser();
        if (notLoser) {return notLoser;}

        const playerValue = this.playerHand.getHandValue();
        const dealerValue = this.dealerHand.getHandValue();

        if (playerValue > dealerValue) {return "player";}
        if (dealerValue > playerValue) {return "dealer";}
        
        return "tie";
    }

    getGameData(): GameData {
        return {
            player_cards: this.playerHand.getCardCount(),
            dealer_cards: this.dealerHand.getCardCount(),
        };
    }

    getPlayerHand(): Hand {
        return this.playerHand;
    }

    getDealerHand(): Hand {
        return this.dealerHand;
    }
}
