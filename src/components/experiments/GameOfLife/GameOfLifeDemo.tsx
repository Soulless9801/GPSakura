import { Fragment, useState, useRef } from "react";
import { useStoredState } from "/src/utils/storage";
import { toggleVal } from '/src/utils/list';

import ExperimentDemo from "/src/components/experiments/ExperimentDemo";

import GameOfLife, { type GameOfLifeRef } from "./GameOfLife";
import Slider from "/src/components/tools/Slider/Slider"

import "./GameOfLifeDemo.css";

const MIN_ZOOM = 25;
const MAX_ZOOM = 300;

export default function GameOfLifeDemo() {

    const [interactive, setInteractive] = useStoredState('cellAutomataDemoInteractive', true);
    const [running, setRunning] = useState(false);
    const [showGrid, setShowGrid] = useStoredState('cellAutomataDemoShowGrid', true);
    const [speed, setSpeed] = useStoredState('cellAutomataDemoSpeed', 8);
    const [zoom, setZoom] = useStoredState('cellAutomataDemoZoom', 100);
    const [rules, setRules] = useStoredState('cellAutomataDemoRules', { survive: [2, 3], birth: [3] });

    const gameRef = useRef<GameOfLifeRef | null>(null);

    const display = (
        <GameOfLife
            ref={gameRef}
            speed={speed}
            rules={rules}
            zoom={zoom}
            interactive={interactive}
            running={running}
            showGrid={showGrid}
        />
    );

    const controls = (
        <>
            <div className='row g-1'>
                <div className='col-4'>
                    <button className="ui-full-width" onClick={() => {
                        setRunning(prev => !prev);
                    }}>
                        {running ? "Stop" : "Start"}
                    </button>
                </div>
                <div className='col-4'>
                    <button className="ui-full-width" onClick={() => {
                        if (gameRef.current) {
                            gameRef.current.clear();
                            setRunning(false);
                        }
                    }}>
                        Clear
                    </button>
                </div>
                <div className='col-4'>
                    <button className="ui-full-width" onClick={() => {
                        if (gameRef.current) {gameRef.current.step();}
                    }}>
                        Step
                    </button>
                </div>
            </div>
            <Slider min={1} max={100} value={speed} onChange={setSpeed} label="Speed"/>
            <div className='row g-1'>
                <div className='col-4'>
                    <button className="ui-full-width" onClick={() => {
                        setInteractive(prev => !prev);
                    }}>
                        Interactive
                    </button>
                </div>
                <div className='col-4'>
                    <button className="ui-full-width" onClick={() => {
                        if (gameRef.current) {gameRef.current.randomize();}
                    }}>
                        Random
                    </button>
                </div>
                <div className='col-4'>
                    <button className="ui-full-width" onClick={() => {
                        setShowGrid(prev => !prev);
                    }}>
                        Gridview
                    </button>
                </div>
            </div>
            <Slider min={MIN_ZOOM} max={MAX_ZOOM} value={zoom} unit={"%"} onChange={setZoom} label="Zoom"/>
            <div className='row g-1'>
                <div className='col-6'>
                    <button className="ui-full-width" onClick={() => { setZoom(prev => Math.min(prev + 10, MAX_ZOOM)); }}>
                        Zoom In
                    </button>
                </div>
                <div className='col-6'>
                    <button className="ui-full-width" onClick={() => { setZoom(prev => Math.max(prev - 10, MIN_ZOOM)); }}>
                        Zoom Out
                    </button>
                </div>
            </div>
            {(['survive', 'birth'] as const).map(rule => (
                <Fragment key={rule}>
                {rule === 'birth' && <hr/>}
                <div className='row cellOptionButtonRow'>
                    <div className='col-4 cellOptionLabel'>{rule === 'survive' ? 'Survive' : 'Birth'}</div>
                    <div className="row g-1 col-8">
                        {[1, 2, 3, 4, 5, 6, 7, 8].map(neighbors => (
                            <div className='col-3' key={neighbors}>
                                <button
                                    className={`cellOptionButton ${rules[rule].includes(neighbors) ? "active" : ""}`}
                                    onClick={() => { setRules(prev => ({ ...prev, [rule]: toggleVal(prev[rule], neighbors) })); }}
                                >
                                    {neighbors}
                                </button>
                            </div>
                        ))}
                    </div>
                </div>
                </Fragment>
            ))}
        </>
    );

    return (
        <ExperimentDemo display={display} controls={controls} />
    );
}
