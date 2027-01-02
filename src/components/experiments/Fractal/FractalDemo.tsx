import { useStoredState } from "/src/utils/storage";

import ExperimentDemo from "/src/components/experiments/ExperimentDemo";

import Fractal, { type FractalType } from "./Fractal";
import Select from "/src/components/tools/Select/Select";
import Slider from "/src/components/tools/Slider/Slider";

const OPTIONS: Array<{ value: FractalType; label: string }> = [
    { value: 'sierpinski', label: 'Sierpinski Triangle' },
    { value: 'koch', label: 'Koch Snowflake' },
    { value: 'fern', label: 'Barnsley Fern' },
    { value: 'dragon', label: 'Dragon Curve' },
    { value: 'pythagoras', label: 'Pythagoras Tree' },
];

/** The fractals drawn in one go, to a depth; the others keep adding points at a speed. */
const MAX_DEPTH: Partial<Record<FractalType, number>> = { koch: 7, dragon: 15, pythagoras: 12 };

export default function FractalDemo() {

    const [type, setType] = useStoredState<FractalType>('fractalDemoType', 'sierpinski');
    const [depth, setDepth] = useStoredState('fractalDemoDepth', 3);
    const [speed, setSpeed] = useStoredState('fractalDemoSpeed', 100);
    const [angle, setAngle] = useStoredState('fractalDemoAngle', 90);
    const maxDepth = MAX_DEPTH[type];

    const display = (
        <Fractal
            type={type}
            depth={depth}
            speed={speed}
            angle={angle}
        />
    );

    const controls = (
        <>
            <div className='row g-3'>
                <div className='col-12'>
                    <Select
                        options={OPTIONS}
                        defaultValue={type}
                        onChange={({ value }) => {
                            const next = value as FractalType;
                            setType(next);
                            setDepth(prev => Math.min(prev, MAX_DEPTH[next] ?? prev));
                        }}
                        labelL={"Type"}
                        id="fractalDemoSelect"
                    />
                </div>
                <hr/>
                <div className='col-12'>
                    <Slider 
                        min={1} 
                        max={maxDepth ?? 15} 
                        value={depth} 
                        onChange={setDepth}
                        label="Depth"
                        disabled={maxDepth === undefined}
                    />
                </div>
                <div className='col-12'>
                    <Slider 
                        min={10} 
                        max={1000} 
                        value={speed} 
                        onChange={setSpeed}
                        label="Speed"
                        disabled={maxDepth !== undefined}
                    />
                </div>
                <div className='col-12'>
                    <Slider 
                        min={0} 
                        max={180} 
                        value={angle} 
                        onChange={setAngle}
                        label="Angle"
                        disabled={type !== 'pythagoras'}
                    />
                </div>
            </div> 
        </>
    );

    return (
        <ExperimentDemo display={display} controls={controls} />
    );
}
