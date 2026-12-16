// main.js — the entry point. Sets up Three.js, starts AR, tracks planes, and handles taps.
import * as THREE from 'three';
import { isARSupported, startARSession } from './xr/session.js';
import { PlaneTracker } from './xr/planes.js';
import { pickPlane } from './xr/select.js';
import { AnchoredObject } from './xr/anchors.js';

// ---------- 1. HTML elements ----------
const overlay  = document.getElementById('overlay');
const statusEl = document.getElementById('status');
const startBtn = document.getElementById('startBtn');
const stopBtn  = document.getElementById('stopBtn');
const clearBtn = document.getElementById('clearBtn');

// A tap on a button should NOT also count as a tap on the world behind it.
// 'beforexrselect' fires before the XR 'select' event; preventDefault cancels the XR tap.
for (const btn of [startBtn, stopBtn, clearBtn]) {
  btn.addEventListener('beforexrselect', (e) => e.preventDefault());
}

// ---------- 2. Three.js basics ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(window.devicePixelRatio);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.xr.enabled = true;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.01, 20);
scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 3));

// ---------- 3. Cubes, each pinned to the real world by its own anchor ----------
const CUBE_SIZE = 0.1;    // metres
const placedCubes = [];   // every AnchoredObject we have created

// Each cube needs its OWN mesh: a Three.js object can have only one parent group.
function makeCube() {
  const cube = new THREE.Mesh(
    new THREE.BoxGeometry(CUBE_SIZE, CUBE_SIZE, CUBE_SIZE),
    new THREE.MeshStandardMaterial({ color: 0x2b8cff })
  );
  // The cube is a CHILD of its anchor group, so this position is relative to the anchor.
  // The anchor's local +Y is the plane's normal, so "half a cube up" works on desks and walls.
  cube.position.y = CUBE_SIZE / 2;
  return cube;
}

// Remove every cube: delete its anchor, take it out of the scene, free its GPU memory.
function clearCubes() {
  for (const obj of placedCubes) {
    obj.remove();                                // delete the anchor
    scene.remove(obj.group);                     // take it out of the scene
    const mesh = obj.group.children[0];
    mesh.geometry.dispose();                     // free GPU buffers
    mesh.material.dispose();
  }
  placedCubes.length = 0;                        // empty the list
  planes.select(null);                           // un-highlight the plane
}

// ---------- 4. Plane tracking ----------
const planes = new PlaneTracker(scene);

// ---------- 5. Start / stop AR ----------
startBtn.onclick = async () => {
  try {
    const session = await startARSession(overlay);
    renderer.xr.setReferenceSpaceType('local-floor');
    await renderer.xr.setSession(session);

    // 'select' fires when the user taps the screen (outside the buttons).
    session.addEventListener('select', onTap);

    startBtn.hidden = true;
    stopBtn.hidden = false;
    clearBtn.hidden = false;
    statusEl.textContent = 'Move the phone slowly over the desk or floor until outlines appear.';

    session.addEventListener('end', () => {
      startBtn.hidden = false;
      stopBtn.hidden = true;
      clearBtn.hidden = true;
      clearCubes();
      statusEl.textContent = 'AR ended. Tap Start AR to try again.';
    });
  } catch (err) {
    statusEl.textContent = 'Could not start AR: ' + err.message;
  }
};
stopBtn.onclick = () => renderer.xr.getSession()?.end();
clearBtn.onclick = () => {
  clearCubes();
  statusEl.textContent = 'Cleared. Tap inside an outline to place a cube.';
};

// ---------- 6. Handling a tap ----------
async function onTap(event) {
  const refSpace = renderer.xr.getReferenceSpace();

  // For a screen tap, the input source's "target ray" starts at the phone and points
  // through the tapped pixel. Its pose = ray origin + orientation; the ray points along local -Z.
  const rayPose = event.frame.getPose(event.inputSource.targetRaySpace, refSpace);
  if (!rayPose) return;

  const p = rayPose.transform.position;
  const o = rayPose.transform.orientation;
  const origin = new THREE.Vector3(p.x, p.y, p.z);
  const direction = new THREE.Vector3(0, 0, -1)
    .applyQuaternion(new THREE.Quaternion(o.x, o.y, o.z, o.w));

  const hit = pickPlane(origin, direction, planes.planes);
  if (!hit) {
    statusEl.textContent = 'No plane there. Tap inside an outline.';
    return;
  }

  planes.select(hit.plane);

  // Fallback if anchors are unavailable: plane matrix × "move to the hit point inside the plane".
  const planeMatrix = planes.planes.get(hit.plane).matrix;
  const fallback = planeMatrix.clone()
    .multiply(new THREE.Matrix4().makeTranslation(hit.local.x, 0, hit.local.z));

  const obj = new AnchoredObject(scene, makeCube());
  placedCubes.push(obj);
  const anchored = await obj.placeOnPlane(event.frame, hit.plane, hit.local, fallback);

  statusEl.textContent =
    `Selected ${hit.plane.orientation} plane, ${hit.distance.toFixed(2)} m away. ` +
    `${placedCubes.length} cube(s). ` +
    (anchored ? 'Anchored.' : 'Anchors unavailable: placed at a fixed position.');
}

// ---------- 7. Frame loop ----------
let lastStatusUpdate = 0;
renderer.setAnimationLoop((time, frame) => {
  if (frame) {
    const refSpace = renderer.xr.getReferenceSpace();
    planes.update(frame, refSpace);
    for (const obj of placedCubes) obj.update(frame, refSpace);   // follow each anchor

    // Until something is selected, show how many planes we see (twice a second, not every frame).
    if (!planes.selected && time - lastStatusUpdate > 500) {
      lastStatusUpdate = time;
      const c = planes.count();
      statusEl.textContent = c.total
        ? `${c.total} plane(s) found (${c.horizontal} horizontal). Tap inside an outline.`
        : 'Move the phone slowly over the desk or floor until outlines appear.';
    }
  }
  for (const obj of placedCubes) obj.group.children[0].rotation.y += 0.01;   // spin every cube
  renderer.render(scene, camera);
});

// ---------- 8. Resize + support check ----------
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

isARSupported().then((ok) => {
  startBtn.disabled = !ok;
  statusEl.textContent = ok
    ? 'Ready. Tap Start AR.'
    : 'AR is not supported here. Open this page in Chrome on your phone.';
});
