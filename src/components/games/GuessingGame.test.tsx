// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import ColorPickerDemo from "./ColorPicker/ColorPickerDemo";
import FreqGuesserDemo from "./FreqGuesser/FreqGuesserDemo";

const press = (name: string) => { fireEvent.click(screen.getByRole("button", { name })); };
const type = (input: number, value: number) => {
    const field = screen.getAllByRole("textbox")[input];
    fireEvent.change(field, { target: { value: String(value) } });
    fireEvent.blur(field);
};
const saved = (key: string) => localStorage.getItem(key);

beforeEach(() => {
    localStorage.clear();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});

it("color game: counts a win once, and a new color after a win is not a give-up", () => {
    vi.spyOn(Math, "random").mockReturnValue(0.2); // the target is 51, 51, 51
    render(<ColorPickerDemo />);

    press("Guess");
    for (const channel of [0, 1, 2]) {type(channel, 51);}
    press("Guess");
    press("Guess");
    expect(screen.getByText("Guesses: 2")).toBeTruthy();
    expect([saved("colorPickerCount"), saved("colorPickerSum")]).toEqual(["1", "2"]);

    press("Randomize");
    expect(screen.getByText("Guesses: 0")).toBeTruthy();
    expect(screen.getAllByRole<HTMLInputElement>("textbox").map(field => field.value)).toEqual(["0", "0", "0"]);
    expect(saved("colorPickerGiveUp")).toBe("0");
    press("Randomize");
    expect(saved("colorPickerGiveUp")).toBe("1");
});

it("frequency game: accepts the right components in any order", () => {
    const randoms = [0.4, 0.25, 0.9, 0.65]; // a, f of each component: 2, 3 and 3, 7
    let next = 0;
    vi.spyOn(Math, "random").mockImplementation(() => randoms[next++ % randoms.length]);
    render(<FreqGuesserDemo />);

    // The first field is the number of components.
    [3, 7, 2, 3].forEach((value, i) => { type(i + 1, value); });
    press("Guess");
    expect([saved("freqGuesserCount"), saved("freqGuesserSum")]).toEqual(["1", "1"]);
});
