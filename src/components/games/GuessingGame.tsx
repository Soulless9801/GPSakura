import type { ReactNode } from "react";
import DemoFrame from "/src/components/tools/DemoFrame/DemoFrame";
import Modal from "/src/components/tools/Modal/Modal";
import TextParser from "/src/components/tools/TextParser/TextParser";

interface GuessingGameProps {
    target: ReactNode;
    guess: ReactNode;
    sideBySide?: boolean;
    rules: string;
    stats: string;
    guesses: number;
    win: boolean;
    onGuess: () => void;
    onRandomize: () => void;
    children: ReactNode;
}

/** The target next to the last guess, and beside them the inputs (`children`) and buttons. */
export default function GuessingGame({ target, guess, sideBySide = false, rules, stats, guesses, win, onGuess, onRandomize, children }: GuessingGameProps) {
    return (
        <div className="demo-layout">
            <div className={`demo-display-pair ${sideBySide ? "demo-display-pair--columns" : ""}`}>
                <DemoFrame>{target}</DemoFrame>
                <DemoFrame>{guess}</DemoFrame>
            </div>
            <div className="ui-panel ui-stack demo-controls">
                <div className="row g-3">
                    <Modal title="Rules" description={<TextParser text={rules} />} buttonText="Rules" />
                </div>
                {children}
                <div className="row g-3 demo-row">
                    <div className="col-6">
                        <button className="ui-full-width" onClick={onGuess}>Guess</button>
                    </div>
                    <div className="col-6">
                        <span style={{ color: win ? "var(--color-success)" : "var(--color-text)" }}>Guesses: {guesses}</span>
                    </div>
                </div>
                <div className="row g-3 demo-row">
                    <div className="col-6">
                        <button className="ui-full-width" onClick={onRandomize}>Randomize</button>
                    </div>
                    <div className="col-6">
                        <Modal title="Statistics" description={<TextParser text={stats} />} buttonText="Statistics" buttonClassName="ui-full-width" />
                    </div>
                </div>
            </div>
        </div>
    );
}
