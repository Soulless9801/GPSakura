import { useCallback } from "react";
import { animate, useCanvas } from "/src/services/canvas";

export interface ChaosPoint {
    x: number;
    y: number;
    z: number;
}

export interface ChaosAttractor {
    params: Record<string, number>;
    step: (x: number, y: number, z: number, params: Record<string, number>) => [number, number, number];
    speedFactor: number;
    scaleFactor: number;
    start: ChaosPoint;
    view: ChaosPoint;
}

interface ChaosProps {
    attractor: ChaosAttractor;
    pitch: number;
    yaw: number;
    speed: number;
}

export default function Chaos({ attractor, pitch, yaw, speed }: ChaosProps) {
    const draw = useCallback((ctx: CanvasRenderingContext2D, width: number, height: number) => {
        const { params, scaleFactor, speedFactor } = attractor;
        let { x, y, z } = attractor.start;
        let lastTime = performance.now();

        const cosPitch = Math.cos(pitch), sinPitch = Math.sin(pitch);
        const cosYaw = Math.cos(yaw), sinYaw = Math.sin(yaw);
        const project = (): [number, number] => [
            width / 2 + (x * cosYaw + z * sinYaw) * scaleFactor,
            height / 2 + (y * cosPitch - (z * cosYaw - x * sinYaw) * sinPitch) * scaleFactor,
        ];

        return animate(now => {
            const dt = Math.min((now - lastTime) / speedFactor * speed, 0.001);
            lastTime = now;

            ctx.beginPath();
            ctx.moveTo(...project());
            for (let i = 0; i < 200; i++) {
                const [dx, dy, dz] = attractor.step(x, y, z, params);
                x += dx * dt;
                y += dy * dt;
                z += dz * dt;
                ctx.lineTo(...project());
            }
            ctx.stroke();
        });
    }, [attractor, pitch, yaw, speed]);

    return <canvas ref={useCanvas(draw, { recolor: true, maxScale: 2 })} className="canvas-fill" />;
}
