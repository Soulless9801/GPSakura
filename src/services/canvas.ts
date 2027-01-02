import { useEffect, useRef, type RefObject } from 'react';
import { debounce } from '/src/utils/debounce';
import { observeElementSize } from '/src/utils/resize';
import { readColor, rgbToCss } from '/src/utils/colors';

/** Draws in CSS pixels on an empty canvas; an animation returns how to stop it. */
type Draw = (ctx: CanvasRenderingContext2D, width: number, height: number) => (() => void) | undefined;

interface CanvasOptions {
    /** On a theme change, recolor what is there instead of drawing it again. */
    recolor?: boolean;
    maxScale?: number;
}

/** Runs `draw` in the theme's color, and again when `draw`, the canvas's size or the theme changes. */
export function useCanvas(draw: Draw, { recolor = false, maxScale = Infinity }: CanvasOptions = {}): RefObject<HTMLCanvasElement | null> {
    const canvasRef = useRef<HTMLCanvasElement>(null);

    useEffect(() => {
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext('2d');
        if (!canvas || !ctx) {return;}
        let stop: ReturnType<Draw>;

        const measure = () => {
            const scale = Math.min(window.devicePixelRatio || 1, maxScale);
            return { scale, width: Math.floor(canvas.clientWidth * scale), height: Math.floor(canvas.clientHeight * scale) };
        };
        const setColor = () => { ctx.fillStyle = ctx.strokeStyle = rgbToCss(readColor()[0]); };
        const start = () => {
            stop?.();
            const { scale, width, height } = measure();
            canvas.width = width; // setting the size also clears the canvas
            canvas.height = height;
            ctx.setTransform(scale, 0, 0, scale, 0, 0);
            setColor();
            stop = draw(ctx, canvas.clientWidth, canvas.clientHeight);
        };
        const resize = debounce(() => {
            const { width, height } = measure();
            if (width !== canvas.width || height !== canvas.height) {start();}
        }, 150);
        const repaint = () => {
            if (!recolor) {start(); return;}
            setColor();
            ctx.globalCompositeOperation = 'source-in';
            ctx.fillRect(0, 0, canvas.clientWidth, canvas.clientHeight);
            ctx.globalCompositeOperation = 'source-over';
        };

        start();
        const stopObserving = observeElementSize(canvas, resize);
        window.addEventListener('themeStorage', repaint);
        return () => {
            stop?.();
            resize.cancel();
            stopObserving();
            window.removeEventListener('themeStorage', repaint);
        };
    }, [draw, recolor, maxScale]);

    return canvasRef;
}

/** Calls `frame` on every animation frame until stopped. */
export function animate(frame: (now: number) => void): () => void {
    let id = requestAnimationFrame(function next(now) {
        frame(now);
        id = requestAnimationFrame(next);
    });
    return () => { cancelAnimationFrame(id); };
}
