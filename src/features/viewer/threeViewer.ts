/**
 * glTF viewer on three.js. Imported dynamically, so three only loads when a model is opened.
 * Renders on demand (camera moved, canvas resized) instead of running a frame loop.
 */
import {
  Box3,
  DirectionalLight,
  HemisphereLight,
  type Material,
  Mesh,
  type Object3D,
  PerspectiveCamera,
  Scene,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { deferred } from '../../lib/async';

export interface ModelStats {
  meshes: number;
  triangles: number;
  /** Bounding box size in model units (metres per the format contract). */
  size: { x: number; y: number; z: number };
}

export interface ViewerHandle {
  stats: ModelStats;
  resetView: () => void;
  dispose: () => void;
}

function disposeObject(root: Object3D): void {
  root.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    node.geometry.dispose();
    const materials: Material[] = Array.isArray(node.material) ? node.material : [node.material];
    for (const material of materials) {
      for (const value of Object.values(material)) {
        if (value && typeof value === 'object' && 'isTexture' in value) value.dispose();
      }
      material.dispose();
    }
  });
}

export async function createViewer(container: HTMLElement, glb: ArrayBuffer): Promise<ViewerHandle> {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const parsed = deferred<GLTF>();
  loader.parse(glb, '', parsed.resolve, (e) => parsed.reject(e instanceof Error ? e : new Error(String(e.message))));
  const gltf = await parsed.promise;

  const scene = new Scene();
  scene.add(gltf.scene);
  scene.add(new HemisphereLight(0xffffff, 0x556070, 2.2));
  const sun = new DirectionalLight(0xffffff, 2.4);
  sun.position.set(3, 6, 4);
  scene.add(sun);

  const box = new Box3().setFromObject(gltf.scene);
  if (box.isEmpty()) {
    disposeObject(gltf.scene);
    throw new Error('The model contains no geometry.');
  }
  const size = box.getSize(new Vector3());
  const center = box.getCenter(new Vector3());
  const radius = Math.max(size.length() / 2, 1e-3);

  let meshes = 0;
  let triangles = 0;
  gltf.scene.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    meshes++;
    const { index, attributes } = node.geometry;
    triangles += Math.floor((index ? index.count : (attributes.position?.count ?? 0)) / 3);
  });

  const renderer = new WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  const canvas = renderer.domElement;
  canvas.className = 'viewer-canvas';
  canvas.dataset.testid = 'viewer-canvas';
  container.appendChild(canvas);

  const camera = new PerspectiveCamera(45, 1, radius / 100, radius * 100);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = false;
  controls.minDistance = radius * 0.05;
  controls.maxDistance = radius * 20;

  const render = (): void => renderer.render(scene, camera);

  const resetView = (): void => {
    // Fit the bounding sphere into the narrower of the two view angles (portrait phones).
    const halfAngle = Math.atan(Math.tan((camera.fov * Math.PI) / 360) * Math.min(1, camera.aspect));
    const distance = (radius / Math.sin(halfAngle)) * 1.1;
    const direction = new Vector3(1, 0.7, 1).normalize();
    camera.position.copy(center).addScaledVector(direction, distance);
    controls.target.copy(center);
    controls.update();
    render();
  };

  const resize = (): void => {
    const width = container.clientWidth;
    const height = container.clientHeight;
    if (width === 0 || height === 0) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    render();
  };

  controls.addEventListener('change', render);
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  resize();
  resetView();

  return {
    stats: { meshes, triangles, size: { x: size.x, y: size.y, z: size.z } },
    resetView,
    dispose: () => {
      observer.disconnect();
      controls.dispose();
      disposeObject(gltf.scene);
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
