import { useState, useEffect, useImperativeHandle, useCallback } from "react";
import type { Ref } from "react";

import Card from '/src/components/tools/Card/Card';

import './Hand.css';

import type * as CardCore from "/src/entities/card";

const CARD_WIDTH = 100;
const OVERLAP = 24; // how much of each covered card still shows

interface HandProps {
    cards: CardCore.Card[];
    className?: string;
    ref?: Ref<HandRef>;
}

export interface HandRef {
    getActiveCards: () => CardCore.Card[];
}

export default function Hand({ cards, className = "", ref }: HandProps) {

    const handKey = cards.map(card => `${card.suit}:${String(card.rank)}`).join("|");

    const [bactive, setBactive] = useState<boolean[]>([]);

    useImperativeHandle(ref, () => ({
        getActiveCards: () => bactive.length === cards.length ? cards.filter((_, index) => bactive[index]) : [],
    }));

    useEffect(() => {
        setBactive(new Array(cards.length).fill(false));
    }, [handKey, cards.length]);

    const handleClick = useCallback((index: number, active: boolean) => {
        setBactive(prev => {
            if (index < 0 || index >= prev.length) {return prev;}
            prev[index] = active;
            return [...prev];
        });
    }, []);

    return (
        <div className={`card-hand__wrapper ${className}`.trim()}>
            <div className="card-hand" key={handKey} style={{ width: Math.max(0, cards.length - 1) * OVERLAP + CARD_WIDTH }}>
                {cards.map((card, index) => (
                    <div key={index} style={{ zIndex: index, transform: `translateX(${String(index * OVERLAP)}px)` }}>
                        <Card card={card} pos={index} onClick={handleClick} />
                    </div>
                ))}
            </div>
        </div>
    );
}
