import { GLTFLoader } from '/vendor/three/addons/loaders/GLTFLoader.js';
import { createInteriorReview } from './royalInteriorReview.js';
import { createRoyalExterior } from './royalExterior.js';

// Review-only attachment. Rebuild these objects with every affected round/theme
// in a production integration, and share the same texture/material lifecycle.
export async function mountRoyalStudy(fixture, url) {
  const { camera, cabinet, scene } = fixture;
  const placeholder = cabinet.children.find(child => child.userData.tempConsole);
  if (!placeholder) throw Error('TEMP_CONSOLE not found');
  const { scene: lower } = await new GLTFLoader().loadAsync(url);
  const originalMaterials = new Set();
  lower.traverse(obj => { if (obj.isMesh) originalMaterials.add(obj.material); });
  const interior = await createInteriorReview(fixture);
  const exterior = createRoyalExterior(fixture);
  exterior.applyMatchingGold(lower);
  for (const material of originalMaterials) material.dispose();
  lower.userData.tempConsole = true;
  placeholder.visible = false;
  cabinet.add(lower);
  interior.enable();
  exterior.enable();
  interior.addReflectiveCabinet(exterior.root);
  interior.prepareReflections(camera);
  const controls = document.querySelector('#controls');
  const bounds = window.__layout;
  if (!bounds || !controls || !scene.children.includes(cabinet)) throw Error('Missing live layout');
  return {
    update(camera) { interior.prepareReflections(camera); },
    dispose() {
      interior.dispose();
      exterior.dispose();
      cabinet.remove(lower);
      placeholder.visible = true;
      lower.traverse(obj => { if (obj.isMesh) obj.geometry.dispose(); });
    },
  };
}
