import { useEffect, useMemo, useState } from "react";
import { useStoredState } from "/src/utils/storage";
import { generateTimeArray, composeSignal, randomComponent, defaultComponent, type SignalComponent } from "/src/entities/signal";

import Form from "/src/components/tools/Form/Form";
import GuessingGame from "/src/components/games/GuessingGame";
import { useGuessStats } from "/src/components/games/useGuessStats";
import FreqGuesser from "./FreqGuesser";

const RULES = `
    Guess the component frequencies of the target signal displayed at the top!
    \n\n
    After each guess, the signal you guessed will be displayed below the target signal.
    \n\n
    Use this feedback to adjust your guess and try to find the exact frequencies!
`;

const TIMES = generateTimeArray(512, 1);

/** The same components in any order. */
function isSameSignal(a: SignalComponent[], b: SignalComponent[]): boolean {
    const sorted = (components: SignalComponent[]) => components.map(({ a, f }) => `${String(a)}_${String(f)}`).sort().join();
    return sorted(a) === sorted(b);
}

export default function FreqGuesserDemo() {

    const [components, setComponents] = useStoredState("freqGuesserComponents", 2);
    const [target, setTarget] = useState(() => Array.from({ length: components }, randomComponent));
    const [draft, setDraft] = useState(() => Array.from({ length: components }, defaultComponent));
    const [guess, setGuess] = useState(draft);
    const [guesses, setGuesses] = useState(0);
    const stats = useGuessStats("freqGuesser");
    const win = guesses > 0 && isSameSignal(guess, target);

    const targetSignal = useMemo(() => composeSignal(target, TIMES), [target]);
    const guessSignal = useMemo(() => composeSignal(guess, TIMES), [guess]);

    const submitGuess = () => {
        if (win) {return;}
        setGuess(draft);
        setGuesses(guesses + 1);
        if (isSameSignal(draft, target)) {stats.recordWin(guesses + 1);}
    };

    const randomize = () => {
        if (!win) {stats.recordGiveUp();}
        const blank = Array.from({ length: components }, defaultComponent);
        setTarget(Array.from({ length: components }, randomComponent));
        setDraft(blank);
        setGuess(blank);
        setGuesses(0);
    };

    useEffect(() => {
        randomize();
    }, [components]);

    const update = (index: number, change: Partial<SignalComponent>): void => {
        setDraft(prev => prev.map((component, i) => i === index ? { ...component, ...change } : component));
    };

    return (
        <GuessingGame
            target={<FreqGuesser signal={targetSignal} components={components} />}
            guess={<FreqGuesser signal={guessSignal} components={components} />}
            rules={RULES}
            stats={stats.summary}
            guesses={guesses}
            win={win}
            onGuess={submitGuess}
            onRandomize={randomize}
        >
            <div>
                <label className="me-2">Number of Components</label>
                <Form min={2} max={5} init={components} onChange={setComponents} />
            </div>
            <div className="row g-3 demo-row">
                {draft.map(({ a, f }, i) => (
                    <div key={i} className="row g-2">
                        <div className="col-6">
                            <label className="me-2">a</label>
                            <Form min={1} max={3} init={a} onChange={value => { update(i, { a: value }); }} />
                        </div>
                        <div className="col-6">
                            <label className="me-2">f</label>
                            <Form min={1} max={10} init={f} onChange={value => { update(i, { f: value }); }} />
                        </div>
                    </div>
                ))}
            </div>
        </GuessingGame>
    );
}
