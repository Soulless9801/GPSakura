import { useRef, useEffect, useImperativeHandle, memo, type Ref } from "react";
import { animate } from "/src/services/canvas";
import { rgbToCss, readColor } from "/src/utils/colors";
import { debounce } from "/src/utils/debounce";
import { observeElementSize } from "/src/utils/resize";

/** Cells on each side of the grid; the canvas shows its middle. */
const SIZE = 200;
const CELL_PIXELS = 20;
const BORDER = 1;
const GRID_FADE_MS = 300;

interface GameRules {
	survive: number[];
	birth: number[];
}

interface GameOfLifeProps {
	ref?: Ref<GameOfLifeRef>;
	speed: number;
	zoom: number;
	rules: GameRules;
	running: boolean;
	showGrid: boolean;
	interactive: boolean;
}

export interface GameOfLifeRef {
	clear: () => void;
	step: () => void;
	randomize: () => void;
}

function nextGeneration(grid: Uint8Array<ArrayBuffer>, rules: GameRules): Uint8Array<ArrayBuffer> {
	return grid.map((alive, index) => {
		const row = Math.floor(index / SIZE);
		const col = index % SIZE;
		let neighbors = -alive;
		for (let r = Math.max(0, row - 1); r <= Math.min(SIZE - 1, row + 1); r++) {
			for (let c = Math.max(0, col - 1); c <= Math.min(SIZE - 1, col + 1); c++) {
				neighbors += grid[r * SIZE + c];
			}
		}
		return (alive ? rules.survive : rules.birth).includes(neighbors) ? 1 : 0;
	});
}

export default memo(function GameOfLife({ ref, speed, zoom, rules, running, showGrid, interactive }: GameOfLifeProps) {

	const wrapperRef = useRef<HTMLDivElement>(null);
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const gridRef = useRef(new Uint8Array(SIZE * SIZE));
	const gridOpacityRef = useRef(showGrid ? 1 : 0);

	useImperativeHandle(ref, () => ({
		clear() { gridRef.current.fill(0); },
		step() { if (!running) {gridRef.current = nextGeneration(gridRef.current, rules);} },
		randomize() { gridRef.current = gridRef.current.map(() => Math.random() < 0.18 ? 1 : 0); },
	}), [running, rules]);

	useEffect(() => {
		const canvas = canvasRef.current;
		const wrapper = wrapperRef.current;
		const ctx = canvas?.getContext("2d");
		if (!canvas || !wrapper || !ctx) {return;}

		const cell = Math.floor(CELL_PIXELS * zoom / 100);
		const interval = 1000 / speed;
		let cols = 0, rows = 0;
		let [primary, secondary] = readColor();

		/** Fits whole cells only, so the canvas is a little smaller than its box. */
		const resize = () => {
			const box = wrapper.getBoundingClientRect();
			cols = Math.min(SIZE, Math.floor(box.width / cell));
			rows = Math.min(SIZE, Math.floor(box.height / cell));
			const width = cols * cell + BORDER;
			const height = rows * cell + BORDER;
			const scale = window.devicePixelRatio || 1;
			canvas.width = width * scale;
			canvas.height = height * scale;
			canvas.style.width = `${String(width)}px`;
			canvas.style.height = `${String(height)}px`;
			ctx.setTransform(scale, 0, 0, scale, 0, 0);
		};

		const indexOf = (row: number, col: number) =>
			(row + Math.floor((SIZE - rows) / 2)) * SIZE + col + Math.floor((SIZE - cols) / 2);

		const draw = () => {
			const width = cols * cell + BORDER;
			const height = rows * cell + BORDER;
			ctx.clearRect(0, 0, width, height);

			ctx.fillStyle = rgbToCss(primary);
			for (let row = 0; row < rows; row++) {
				for (let col = 0; col < cols; col++) {
					if (gridRef.current[indexOf(row, col)]) {ctx.fillRect(col * cell, row * cell, cell, cell);}
				}
			}

			ctx.strokeStyle = rgbToCss(secondary);
			ctx.lineWidth = BORDER;
			ctx.globalAlpha = gridOpacityRef.current;
			ctx.beginPath();
			for (let col = 0; col <= cols; col++) {
				ctx.moveTo(col * cell + 0.5, 0);
				ctx.lineTo(col * cell + 0.5, height);
			}
			for (let row = 0; row <= rows; row++) {
				ctx.moveTo(0, row * cell + 0.5);
				ctx.lineTo(width, row * cell + 0.5);
			}
			ctx.stroke();
			ctx.globalAlpha = 1;
		};

		let lastTime = performance.now();
		let waited = 0;
		const stop = animate(now => {
			const dt = Math.min(now - lastTime, interval);
			lastTime = now;
			if (running) {waited += dt;}
			if (waited >= interval) {
				gridRef.current = nextGeneration(gridRef.current, rules);
				waited = 0;
			}
			const fade = (showGrid ? dt : -dt) / GRID_FADE_MS;
			gridOpacityRef.current = Math.min(1, Math.max(0, gridOpacityRef.current + fade));
			draw();
		});

		const cellAt = (event: PointerEvent): number | null => {
			const box = canvas.getBoundingClientRect();
			const col = Math.floor((event.clientX - box.left) / box.width * cols);
			const row = Math.floor((event.clientY - box.top) / box.height * rows);
			return row >= 0 && row < rows && col >= 0 && col < cols ? indexOf(row, col) : null;
		};
		let pointerDown = false;
		const handlePointerDown = (event: PointerEvent): void => {
			pointerDown = true;
			const index = cellAt(event);
			if (interactive && index !== null) {gridRef.current[index] ^= 1;}
		};
		const handlePointerMove = (event: PointerEvent): void => {
			if (!interactive || !pointerDown) {return;}
			const index = cellAt(event);
			if (index !== null) {gridRef.current[index] = 1;}
		};
		const handlePointerUp = (): void => { pointerDown = false; };
		const repaint = (): void => {
			[primary, secondary] = readColor();
			draw();
		};

		resize();
		const debouncedResize = debounce(resize, 150);
		const stopObserving = observeElementSize(wrapper, debouncedResize);
		canvas.addEventListener("pointerdown", handlePointerDown);
		window.addEventListener("pointermove", handlePointerMove);
		window.addEventListener("pointerup", handlePointerUp);
		window.addEventListener("themeStorage", repaint);
		return () => {
			stop();
			debouncedResize.cancel();
			stopObserving();
			canvas.removeEventListener("pointerdown", handlePointerDown);
			window.removeEventListener("pointermove", handlePointerMove);
			window.removeEventListener("pointerup", handlePointerUp);
			window.removeEventListener("themeStorage", repaint);
		};
	}, [speed, zoom, rules, running, showGrid, interactive]);

	return (
		<div ref={wrapperRef} className="canvas-fill" style={{
			display: "flex", justifyContent: "center", alignItems: "center", touchAction: interactive ? "none" : "auto",
		}}>
			<canvas ref={canvasRef} />
		</div>
	);
});
