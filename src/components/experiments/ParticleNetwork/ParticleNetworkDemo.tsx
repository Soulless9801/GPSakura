import { useStoredState } from "/src/utils/storage";

import ExperimentDemo from '/src/components/experiments/ExperimentDemo';

import ParticleNetwork from './ParticleNetwork';
import Slider from '/src/components/tools/Slider/Slider';

export default function ParticleNetworkDemo() {

	const [numParticles, setNumParticles] = useStoredState('particleNetworkDemoNumParticles', 100);
	const [particleRadius, setParticleRadius] = useStoredState('particleNetworkDemoParticleRadius', 2);
	const [connectionDistance, setConnectionDistance] = useStoredState('particleNetworkDemoConnectionDistance', 120);
	const [speed, setSpeed] = useStoredState('particleNetworkDemoSpeed', 0.5);
	const [mouseRadius, setMouseRadius] = useStoredState('particleNetworkDemoMouseRadius', 60);
	const [mouseStrength, setMouseStrength] = useStoredState('particleNetworkDemoMouseStrength', 0.3);
	const [interactive, setInteractive] = useStoredState('particleNetworkDemoInteractive', true);

	const display = (
		<ParticleNetwork
			numParticles={numParticles}
			connectionDistance={connectionDistance}
			particleRadius={particleRadius}
			speed={speed}
			pointerRadius={mouseRadius}
			pointerStrength={mouseStrength}
			interactive={interactive}
		/>
	);

	const controls = (
		<>
			<div className="row g-3">
				<Slider min={10} max={200} value={numParticles} onChange={setNumParticles} label="Particles"/>
				<Slider min={1} max={8} value={particleRadius} onChange={setParticleRadius} label="Size" />
				<Slider min={40} max={240} value={connectionDistance} onChange={setConnectionDistance} label="Distance" />
				<Slider min={0.1} max={3} step={0.01} places={2} value={speed} onChange={setSpeed} label="Speed" />
				<hr/>
				<div>
					<button onClick={() => {
						setInteractive(prev => !prev);
					}}>
						Interactive
					</button>
				</div>
				<Slider min={10} max={200} value={mouseRadius} onChange={setMouseRadius} label="Mouse Radius" disabled={!interactive}/>
				<Slider min={0} max={2} step={0.01} places={2} value={mouseStrength} onChange={setMouseStrength} label="Mouse Str" disabled={!interactive}/>
			</div>
		</>
	);

	return (
		<ExperimentDemo display={display} controls={controls} />
	);
}
