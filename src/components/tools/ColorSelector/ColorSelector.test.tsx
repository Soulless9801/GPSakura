// @vitest-environment jsdom
import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import ColorSelector from "./ColorSelector";

const onChange = vi.fn();
function Page() {
    const [color, setColor] = useState("#ff0000");
    return <ColorSelector label="Wood" value={color} onChange={value => { onChange(value); setColor(value); }} />;
}

beforeEach(() => {
    onChange.mockClear();
    let held = false;
    Object.assign(HTMLElement.prototype, {
        setPointerCapture: () => { held = true; },
        hasPointerCapture: () => held,
    });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 100, height: 100 } as DOMRect);
});

it("picks a color by dragging, and keeps the hue while the color is black", () => {
    const { container } = render(<Page />);
    const surface = container.querySelector(".colorSelectorPickerSurface") as Element;
    const hue = container.querySelector(".colorSelectorHueSlider") as Element;

    fireEvent.pointerMove(surface, { clientX: 50, clientY: 50 });
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.pointerDown(hue, { clientX: 50 });
    expect(onChange).toHaveBeenLastCalledWith("#00ffff");
    fireEvent.pointerDown(surface, { clientX: 100, clientY: 100 });
    expect(onChange).toHaveBeenLastCalledWith("#000000");
    fireEvent.pointerMove(surface, { clientX: 100, clientY: 0 });
    expect(onChange).toHaveBeenLastCalledWith("#00ffff");
});

it("takes a typed hex color or channel, and ignores text that is not a color", () => {
    render(<Page />);
    const [hex, red] = screen.getAllByRole("textbox", { hidden: true });
    fireEvent.change(hex, { target: { value: "nope" } });
    fireEvent.blur(hex);
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(hex, { target: { value: "#102030" } });
    fireEvent.blur(hex);
    expect(onChange).toHaveBeenLastCalledWith("#102030");
    fireEvent.change(red, { target: { value: "255" } });
    fireEvent.blur(red);
    expect(onChange).toHaveBeenLastCalledWith("#ff2030");
});
