import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { useEffect, useRef } from 'react';

import { syncViewport } from './viewport';
import type { ChaosAttractor } from '/src/components/experiments/Chaos/Chaos';

const MAX_POINTS = 50000;

interface Chaos3DProps {
    attractor: ChaosAttractor;
    speed: number;
    maxdepth: number;
    startColor: string;
    endColor: string;
}

export default function Chaos3D({ attractor, speed, maxdepth, startColor, endColor }: Chaos3DProps) {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const startColorRef = useRef(new THREE.Color(startColor));
    const endColorRef = useRef(new THREE.Color(endColor));

    useEffect(() => { startColorRef.current.set(startColor); }, [startColor]);
    useEffect(() => { endColorRef.current.set(endColor); }, [endColor]);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) {return;}

        const scene = new THREE.Scene();
        const renderer = new THREE.WebGLRenderer({ canvas, alpha: true });
        const camera = new THREE.PerspectiveCamera(75, 1, 0.1, 1000);
        camera.position.set(attractor.view.x, attractor.view.y, attractor.view.z);
        camera.lookAt(0, 0, 0);

        const controls = new OrbitControls(camera, canvas);
        controls.enableDamping = true;
        controls.dampingFactor = 0.05;

        // The newest points, in a ring: once it is full, each new point replaces the oldest.
        const size = Math.min(MAX_POINTS, Math.max(1, Math.floor(maxdepth) || 1));
        const positions = new THREE.BufferAttribute(new Float32Array(size * 3), 3);
        const colors = new THREE.BufferAttribute(new Float32Array(size * 3), 3);
        let { x, y, z } = attractor.start;
        let added = 0;
        const color = new THREE.Color();

        function addPoint(): void {
            // From the start color to the end color and back, every two rounds of the ring.
            const phase = added / size % 2;
            color.lerpColors(startColorRef.current, endColorRef.current, phase < 1 ? phase : 2 - phase);
            positions.setXYZ(added % size, x, y, z);
            colors.setXYZ(added % size, color.r, color.g, color.b);
            added += 1;

            const [dx, dy, dz] = attractor.step(x, y, z, attractor.params);
            x += dx * 0.001;
            y += dy * 0.001;
            z += dz * 0.001;
        }

        // Two lines, because the trail wraps around the end of the ring.
        const material = new THREE.LineBasicMaterial({ vertexColors: true });
        const [older, newer] = [0, 1].map(() => {
            const geometry = new THREE.BufferGeometry();
            geometry.setAttribute('position', positions);
            geometry.setAttribute('color', colors);
            scene.add(new THREE.Line(geometry, material));
            return geometry;
        });

        let frame = 0;
        addPoint();
        const animate = (): void => {
            frame = window.requestAnimationFrame(animate);

            const steps = Math.max(1, Math.floor(1000 * speed));
            for (let i = 0; i < steps; i++) {addPoint();}
            positions.needsUpdate = true;
            colors.needsUpdate = true;
            const start = added < size ? 0 : added % size;
            older.setDrawRange(start, Math.min(added, size) - start);
            newer.setDrawRange(0, start);

            syncViewport(renderer, camera, canvas);
            controls.update();
            renderer.render(scene, camera);
        };
        animate();

        return () => {
            window.cancelAnimationFrame(frame);
            controls.dispose();
            older.dispose();
            newer.dispose();
            material.dispose();
            renderer.dispose();
        };
    }, [attractor, speed, maxdepth]);

    return <canvas ref={canvasRef} className="canvas-fill" />;
}
