// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import * as THREE from 'three';
import Chaos3D from './Chaos3D';

const rendering = vi.hoisted(() => ({ created: vi.fn(), render: vi.fn(), dispose: vi.fn() }));
vi.mock('three', async importOriginal => {
    const actual = await importOriginal<typeof THREE>();
    return {
        ...actual,
        WebGLRenderer: class {
            constructor() { rendering.created(); }
            render = rendering.render;
            dispose = rendering.dispose;
            getSize(target: THREE.Vector2) { return target.set(300, 150); }
            getPixelRatio() { return 1; }
            setPixelRatio() {}
            setSize() {}
        },
    };
});
vi.mock('three/addons/controls/OrbitControls.js', () => ({
    OrbitControls: class {
        target = new THREE.Vector3();
        reset() {}
        update() {}
        dispose() {}
    },
}));

beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    vi.stubGlobal('devicePixelRatio', 1);
});

describe('Chaos3D', () => {
    const fakeAttractor = {
        params: { sigma: 10, rho: 28, beta: 8 / 3 },
        step: (_x: number, _y: number, _z: number, _p: Record<string, number>) => [0, 0, 0] as [number, number, number],
        speedFactor: 5000,
        scaleFactor: 5,
        start: { x: 0.1, y: 0.1, z: 0.1 },
        view: { x: -30, y: 30, z: 0 },
    };

    const view = (maxdepth: number) => render(
        <Chaos3D attractor={fakeAttractor} speed={0.001} maxdepth={maxdepth} startColor="#0000ff" endColor="#ff0000" />,
    );

    it.each([10000, Infinity, NaN, -100, 0])('draws with a maximum of %s points and frees the renderer', maxdepth => {
        const { unmount } = view(maxdepth);
        expect(rendering.created).toHaveBeenCalledOnce();
        expect(rendering.render).toHaveBeenCalledOnce();
        unmount();
        expect(rendering.dispose).toHaveBeenCalledOnce();
    });
});
