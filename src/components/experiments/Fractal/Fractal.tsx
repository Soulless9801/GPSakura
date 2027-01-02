import { useCallback } from "react";
import { animate, useCanvas } from "/src/services/canvas";

export type FractalType = "koch" | "sierpinski" | "fern" | "dragon" | "pythagoras";

interface FractalProps {
	type: FractalType;
	depth: number;
	speed: number;
	angle: number;
}

type Context = CanvasRenderingContext2D;
type Point = [x: number, y: number];

/** The corners of a triangle in the middle of the canvas: left, right and top. */
function triangle(width: number, height: number): [Point, Point, Point] {
	const size = Math.min(width, height) * 0.8;
	const cx = width / 2;
	const cy = height / 2 + size / 12;
	const base = cy + (Math.sqrt(3) / 6) * size;
	return [[cx - size / 2, base], [cx + size / 2, base], [cx, cy - (Math.sqrt(3) / 3) * size]];
}

/** Maps the points to the canvas: centered, and filling 90% of it. */
function fit(points: Point[], width: number, height: number): (point: Point) => Point {
	let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
	for (const [x, y] of points) {
		minX = Math.min(minX, x);
		maxX = Math.max(maxX, x);
		minY = Math.min(minY, y);
		maxY = Math.max(maxY, y);
	}
	const scale = 0.9 * Math.min(width / (maxX - minX), height / (maxY - minY));
	return ([x, y]) => [
		width / 2 + (x - (minX + maxX) / 2) * scale,
		height / 2 + (y - (minY + maxY) / 2) * scale,
	];
}

/** Keeps adding the next points, `speed` of them per frame. */
function scatter(ctx: Context, speed: number, next: () => Point): () => void {
	return animate(() => {
		ctx.beginPath();
		for (let i = 0; i < speed; i++) {ctx.rect(...next(), 1, 1);}
		ctx.fill();
	});
}

function drawKoch(ctx: Context, width: number, height: number, depth: number): void {
	const edge = ([ax, ay]: Point, [bx, by]: Point, iter: number): void => {
		if (iter === 0) {
			ctx.moveTo(ax, ay);
			ctx.lineTo(bx, by);
			return;
		}
		const dx = (bx - ax) / 3;
		const dy = (by - ay) / 3;
		const angle = Math.atan2(dy, dx) - Math.PI / 3;
		const length = Math.hypot(dx, dy);
		const start: Point = [ax + dx, ay + dy];
		const tip: Point = [start[0] + Math.cos(angle) * length, start[1] + Math.sin(angle) * length];
		const end: Point = [ax + 2 * dx, ay + 2 * dy];

		edge([ax, ay], start, iter - 1);
		edge(start, tip, iter - 1);
		edge(tip, end, iter - 1);
		edge(end, [bx, by], iter - 1);
	};

	const [left, right, top] = triangle(width, height);
	ctx.beginPath();
	edge(left, right, depth);
	edge(right, top, depth);
	edge(top, left, depth);
	ctx.stroke();
}

function drawSierpinski(ctx: Context, width: number, height: number, speed: number): () => void {
	const corners = triangle(width, height);
	let [x, y] = corners[0];
	return scatter(ctx, speed, () => {
		const [cx, cy] = corners[Math.floor(Math.random() * 3)];
		x = (x + cx) / 2;
		y = (y + cy) / 2;
		return [x, y];
	});
}

function drawFern(ctx: Context, width: number, height: number, speed: number): () => void {
	const size = Math.min(width, height) * 0.8;
	const left = -2.1820, right = 2.6558, top = 9.9983;
	let x = 0, y = 0;

	return scatter(ctx, speed, () => {
		const r = Math.random() * 100;
		if (r < 1) {
			[x, y] = [0, 0.16 * y];
		} else if (r < 86) {
			[x, y] = [0.85 * x + 0.04 * y, -0.04 * x + 0.85 * y + 1.6];
		} else if (r < 93) {
			[x, y] = [0.2 * x - 0.26 * y, 0.23 * x + 0.22 * y + 1.6];
		} else {
			[x, y] = [-0.15 * x + 0.28 * y, 0.26 * x + 0.24 * y + 0.44];
		}
		return [
			width / 2 + ((x - left) / (right - left) - 0.5) * size,
			height / 2 - (y / top - 0.5) * size,
		];
	});
}

function drawDragon(ctx: Context, width: number, height: number, depth: number): void {
	const directions: Point[] = [[1, 0], [0, 1], [-1, 0], [0, -1]];
	let x = 0, y = 0;
	let direction = 0;
	const points: Point[] = [[x, y]];

	for (let i = 0; i < 1 << depth; i++) {
		const turn = ((i & -i) << 1) & (i + 1) ? -1 : 1;
		direction = (direction + turn + 4) % 4;
		x += directions[direction][0];
		y += directions[direction][1];
		points.push([x, y]);
	}

	const placed = points.map(fit(points, width, height));
	ctx.beginPath();
	for (let i = 1; i < placed.length; i++) {
		ctx.moveTo(...placed[i - 1]);
		ctx.lineTo(...placed[i]);
	}
	ctx.stroke();
}

interface Square { x: number; y: number; size: number; angle: number; }

function corners({ x, y, size, angle }: Square): Point[] {
	const dx = size * Math.cos(angle);
	const dy = size * Math.sin(angle);
	return [[x, y], [x + dx, y + dy], [x + dx - dy, y + dy + dx], [x - dy, y + dx]];
}

function drawPythagoras(ctx: Context, width: number, height: number, depth: number, degrees: number): void {
	const rightTurn = degrees / 360 * Math.PI;
	const leftTurn = Math.PI / 2 - rightTurn;

	/** The two smaller squares on top of a square. */
	const branches = (square: Square): Square[] => {
		const [, , [rightX, rightY], [leftX, leftY]] = corners(square);
		const angle = square.angle - rightTurn;
		const size = square.size * Math.cos(rightTurn);
		return [
			{ x: leftX, y: leftY, size: square.size * Math.cos(leftTurn), angle: square.angle + leftTurn },
			{ x: rightX - size * Math.cos(angle), y: rightY - size * Math.sin(angle), size, angle },
		];
	};

	let level: Square[] = [{ x: 0, y: 0, size: 1, angle: Math.PI }];
	const squares = [...level];
	for (let i = 0; i < depth; i++) {
		level = level.flatMap(branches);
		squares.push(...level);
	}

	const place = fit(squares.flatMap(corners), width, height);
	for (const square of squares) {
		ctx.beginPath();
		for (const corner of corners(square)) {ctx.lineTo(...place(corner));}
		ctx.closePath();
		ctx.fill();
	}
}

export default function Fractal({ type, depth, speed, angle }: FractalProps) {
	const draw = useCallback((ctx: Context, width: number, height: number) => {
		switch (type) {
			case "sierpinski": return drawSierpinski(ctx, width, height, speed);
			case "fern": return drawFern(ctx, width, height, speed);
			case "koch": drawKoch(ctx, width, height, depth); break;
			case "dragon": drawDragon(ctx, width, height, depth); break;
			case "pythagoras": drawPythagoras(ctx, width, height, depth, angle); break;
		}
		return undefined;
	}, [type, depth, speed, angle]);

	return <canvas ref={useCanvas(draw, { recolor: true })} className="canvas-fill" />;
}
