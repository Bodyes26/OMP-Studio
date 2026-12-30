/**
 * Scena 3D di un modello generato da omp. Il modulo porta con se' `three` e i
 * lettori dei formati: chi lo usa lo carica solo alla prima anteprima.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';

/** STL e PLY portano solo la forma: il materiale lo mette Studio. */
function solid(geometry: THREE.BufferGeometry): THREE.Object3D {
	if (!geometry.hasAttribute('normal')) geometry.computeVertexNormals();
	const vertexColors = geometry.hasAttribute('color');
	return new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
		color: vertexColors ? 0xffffff : 0xc8c8c8,
		roughness: 0.7,
		vertexColors
	}));
}

async function loadModel(bytes: ArrayBuffer, extension: string): Promise<THREE.Object3D> {
	switch (extension) {
		case 'glb':
		case 'gltf':
			return (await new GLTFLoader().parseAsync(bytes, '')).scene;
		case 'obj':
			return new OBJLoader().parse(new TextDecoder().decode(bytes));
		case 'fbx':
			return new FBXLoader().parse(bytes, '');
		case 'stl':
			// Molti STL dichiarano normali a zero: il modello resterebbe una sagoma piatta.
			return solid(new STLLoader().parse(bytes).deleteAttribute('normal'));
		case 'ply':
			return solid(new PLYLoader().parse(bytes));
		default:
			throw new Error(`Unsupported 3D format: ${extension}`);
	}
}

function disposeModel(model: THREE.Object3D): void {
	model.traverse((node) => {
		const mesh = node as Partial<THREE.Mesh>;
		mesh.geometry?.dispose();
		const materials: THREE.Material[] = mesh.material ? [mesh.material].flat() : [];
		for (const material of materials) {
			for (const value of Object.values(material)) {
				if ((value as THREE.Texture | null)?.isTexture) (value as THREE.Texture).dispose();
			}
			material.dispose();
		}
	});
}

/**
 * Disegna il modello dentro `host` e restituisce la funzione che libera tutto.
 * Si ridisegna solo quando qualcosa cambia: nessun ciclo continuo in una chat.
 */
export async function mountModel(host: HTMLElement, bytes: ArrayBuffer, extension: string): Promise<() => void> {
	const model = await loadModel(bytes, extension);
	const sphere = new THREE.Box3().setFromObject(model).getBoundingSphere(new THREE.Sphere());
	if (!(sphere.radius > 0)) {
		disposeModel(model);
		throw new Error('Empty 3D model');
	}
	const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
	renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
	host.append(renderer.domElement);

	const scene = new THREE.Scene();
	const key = new THREE.DirectionalLight(0xffffff, 2.2);
	key.position.set(1, 2, 3);
	scene.add(new THREE.HemisphereLight(0xffffff, 0x666666, 2), key, model);
	model.position.sub(sphere.center);

	const camera = new THREE.PerspectiveCamera(35, 1, sphere.radius / 100, sphere.radius * 100);
	const distance = (sphere.radius / Math.sin(THREE.MathUtils.degToRad(35 / 2))) * 1.1;
	camera.position.set(0.6, 0.45, 1).setLength(distance);

	const controls = new OrbitControls(camera, renderer.domElement);
	controls.enablePan = false;
	// La rotella deve continuare a scorrere la chat finche' non si clicca il modello.
	controls.enableZoom = false;
	const engage = () => (controls.enableZoom = true);
	const release = () => (controls.enableZoom = false);
	renderer.domElement.addEventListener('pointerdown', engage);
	renderer.domElement.addEventListener('pointerleave', release);

	const draw = () => renderer.render(scene, camera);
	controls.addEventListener('change', draw);
	const resize = new ResizeObserver(() => {
		const { clientWidth, clientHeight } = host;
		if (!clientWidth || !clientHeight) return;
		renderer.setSize(clientWidth, clientHeight);
		camera.aspect = clientWidth / clientHeight;
		camera.updateProjectionMatrix();
		draw();
	});
	resize.observe(host);

	return () => {
		resize.disconnect();
		controls.dispose();
		disposeModel(model);
		renderer.dispose();
		// Il browser ne tiene pochi vivi: senza questo le anteprime vecchie spengono le nuove.
		renderer.forceContextLoss();
		renderer.domElement.remove();
	};
}
