import { useEffect, useRef, useState } from "react";

/** Viewer .glb sederhana (three.js dimuat malas). Menampilkan pesan bila WebGL tidak tersedia. */
export function Viewer3D({ src }: { src: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let disposed = false;
    let cleanup = () => {};
    (async () => {
      try {
        const THREE = await import("three");
        const { GLTFLoader } = await import("three/examples/jsm/loaders/GLTFLoader.js");
        const el = ref.current;
        if (!el || disposed) return;
        const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
        renderer.setSize(el.clientWidth || 240, el.clientHeight || 240);
        el.appendChild(renderer.domElement);
        const scene = new THREE.Scene();
        scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 2));
        const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 1000);
        const gltf = await new GLTFLoader().loadAsync(src);
        if (disposed) { renderer.dispose(); return; }
        scene.add(gltf.scene);
        const box = new THREE.Box3().setFromObject(gltf.scene);
        const size = box.getSize(new THREE.Vector3()).length() || 1;
        const center = box.getCenter(new THREE.Vector3());
        camera.position.copy(center).add(new THREE.Vector3(size * 0.6, size * 0.4, size * 0.9));
        camera.lookAt(center);
        renderer.setAnimationLoop(() => { gltf.scene.rotation.y += 0.01; renderer.render(scene, camera); });
        cleanup = () => { renderer.setAnimationLoop(null); renderer.dispose(); renderer.domElement.remove(); };
      } catch (e) {
        if (!disposed) setError(e instanceof Error ? e.message : "Tidak dapat menampilkan model.");
      }
    })();
    return () => { disposed = true; cleanup(); };
  }, [src]);

  return error ? <p className="error">Viewer 3D: {error}</p> : <div ref={ref} className="viewer3d" />;
}
