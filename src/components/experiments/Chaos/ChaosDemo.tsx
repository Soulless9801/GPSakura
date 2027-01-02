import { lazy, Suspense, useState } from "react";
import { useStoredState } from "/src/utils/storage";

import ExperimentDemo from "/src/components/experiments/ExperimentDemo";

import Chaos, { type ChaosAttractor } from "./Chaos";
import Select from "/src/components/tools/Select/Select";
import Slider from "/src/components/tools/Slider/Slider";

import ColorSelector from "/src/components/tools/ColorSelector/ColorSelector";

import "./ChaosDemo.css";

// The 3D library is large, and most visits only need the 2D view.
const Chaos3D = lazy(() => import("/src/components/experiments/ThreeD/Chaos3D"));

export default function ChaosDemo() {

    type ChaosType = "lorenz" | "aizawa" | "halvorsen";
    const attractors: Record<ChaosType, ChaosAttractor> = {

        "lorenz" : {
            params: { sigma: 10, rho: 28, beta: 8 / 3 },
            step: (x, y, z, p) => {
                const dx = p.sigma * (y - x);
                const dy = x * (p.rho - z) - y;
                const dz = x * y - p.beta * z;
                return [dx, dy, dz];
            },
            speedFactor: 5000,
            scaleFactor: 5,
            start: { x: 0.1, y: 0.1, z: 0.1 },
            view: { x: -30, y: 30, z: 0 },
        },

        "aizawa": {
            params: { a: 0.95, b: 0.7, c: 0.6, d: 3.5, e: 0.25, f: 0.1 },
            step: (x, y, z, p) => {
                const dx = (z - p.b) * x - p.d * y;
                const dy = p.d * x + (z - p.b) * y;
                const dz =
                    p.c +
                    p.a * z -
                    (z ** 3) / 3 -
                    (x ** 2 + y ** 2) * (1 + p.e * z) +
                    p.f * z * (x ** 3);
                return [dx, dy, dz];
            },
            speedFactor: 1000,
            scaleFactor: 100,
            start: { x: 0.1, y: 0, z: 0 },
            view: { x: 2, y: 2, z: 0 },
        },

        "halvorsen": {
            params: { a: 1.4 },
            step: (x, y, z, p) => {
                const dx = -p.a * x - 4 * y - 4 * z - y * y;
                const dy = -p.a * y - 4 * z - 4 * x - z * z;
                const dz = -p.a * z - 4 * x - 4 * y - x * x;
                return [dx, dy, dz];
            },
            speedFactor: 5000,
            scaleFactor: 15,
            start: { x: -6.4, y: 0, z: 0 },
            view: { x: 20, y: 20, z: 0 },
        }
    };

    const isChaosType = (value: string): value is ChaosType => value in attractors;

    const chaosOptions = [
        { value: 'lorenz', label: 'Lorenz' },
        { value: 'aizawa', label: 'Aizawa' },
        { value: 'halvorsen', label: 'Halvorsen' },
    ];

    const [type, setType] = useStoredState<ChaosType>("chaosDemoType", "lorenz");
    const [speed, setSpeed] = useStoredState("chaosDemoSpeed", 10);
    const [pitch, setPitch] = useStoredState("chaosDemoPitch", 0);
    const [yaw, setYaw] = useStoredState("chaosDemoYaw", 0);
    const [dim, setDim] = useStoredState("chaosDemoDim", 2);
    const [depth, setDepth] = useStoredState("chaosDemoDepth", 10000);
    const [startColor, setStartColor] = useStoredState("chaosDemoStartColor", "#0000ff");
    const [endColor, setEndColor] = useStoredState("chaosDemoEndColor", "#ff0000");

    const [run, setRun] = useState(0); // a new key starts the drawing over

    const display = dim === 2 ? (
        <Chaos
            key={run}
            attractor={attractors[type]}
            speed={speed}
            pitch={pitch * (Math.PI / 180)}
            yaw={yaw * (Math.PI / 180)}
        />
    ) : (
        <Suspense fallback={null}>
            <Chaos3D
                key={run}
                attractor={attractors[type]}
                speed={speed}
                maxdepth={depth}
                startColor={startColor}
                endColor={endColor}
            />
        </Suspense>
    );

    const controls = (
        <>
            <div className='row g-3'>
                <div className='col-12 chaosDemoSelects'>
                    <button
                        onClick={() => { setRun(run + 1); }}
                    >
                        Refresh
                    </button>
                    <Select
                        options={chaosOptions}
                        defaultValue={type}
                        onChange={e => {
                            const value = e.value;
                            if (typeof value === "string" && isChaosType(value)) {setType(value);}
                        }}
                        className="chaosDemoSelect"
                        labelL="Type"
                        id="chaosDemoSelect"
                    />
                    <Select
                        options={[
                            { value: 2, label: '2D' },
                            { value: 3, label: '3D' },
                        ]}
                        defaultValue={dim}
                        onChange={e => {
                            const value = e.value;
                            if (typeof value === "number") {setDim(value);}
                        }}
                        className="chaosDemoSelect"
                        labelL="Dimensions"
                        id="chaosDemoDimSelect"
                    />
                </div>
                <hr/>
                <div className='col-12'>
                    <Slider 
                        min={0.01} 
                        max={0.1} 
                        value={speed}
                        step={0.01}
                        places={2}
                        onChange={setSpeed}
                        label="Speed"
                    />
                </div>
                {dim === 2 && (
                    <>
                        <div className='col-12'>
                            <Slider 
                                min={-180} 
                                max={180} 
                                value={pitch}
                                onChange={setPitch}
                                label="Pitch"
                            />
                        </div>
                        <div className='col-12'>
                            <Slider 
                                min={-180} 
                                max={180} 
                                value={yaw}
                                onChange={setYaw}
                                label="Yaw"
                            />
                        </div>
                    </>
                )}
                {dim === 3 && (
                    <>
                        <hr />
                        <div className='col-12'>
                            <Slider 
                                min={1000} 
                                max={50000} 
                                value={depth}
                                step={1000}
                                onChange={setDepth}
                                label="Max Points"
                            />
                        </div>
                        <div className='chaosDemoColors col-12'>
                            <ColorSelector value={startColor} onChange={setStartColor} label="Gradient Start"/>
                            <ColorSelector value={endColor} onChange={setEndColor} label="Gradient End"/>
                        </div>
                    </>
                )}
            </div>
        </>
    );
    
    return (
        <ExperimentDemo display={display} controls={controls} />
    );
}
