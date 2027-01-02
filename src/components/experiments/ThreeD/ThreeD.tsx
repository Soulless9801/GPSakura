import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { useState, useEffect, useRef } from 'react';

import './ThreeD.css';

import ColorSelector from '/src/components/tools/ColorSelector/ColorSelector';
import Select from '/src/components/tools/Select/Select';
import Slider from '/src/components/tools/Slider/Slider';
import DemoFrame from '/src/components/tools/DemoFrame/DemoFrame';
import { observeElementSize } from '/src/utils/resize';
import { createFallingLeaves, createTreeModel, DEFAULT_LEAF_COUNT, MAX_LEAF_COUNT, TREE_MODELS, type TreeDefinition, type TreeModel } from './TreeD';
import { syncViewport } from './viewport';

export default function ThreeD() {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const treeRef = useRef<TreeModel | null>(null);
    const leavesRef = useRef<ReturnType<typeof createFallingLeaves> | null>(null);
    const [leafCount, setLeafCount] = useState(DEFAULT_LEAF_COUNT);
    const resetViewRef = useRef<(() => void) | null>(null);
    const [model, setModel] = useState(TREE_MODELS[0]);
    const switchModelRef = useRef<((definition: TreeDefinition) => void) | null>(null);
    const [palettes, setPalettes] = useState<Record<string, TreeDefinition['colors']>>({});
    const colors = palettes[model.id] ?? model.colors;
    const setColor = (channel: 'foliage' | 'wood', value: string) => {
        setPalettes(previous => ({ ...previous, [model.id]: { ...(previous[model.id] ?? model.colors), [channel]: value } }));
    };

    useEffect(() => {
        const canvas = canvasRef.current;
        const stage = canvas?.parentElement;
        if (!canvas || !stage) {return;}
        const display = stage;

        const scene = new THREE.Scene();
        const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
        const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
        let activeModel = TREE_MODELS[0];
        let tree = createTreeModel(activeModel);
        treeRef.current = tree;
        scene.add(tree.tree);
        scene.add(new THREE.HemisphereLight(0xffffff, 0x807080, 2));
        const sunlight = new THREE.DirectionalLight(0xffffff, 3);
        sunlight.position.set(-3, 7, 5);
        scene.add(sunlight);

        const controls = new OrbitControls(camera, canvas);
        controls.enableDamping = true;
        controls.enablePan = false;
        controls.minDistance = 4;
        controls.maxDistance = 30;
        controls.maxPolarAngle = Math.PI / 2;
        const bounds = new THREE.Box3().setFromObject(tree.tree).getBoundingSphere(new THREE.Sphere());
        controls.target.copy(bounds.center);
        let leaves = createFallingLeaves(tree.canopies, activeModel.colors.foliage, activeModel.id);
        leavesRef.current = leaves;
        scene.add(leaves.group);

        switchModelRef.current = definition => {
            if (definition.id === activeModel.id) {return;}
            const nextTree = createTreeModel(definition);
            const nextLeaves = createFallingLeaves(nextTree.canopies, definition.colors.foliage, definition.id);
            const nextBounds = new THREE.Box3().setFromObject(nextTree.tree).getBoundingSphere(new THREE.Sphere());
            // Preserve orbit and relative zoom while centering differently sized models.
            camera.position.sub(controls.target).multiplyScalar(nextBounds.radius / bounds.radius).add(nextBounds.center);
            controls.target.copy(nextBounds.center);
            bounds.copy(nextBounds);
            scene.remove(tree.tree, leaves.group);
            tree.dispose();
            leaves.dispose();
            tree = nextTree;
            leaves = nextLeaves;
            activeModel = definition;
            treeRef.current = tree;
            leavesRef.current = leaves;
            scene.add(tree.tree, leaves.group);
        };

        function resetView() {
            const halfFov = THREE.MathUtils.degToRad(camera.fov / 2);
            const limitingFov = Math.min(halfFov, Math.atan(Math.tan(halfFov) * camera.aspect));
            const distance = bounds.radius / Math.sin(limitingFov) * 1.08;
            // Flush any orbit damping before restoring the default view.
            controls.enableDamping = false;
            controls.reset();
            controls.target.copy(bounds.center);
            camera.position.copy(bounds.center).add(new THREE.Vector3(0.8, 0.45, 1).normalize().multiplyScalar(distance));
            camera.lookAt(bounds.center);
            controls.update();
            controls.enableDamping = true;
        }
        resetViewRef.current = resetView;
        syncViewport(renderer, camera, stage);
        resetView();

        function resize() {
            const oldAspect = camera.aspect;
            syncViewport(renderer, camera, display);
            // Preserve the user's orbit/zoom while keeping the same horizontal
            // framing when a narrow viewport becomes the limiting dimension.
            const scale = Math.max(1, 1 / camera.aspect) / Math.max(1, 1 / oldAspect);
            camera.position.sub(controls.target).multiplyScalar(scale).add(controls.target);
        }
        const stopObserving = observeElementSize(display, () => {
            resize();
            controls.update();
            renderer.render(scene, camera);
        });

        let frame = 0;
        let lastTime = performance.now();
        function animate(now: number) {
            frame = window.requestAnimationFrame(animate);
            // Cap elapsed time after a hidden tab resumes; avoid teleporting leaves.
            leaves.update(Math.min(Math.max((now - lastTime) / 1000, 0), 0.05));
            lastTime = now;
            resize();
            controls.update();
            renderer.render(scene, camera);
        }
        animate(lastTime);

        return () => {
            stopObserving();
            window.cancelAnimationFrame(frame);
            controls.dispose();
            leaves.dispose();
            tree.dispose();
            // Dispose of the renderer to free WebGL resources during component unmount
            renderer.dispose();
            treeRef.current = null;
            leavesRef.current = null;
            resetViewRef.current = null;
            switchModelRef.current = null;
        };
    }, []);

    useEffect(() => { switchModelRef.current?.(model); }, [model]);
    useEffect(() => {
        treeRef.current?.foliage.color.set(colors.foliage);
        leavesRef.current?.setColor(colors.foliage);
    }, [model, colors.foliage]);
    useEffect(() => { leavesRef.current?.setCount(Math.min(MAX_LEAF_COUNT, Math.max(0, leafCount))); }, [model, leafCount]);
    useEffect(() => { treeRef.current?.wood.color.set(colors.wood); }, [model, colors.wood]);

    return (
        <section className="demo-layout threed-container">
            <DemoFrame>
                <canvas ref={canvasRef} className="canvas-fill" aria-label={`Interactive geometric ${model.label.toLowerCase()}`} />
            </DemoFrame>
            <div className="ui-stack threed-controls">
                <section className="ui-panel">
                    <Select labelL="Model" defaultValue={model.id}
                        options={TREE_MODELS.map(definition => ({ value: definition.id, label: definition.label }))}
                        onChange={option => { setModel(TREE_MODELS.find(definition => definition.id === option.value) ?? TREE_MODELS[0]); }} />
                </section>
                <ColorSelector label="Leaves & blossoms" value={colors.foliage} onChange={value => { setColor('foliage', value); }} />
                <ColorSelector label="Wood" value={colors.wood} onChange={value => { setColor('wood', value); }} />
                <section className="ui-panel ui-stack threed-guide">
                    <Slider label="Leaves" min={0} max={MAX_LEAF_COUNT} value={leafCount} onChange={setLeafCount} />
                    <button type="button" onClick={() => { resetViewRef.current?.(); }}>Reset View</button>
                </section>
            </div>
        </section>
    );
}
