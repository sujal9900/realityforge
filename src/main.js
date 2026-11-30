// main.js — the entry point. Sets up Three.js, starts AR, and runs the frame loop.
import * as THREE from 'three';
import { isARSupported, startARSession } from './xr/session.js';

// ---------- 1. Grab the HTML elements ----------
const overlay  = document.getElementById('overlay');
const statusEl = document.getElementById('status');
const startBtn = document.getElementById('startBtn');
const stopBtn  = document.getElementById('stopBtn');

// ---------- 2. Three.js basics: renderer, scene, camera ----------
// Renderer = draws the scene into a <canvas> using WebGL.
// alpha: true = transparent background, so the real camera image shows through in AR.
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(window.devicePixelRatio);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.xr.enabled = true;                       // let Three.js drive WebXR rendering
document.body.appendChild(renderer.domElement);   // put the canvas on the page

// Scene = the container for everything we draw.
const scene = new THREE.Scene();

// Camera = our viewpoint. In AR, Three.js replaces it with the phone's real pose every frame.
const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.01, 20);

// Light, so the cube is not flat black. Hemisphere light = sky colour from above, ground colour from below.
scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 3));

// ---------- 3. The cube ----------
// A Mesh = geometry (shape) + material (how the surface looks). Units are metres: 0.1 = 10 cm.
const cube = new THREE.Mesh(
  new THREE.BoxGeometry(0.05, 0.05, 0.05),
  new THREE.MeshStandardMaterial({ color: 0xff0000 })
);
cube.visible = false;   // hidden until we know where the phone is
scene.add(cube);

// ---------- 4. Starting and stopping AR ----------
let cubePlaced = false;

startBtn.onclick = async () => {
  try {
    const session = await startARSession(overlay);
    renderer.xr.setReferenceSpaceType('local-floor');  // must match the feature we required
    await renderer.xr.setSession(session);              // Three.js now renders into the AR view

    cubePlaced = false;
    startBtn.hidden = true;
    stopBtn.hidden = false;
    statusEl.textContent = 'AR running. A blue cube will appear 50 cm in front of the phone.';

    session.addEventListener('end', () => {
      startBtn.hidden = false;
      stopBtn.hidden = true;
      cube.visible = false;
      statusEl.textContent = 'AR ended. Tap Start AR to try again.';
    });
  } catch (err) {
    statusEl.textContent = 'Could not start AR: ' + err.message;
  }
};

stopBtn.onclick = () => renderer.xr.getSession()?.end();

// ---------- 5. The frame loop ----------
// Runs once per frame (~30 times/s on your phone). In AR, 'frame' is the XRFrame for this moment.
renderer.setAnimationLoop((time, frame) => {
  if (frame && !cubePlaced) {
    placeCubeInFrontOfViewer(frame);
  }
  cube.rotation.y += 0.01;           // slow spin, so we can see it is 3D
  renderer.render(scene, camera);
});

// Uses the phone's pose (position + orientation) to put the cube 1 m in front of it.
function placeCubeInFrontOfViewer(frame) {
  const refSpace = renderer.xr.getReferenceSpace();   // our 'local-floor' coordinate system
  const pose = frame.getViewerPose(refSpace);         // where is the phone right now?
  if (!pose) return;                                   // tracking not ready yet: try next frame

  const p = pose.transform.position;      // {x, y, z} in metres
  const o = pose.transform.orientation;   // rotation as a quaternion {x, y, z, w}

  // The phone looks down its local -Z axis. Rotate (0, 0, -1) by the phone's orientation
  // to get "forward" in world coordinates.
  const forward = new THREE.Vector3(0, 0, -1)
    .applyQuaternion(new THREE.Quaternion(o.x, o.y, o.z, o.w));

  // cube position = phone position + 0.5 × forward
  cube.position.set(p.x, p.y, p.z).addScaledVector(forward, 1.0);
  cube.position.y = 0.025;
  cube.visible = true;
  cubePlaced = true;
}

// ---------- 6. Keep the canvas sized to the window (outside AR) ----------
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ---------- 7. On load: check support ----------
isARSupported().then((ok) => {
  startBtn.disabled = !ok;
  statusEl.textContent = ok
    ? 'Ready. Tap Start AR.'
    : 'AR is not supported here. Open this page in Chrome on your phone.';
});
