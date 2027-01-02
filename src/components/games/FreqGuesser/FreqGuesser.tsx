import { useCallback } from "react";
import { useCanvas } from "/src/services/canvas";
import { readColor, rgbToCss } from "/src/utils/colors";

interface FreqGuesserProps {
    signal: Float32Array;
    components: number;
}

export default function FreqGuesser({ signal, components }: FreqGuesserProps) {
    const draw = useCallback((ctx: CanvasRenderingContext2D, width: number, height: number) => {
        const middle = height / 2;
        const [primary, secondary] = readColor().map(rgbToCss);
        ctx.lineWidth = 2;

        // The axes, with a tick for every component above and below the middle.
        ctx.strokeStyle = secondary;
        ctx.globalAlpha = 0.4;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(0, height);
        ctx.moveTo(0, middle);
        ctx.lineTo(width, middle);
        for (let i = -components; i <= components; i++) {
            const y = middle + middle / components * i;
            ctx.moveTo(0, y);
            ctx.lineTo(5, y);
        }
        ctx.stroke();
        ctx.globalAlpha = 1;

        ctx.strokeStyle = primary;
        ctx.beginPath();
        signal.forEach((value, i) => {
            ctx.lineTo(i / (signal.length - 1) * width, middle - value / (3 * components) * height * 0.4);
        });
        ctx.stroke();
        return undefined;
    }, [signal, components]);

    return <canvas ref={useCanvas(draw)} className="canvas-fill" />;
}
