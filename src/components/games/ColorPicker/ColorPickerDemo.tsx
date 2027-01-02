import { useState } from "react";
import { rgbToCss, type RGB } from "/src/utils/colors";
import { randomColor, defaultColor } from "/src/entities/color";
import { RGBInput } from "/src/components/tools/ColorSelector/ColorSelector";
import GuessingGame from "/src/components/games/GuessingGame";
import { useGuessStats } from "/src/components/games/useGuessStats";

const RULES = `
    Guess the RGB values for the color on the left!
    \n\n
    After each guess, you'll receive feedback on how close each of your RGB components is to the target color. Additionally, the color you guessed will be displayed to the right of the target color.
    \n\n
    Feedback Legend:
    \n\n
    - Green: Exact $\\left(\\pm 0\\right)$
    \n\n
    - Yellow: Adjacent $\\left(\\pm 10\\right)$
    \n\n
    - Orange: Close $\\left(\\pm 100\\right)$
    \n\n
    - Red: Cold $\\left(> 100\\right)$
    \n\n
    Use this feedback to adjust your guesses and try to find the exact color!
`;

function distanceColor(distance: number): string {
    if (distance === 0) {return "var(--color-success)";}
    if (distance < 10) {return "var(--color-caution)";}
    if (distance < 100) {return "var(--color-warning)";}
    return "var(--color-danger)";
}

const isSameColor = (a: RGB, b: RGB): boolean => a.every((value, channel) => value === b[channel]);

const Swatch = ({ color }: { color: RGB }) => <div className="canvas-fill" style={{ backgroundColor: rgbToCss(color) }} />;

export default function ColorPickerDemo() {

    const [target, setTarget] = useState(randomColor);
    const [draft, setDraft] = useState(defaultColor);
    const [guess, setGuess] = useState(defaultColor);
    const [guesses, setGuesses] = useState(0);
    const stats = useGuessStats("colorPicker");
    const win = guesses > 0 && isSameColor(guess, target);

    const submitGuess = () => {
        if (win) {return;}
        setGuess(draft);
        setGuesses(guesses + 1);
        if (isSameColor(draft, target)) {stats.recordWin(guesses + 1);}
    };

    const randomize = () => {
        if (!win) {stats.recordGiveUp();}
        setTarget(randomColor());
        setDraft(defaultColor());
        setGuess(defaultColor());
        setGuesses(0);
    };

    return (
        <GuessingGame
            target={<Swatch color={target} />}
            guess={<Swatch color={guess} />}
            sideBySide
            rules={RULES}
            stats={stats.summary}
            guesses={guesses}
            win={win}
            onGuess={submitGuess}
            onRandomize={randomize}
        >
            <div className="row g-3 demo-row">
                <RGBInput
                    value={draft}
                    onChange={setDraft}
                    getFieldStyle={channel => ({
                        borderColor: guesses === 0 ? "var(--color-text)" : distanceColor(Math.abs(target[channel] - guess[channel])),
                    })}
                />
            </div>
        </GuessingGame>
    );
}
