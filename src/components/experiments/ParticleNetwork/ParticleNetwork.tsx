import { useRef, useEffect, useCallback, memo, type PointerEvent } from "react";
import { animate, useCanvas } from "/src/services/canvas";
import { Particle } from "/src/entities/particle";

const POINTER_PULL = 0.12;

interface ParticleNetworkProps {
    numParticles: number;
    connectionDistance: number;
    particleRadius?: number;
    speed?: number;
    pointerRadius?: number;
    pointerStrength?: number;
    interactive?: boolean;
}

export default memo(function ParticleNetwork({
    numParticles,
    connectionDistance,
    particleRadius = 2,
    speed = 0.5,
    pointerRadius = 60,
    pointerStrength = 0.3,
    interactive = false,
}: ParticleNetworkProps) {

    const particlesRef = useRef<Particle[]>([]);
    const pointerRef = useRef({ x: 0, y: 0, active: false, down: false });

    const draw = useCallback((ctx: CanvasRenderingContext2D, width: number, height: number) => {

        /** Particles near the pointer move to it, or away from it while it is pressed. */
        const followPointer = (p: Particle, dt: number): void => {
            const { x, y, active, down } = pointerRef.current;
            const dx = p.x - x;
            const dy = p.y - y;
            const distance = Math.hypot(dx, dy);
            if (!interactive || !active || distance === 0 || distance >= pointerRadius) {return;}
            const closeness = Math.min(0.8, 1 - distance / pointerRadius);
            const pull = pointerStrength * closeness ** 2 * POINTER_PULL * dt * (down ? 1 : -1);
            p.vx += dx / distance * pull;
            p.vy += dy / distance * pull;
        };

        const limitSpeed = (p: Particle): void => {
            const factor = Math.min(1, 2 * speed / Math.hypot(p.vx, p.vy));
            p.vx *= factor;
            p.vy *= factor;
        };

        // Cells wider than a connection, so that only neighboring cells have to be compared.
        const cellSize = Math.max(10, Math.ceil(connectionDistance * 1.5));
        const cols = Math.ceil(width / cellSize);
        const rows = Math.ceil(height / cellSize);
        const cellOf = (p: Particle): [number, number] => [
            Math.min(cols - 1, Math.max(0, Math.floor(p.x / cellSize))),
            Math.min(rows - 1, Math.max(0, Math.floor(p.y / cellSize))),
        ];

        const connect = (a: Particle, b: Particle): void => {
            const distance = Math.hypot(a.x - b.x, a.y - b.y);
            if (distance === 0 || distance >= connectionDistance) {return;}
            ctx.globalAlpha = 1 - distance / connectionDistance;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
        };

        const step = (dt: number): void => {
            ctx.clearRect(0, 0, width, height);
            const cells = new Map<number, Particle[]>();
            for (const p of particlesRef.current) {
                followPointer(p, dt);
                limitSpeed(p);
                p.move(dt, ctx.canvas);
                p.draw(ctx);

                const [col, row] = cellOf(p);
                const cell = cells.get(row * cols + col);
                if (cell) {cell.push(p);} else {cells.set(row * cols + col, [p]);}
            }

            for (const p of particlesRef.current) {
                const [col, row] = cellOf(p);
                for (let r = row - 1; r <= row + 1; r++) {
                    for (let c = Math.max(0, col - 1); c <= Math.min(cols - 1, col + 1); c++) {
                        for (const other of cells.get(r * cols + c) ?? []) {connect(p, other);}
                    }
                }
            }
            ctx.globalAlpha = 1;
        };

        ctx.lineWidth = 0.5;
        step(0);
        let lastTime = performance.now();
        return animate(now => {
            step(now - lastTime);
            lastTime = now;
        });
    }, [interactive, connectionDistance, pointerRadius, pointerStrength, speed]);

    const canvasRef = useCanvas(draw);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) {return;}
        const particles = particlesRef.current;
        for (const p of particles) {
            p.radius = particleRadius;
            p.s = Math.random() * speed;
            const factor = p.s / Math.hypot(p.vx, p.vy);
            p.vx *= factor;
            p.vy *= factor;
        }
        while (particles.length < numParticles) {particles.push(new Particle(canvas, speed, particleRadius));}
        particles.length = numParticles;
    }, [canvasRef, numParticles, particleRadius, speed, connectionDistance]);

    // Hold still for a moment after any change.
    useEffect(() => {
        for (const p of particlesRef.current) {p.addFreeze();}
    }, [numParticles, particleRadius, speed, connectionDistance, pointerRadius, pointerStrength]);

    const handlePointerMove = (event: PointerEvent<HTMLCanvasElement>): void => {
        const box = event.currentTarget.getBoundingClientRect();
        pointerRef.current.x = event.clientX - box.left;
        pointerRef.current.y = event.clientY - box.top;
        pointerRef.current.active = true;
    };

    return (
        <canvas
            ref={canvasRef}
            className="canvas-fill"
            style={{ touchAction: interactive ? "none" : "auto" }}
            aria-hidden="true"
            onPointerMove={handlePointerMove}
            onPointerLeave={() => { pointerRef.current.active = false; }}
            onPointerDown={() => { pointerRef.current.down = true; }}
            onPointerUp={() => { pointerRef.current.down = false; }}
        />
    );
});
