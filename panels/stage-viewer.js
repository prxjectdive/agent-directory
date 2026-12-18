// ============================================================================
// STAGE VIEWER — the 3D window shared by the VIEW tab and the AVATAR panel
// ============================================================================
// Drag rotates, scroll or pinch zooms. Fully zoomed out the camera centres on
// the body, and it climbs to the face as it closes in. Toon shaded as in
// Blender, with no film pass. Change the look or the controls here and both
// windows follow.
//
// Three.js is vendored under vendor/three/ — see vendor/README.md. Imports are
// relative so the page needs no inline <script type="importmap">.

import * as THREE from '../vendor/three/build/three.module.js';
import { OrbitControls } from '../vendor/three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from '../vendor/three/examples/jsm/loaders/GLTFLoader.js';
import { attachTip } from '../wired/tooltip.js';

const FACE_HEIGHT = 0.85;   // where the middle of the face is, as a share of the model's height
const HEAD_SIZE   = 0.3;    // how much of that height the head takes up, hair included

// The Blender camera: a 100 mm lens on an 80 mm sensor, rendered square
const CAMERA_FOV  = THREE.MathUtils.radToDeg(2 * Math.atan(80 / 2 / 100));   // 43.6 degrees

// The key light's place in the owner's Blender file (z 5.0 up, 2.81 in front of a
// model 4.24 high), in model heights. About 26 degrees above the face
const LIGHT_UP    = 5.0 / 4.2421;
const LIGHT_OUT   = 2.8118 / 4.2421;
const SHADE       = 0.5614; // the shaded tone, the middle stop of the Blender file's Color Ramp
// Where the shade starts: how squarely a surface faces the light, 1 facing it, -1
// facing away. Well below 0, as the owner's Blender ramp is, so the chin stays lit
const SHADE_FROM  = -0.5;
const CAST_SHADOWS = true;

// Zoom easing and inertia. Amounts are in log distance: one scroll notch is about 0.05
const SMOOTH_TIME = 0.08;   // seconds; how softly each step arrives
const FLICK       = 0.12;   // this much in quick succession starts a glide
const FLICK_TIME  = 0.15;   // seconds over which "quick succession" fades
const GLIDE_TIME  = 0.25;   // how long a glide takes to die away, in seconds

// The floor: an irregular wireframe mesh with a dot on each vertex, fading out from the
// model's feet. Lengths are in stage units, where the model stands 5 high
const FLOOR_RADIUS = 11.25;         // from the middle to where it has faded away
const FLOOR_POINTS = 160;         // vertices: fewer means bigger triangles
const FLOOR_GAP    = 1.2;         // vertices are never nearer each other than this
const FLOOR_SOLID  = 1.5;         // full strength this far out, gone at the edge
const FLOOR_COLOR  = 0xffffff;
const FLOOR_LINES  = 0.2;         // opacity of the lines
const FLOOR_DOTS   = 0.5;         // and of the dots
const DOT_SIZE     = 1.8;         // pixels across, seen from about the full-body zoom

// Blender 5.2's AgX view transform, baked from its own table: 33 steps each of red,
// green and blue, sRGB in and out. three's own AgX only approximates it
const LUT_URL  = new URL('./agx-blender.bin', import.meta.url);
const LUT_SIZE = 33;
const blenderLut = { value: null };   // shared by every material
const HOME_TILT = Math.PI / 2 - 0.02;   // the camera level, as it is when first shown

let lutLoad = null;           // one download for every viewer
function loadLut() {
    lutLoad ??= fetchLut().catch(err => { lutLoad = null; throw err; });
    return lutLoad;
}

async function fetchLut() {
    const response = await fetch(LUT_URL);
    if (!response.ok) throw new Error(`colour table: HTTP ${response.status}`);
    const rgb = new Uint8Array(await response.arrayBuffer());
    const rgba = new Uint8Array(LUT_SIZE ** 3 * 4).fill(255);
    for (let i = 0; i < LUT_SIZE ** 3; i++) rgba.set(rgb.subarray(i * 3, i * 3 + 3), i * 4);
    const lut = new THREE.Data3DTexture(rgba, LUT_SIZE, LUT_SIZE, LUT_SIZE);
    lut.minFilter = lut.magFilter = THREE.LinearFilter;
    lut.needsUpdate = true;
    blenderLut.value = lut;
}

// Replaces three's tone mapping and sRGB output with the Blender table
function useBlenderView(shader) {
    shader.uniforms.blenderLut = blenderLut;
    shader.fragmentShader = 'uniform highp sampler3D blenderLut;\n' + shader.fragmentShader
        .replace('#include <colorspace_fragment>', '')
        .replace('#include <tonemapping_fragment>', `
            vec3 lit = clamp( gl_FragColor.rgb, 0.0, 1.0 );
            vec3 at = mix( lit * 12.92, 1.055 * pow( lit, vec3( 1.0 / 2.4 ) ) - 0.055, step( 0.0031308, lit ) );
            gl_FragColor.rgb = texture( blenderLut, at * ${(LUT_SIZE - 1) / LUT_SIZE} + ${0.5 / LUT_SIZE} ).rgb;`);
}

// Cel shading: the texture's own colour where the key light reaches, one darker
// tone where it doesn't, and a hard edge between. D1-VE's export paints its texture
// as glow over black, which no light can touch, so that becomes the surface colour.
function toToon(model) {
    // Two tones, looked up by how squarely the surface faces the light
    const ramp = Uint8Array.from({ length: 16 }, (_, i) => ((i + 0.5) / 8 - 1 > SHADE_FROM ? 255 : 0));
    const steps = new THREE.DataTexture(ramp, ramp.length, 1, THREE.RedFormat);
    steps.needsUpdate = true;
    model.traverse(child => {
        const old = child.material;
        if (!old) return;
        const painted = old.emissiveMap && !old.map;
        child.material = new THREE.MeshToonMaterial({
            map:         painted ? old.emissiveMap : old.map,
            color:       painted ? 0xffffff : old.color,
            gradientMap: steps,
            side:        old.side,
            transparent: old.transparent,
            alphaTest:   old.alphaTest,
        });
        child.material.flatShading = true;   // the low-poly facets, as modelled
        child.material.onBeforeCompile = useBlenderView;
        old.dispose();
    });
}

// Points strewn at random over a square, each at least `gap` from every other. Stopping
// at `count`, short of what would fit, leaves them loose instead of packed
function scatter(half, count, gap) {
    const points = [];
    for (let tries = 0; tries < 6000 && points.length < count; tries++) {
        const x = (Math.random() * 2 - 1) * half, z = (Math.random() * 2 - 1) * half;
        if (points.every(p => Math.hypot(p[0] - x, p[1] - z) >= gap)) points.push([x, z]);
    }
    return points;
}

// The edges of the points' Delaunay triangulation, the one with the fewest slivers
// (Bowyer-Watson: add a point, clear the triangles whose circle holds it, refill)
function triangleEdges(points) {
    const count = points.length;
    const all = [...points, [-1000, -1000], [1000, -1000], [0, 1000]];   // one around them all
    const triangle = (a, b, c) => {
        const [ax, ay] = all[a], [bx, by] = all[b], [cx, cy] = all[c];
        const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
        const a2 = ax * ax + ay * ay, b2 = bx * bx + by * by, c2 = cx * cx + cy * cy;
        const x = (a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d;
        const y = (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d;
        return { corners: [a, b, c], x, y, r: Math.hypot(ax - x, ay - y) };
    };
    const sides = ({ corners: [a, b, c] }) => [[a, b], [b, c], [c, a]].map(e => e.sort((m, n) => m - n).join());

    let triangles = [triangle(count, count + 1, count + 2)];
    for (let i = 0; i < count; i++) {
        const hit = t => Math.hypot(points[i][0] - t.x, points[i][1] - t.y) < t.r;
        const seen = new Map();             // a side of two cleared triangles is inside the hole
        for (const t of triangles.filter(hit)) for (const side of sides(t)) seen.set(side, (seen.get(side) ?? 0) + 1);
        triangles = triangles.filter(t => !hit(t));
        for (const [side, times] of seen) {
            if (times === 1) triangles.push(triangle(...side.split(',').map(Number), i));
        }
    }
    return [...new Set(triangles.flatMap(sides))]
        .map(side => side.split(',').map(Number))
        .filter(([a, b]) => a < count && b < count);
}

let floorLayout = null;       // new on each page load, shared by every viewer

function createFloor(pixelRatio) {
    const edge = FLOOR_RADIUS;
    const points = floorLayout ??= scatter(edge, FLOOR_POINTS, FLOOR_GAP);
    const flat = i => [points[i][0], 0, points[i][1]];
    const dots = points.flatMap((_, i) => flat(i));
    const lines = triangleEdges(points).flatMap(([a, b]) => [...flat(a), ...flat(b)]);
    const shape = points => new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points, 3));

    // Its own shader, so the colour is written as given: no lights, no Blender view
    const material = (opacity, round) => new THREE.ShaderMaterial({
        transparent: true,
        depthWrite:  false,
        uniforms: {
            color:   { value: new THREE.Color().setHex(FLOOR_COLOR, THREE.LinearSRGBColorSpace) },
            opacity: { value: opacity },
        },
        vertexShader: `
            varying vec2 floorAt;
            void main() {
                floorAt = position.xz;
                vec4 seen = modelViewMatrix * vec4( position, 1.0 );
                gl_PointSize = clamp( ${(DOT_SIZE * 7 * pixelRatio).toFixed(1)} / -seen.z, ${pixelRatio.toFixed(1)}, ${(DOT_SIZE * 2 * pixelRatio).toFixed(1)} );
                gl_Position = projectionMatrix * seen;
            }`,
        fragmentShader: `
            uniform vec3 color;
            uniform float opacity;
            varying vec2 floorAt;
            void main() {
                ${round ? 'if ( length( gl_PointCoord - 0.5 ) > 0.5 ) discard;' : ''}
                float fade = 1.0 - smoothstep( ${FLOOR_SOLID.toFixed(1)}, ${edge.toFixed(1)}, length( floorAt ) );
                gl_FragColor = vec4( color, opacity * fade );
            }`,
    });

    const floor = new THREE.Group();
    floor.add(new THREE.LineSegments(shape(lines), material(FLOOR_LINES, false)),
              new THREE.Points(shape(dots), material(FLOOR_DOTS, true)));
    floor.visible = false;          // shown along with a model
    return floor;
}

// Renderer, camera and lights: the model's own colours. Throws without WebGL.
function createStage(canvas) {
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;   // crisp edges suit the look

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x000000);
    const camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 0.01, 100);

    // The two add up to PI, so a lit surface shows exactly its texture colour, as Blender shows it
    scene.add(new THREE.AmbientLight(0xffffff, Math.PI * SHADE));

    // Key light: small and near, like the one in Blender, so it strikes each part of
    // the model from its own direction. No falloff: the two tones don't need it.
    // The model stands 5 high, so it aims at the middle
    const key = new THREE.SpotLight(0xffffff, Math.PI * (1 - SHADE), 0, Math.PI / 4, 0, 0);
    key.target.position.set(0, 2.5, 0);
    key.castShadow = CAST_SHADOWS;
    key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, { near: 1, far: 20 });
    key.shadow.bias = -0.0005;
    key.shadow.normalBias = 0.02;
    scene.add(key, key.target);

    const floor = createFloor(renderer.getPixelRatio());
    scene.add(floor);

    return { renderer, scene, camera, key, floor };
}

// Scales a loaded model to stage size, stands it on the floor facing the camera,
// and returns its size there
export function prepareModel(model) {
    // Auto-scale and ground to floor
    const box    = new THREE.Box3().setFromObject(model);
    const size   = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z);
    const scale  = 5 / maxDim;

    model.scale.setScalar(scale);

    // Face toward camera. Before centring: turning afterwards swings it off-centre
    model.rotation.y = Math.PI / 2;

    // Recompute after scaling and turning
    const box2 = new THREE.Box3().setFromObject(model);
    const center2 = box2.getCenter(new THREE.Vector3());

    // Center X/Z only — keep Y so feet sit exactly on y=0 floor
    model.position.x -= center2.x;
    model.position.z -= center2.z;
    model.position.y -= box2.min.y;

    model.traverse(child => {
        if (child.isMesh) {
            child.castShadow    = true;
            child.receiveShadow = true;
            // Ensure material responds to lights
            if (child.material && child.material.isMeshBasicMaterial) {
                child.material = new THREE.MeshStandardMaterial({
                    color: child.material.color,
                    map:   child.material.map,
                    roughness: 0.7,
                    metalness: 0.1,
                });
            }
        }
    });

    return new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3());
}

// Frees a model's geometry, materials and textures
function dispose(root) {
    root.traverse(child => {
        if (!child.isMesh) return;
        child.geometry?.dispose();
        [].concat(child.material ?? []).forEach(m => {
            // material.dispose() does not release the textures it points at
            Object.values(m).forEach(v => { if (v?.isTexture) v.dispose(); });
            m.dispose();
        });
    });
}

// Builds a viewer inside `view`, an element with the avatar-view class.
// Returns { load, showStage, unload, resize }, or null without WebGL.
export function createViewer(view) {
    const canvas = document.createElement('canvas');
    const message = Object.assign(document.createElement('div'), { className: 'avatar-view-message' });
    view.append(canvas, message);

    let stage;
    try {
        stage = createStage(canvas);
    } catch (err) {
        console.error('[VIEWER] WebGL unavailable:', err);
        message.textContent = 'VIEW UNAVAILABLE';
        return null;
    }

    let size = null;                        // the loaded model's, once it is in
    let model = null;
    let loads = 0;                          // makes a load that has been overtaken stale
    const zoom = { goal: null, shown: null, burst: 0, speed: 0 };   // for easing and inertia
    let resetting = false;                  // easing back to the home view

    const controls = new OrbitControls(stage.camera, canvas);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.enablePan     = false;   // the zoom decides what is centred

    const resetButton = createResetButton();
    view.append(resetButton);
    canvas.addEventListener('wheel', () => { resetting = false; }, { passive: true });   // the operator takes over
    canvas.addEventListener('pointerdown', () => {   // a click catches it
        resetting = false;
        zoom.speed = 0;
        zoom.goal = zoom.shown;
    });
    new ResizeObserver(resize).observe(view);

    // Back to an empty window, with nothing left over for the next model
    function unload() {
        loads++;
        message.textContent = '';
        if (model) {
            stage.scene.remove(model);
            dispose(model);
        }
        model = size = null;
        stage.floor.visible = false;
        resetting = false;
        controls.enableDamping = false;     // spend any spin still in hand
        controls.update();
        controls.enableDamping = true;
        controls.minDistance = 0;
        controls.maxDistance = Infinity;
        controls.maxPolarAngle = Math.PI;
        zoom.goal = zoom.shown = null;
        zoom.burst = zoom.speed = 0;
        resetButton.setAttribute('aria-disabled', 'true');
    }

    // The floor alone, framed as it would be around a model of this size
    function showStage(width = 4, height = 5, depth = 1.5) {
        unload();
        size = new THREE.Vector3(width, height, depth);
        frame();
    }

    function frame() {
        stage.floor.visible = true;
        controls.target.set(0, size.y / 2, 0);
        stage.camera.position.set(0, size.y / 2, 1);
        resize();             // places the camera, now or when the window next shows
    }

    // Resolves true once the model is showing, false if another load or an
    // unload overtook this one
    async function load(path, loading) {
        unload();
        const token = loads;
        message.textContent = loading;
        try {
            const [gltf] = await Promise.all([new GLTFLoader().loadAsync(path), loadLut()]);
            if (token !== loads) { dispose(gltf.scene); return false; }
            size = prepareModel(gltf.scene);
            toToon(gltf.scene);
            model = gltf.scene;
            stage.scene.add(model);
            message.textContent = '';
            frame();
            return true;
        } catch (err) {
            if (token !== loads) return false;
            throw err;
        }
    }

    let then = performance.now();
    (function animate(now = then) {
        requestAnimationFrame(animate);
        const dt = Math.min((now - then) / 1000, 0.05);
        then = now;
        // Hidden tab or closed drawer (only moved off-screen): nothing to draw
        const box = view.getBoundingClientRect();
        if (!box.width || !box.height || box.right <= 0 || box.left >= window.innerWidth
            || box.bottom <= 0 || box.top >= window.innerHeight) {
            zoom.speed = 0;
            return;
        }
        controls.update();
        if (size) {
            if (resetting) easeHome(dt);
            else glide(dt);
            centre();
            showMoved();
            aimLight();
        }
        stage.renderer.render(stage.scene, stage.camera);
    })();

    // The light stays on the viewer's side as they turn the model
    function aimLight() {
        const around = controls.getAzimuthalAngle();
        const out = size.y * LIGHT_OUT;
        stage.key.position.set(out * Math.sin(around), size.y * LIGHT_UP, out * Math.cos(around));
    }

    // How far back the whole body fits the window, whatever its shape
    function fitDistance() {
        const { camera } = stage;
        const half = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
        return 1.08 * Math.max(size.y / 2 / half, size.x / 2 / (half * camera.aspect)) + size.z / 2;
    }

    // The closest zoom: as near as the whole head still fits
    function headDistance() {
        const { camera } = stage;
        const half = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
        const head = size.y * HEAD_SIZE;
        return head / 2 / (half * Math.min(1, camera.aspect)) + head / 4;
    }

    // Each zoom step eases in, and big, fast zooming carries on after the input stops.
    // OrbitControls moves the camera at once, so read how far it moved since last
    // frame (wheel and pinch both count), add that to the goal and ease toward it.
    function glide(dt) {
        const { camera } = stage;
        const distance = camera.position.distanceTo(controls.target);
        if (zoom.shown === null) zoom.goal = zoom.shown = distance;
        const step = Math.log(distance / zoom.shown);
        let goal = zoom.goal;

        zoom.burst *= Math.exp(-dt / FLICK_TIME);
        if (Math.abs(step) > 1e-5) {
            if (step * zoom.speed < 0) zoom.speed = zoom.burst = 0;   // zooming back stops it
            zoom.burst += Math.abs(step);
            if (zoom.burst > FLICK) zoom.speed += step / GLIDE_TIME;
            goal *= Math.exp(step);
        }
        zoom.speed *= Math.exp(-dt / GLIDE_TIME);
        if (Math.abs(zoom.speed) > 0.01) goal *= Math.exp(zoom.speed * dt);

        zoom.goal = THREE.MathUtils.clamp(goal, controls.minDistance, controls.maxDistance);
        if (zoom.goal !== goal) zoom.speed = 0;   // reached an end

        zoom.shown *= Math.pow(zoom.goal / zoom.shown, 1 - Math.exp(-dt / SMOOTH_TIME));
        camera.position.sub(controls.target).setLength(zoom.shown).add(controls.target);
    }

    // Puts the camera back where it started: fully out, facing the front, level.
    // The avatar itself is not touched
    function createResetButton() {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'avatar-reset';
        button.setAttribute('aria-label', 'Reset view');
        button.dataset.tip = 'Reset view';
        attachTip(button);
        button.setAttribute('aria-disabled', 'true');   // hidden by CSS until the view moves
        button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.5-5.8M4 4v5h5"/></svg>';
        button.addEventListener('click', () => {
            if (button.getAttribute('aria-disabled') === 'true') return;
            // Without damping, one update spends any spin still in hand
            controls.enableDamping = false;
            controls.update();
            controls.enableDamping = true;
            zoom.speed = zoom.burst = 0;
            resetting = true;
        });
        return button;
    }

    function easeHome(dt) {
        const { camera } = stage;
        const at = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
        const left = Math.exp(-dt / SMOOTH_TIME);   // how much of the way remains after this frame
        at.theta *= left;
        at.phi = HOME_TILT + (at.phi - HOME_TILT) * left;
        at.radius = controls.maxDistance * Math.pow(at.radius / controls.maxDistance, left);
        if (Math.abs(at.theta) < 0.002 && Math.abs(at.phi - HOME_TILT) < 0.002 && at.radius > controls.maxDistance * 0.998) {
            at.set(controls.maxDistance, HOME_TILT, 0);
            resetting = false;
        }
        camera.position.setFromSpherical(at).add(controls.target);
        camera.lookAt(controls.target);
        zoom.goal = zoom.shown = at.radius;
    }

    // The button appears once the view is anywhere but home
    function showMoved() {
        if (controls.maxDistance === Infinity) return;
        const moved = Math.abs(controls.getAzimuthalAngle()) > 0.01
            || Math.abs(controls.getPolarAngle() - HOME_TILT) > 0.01
            || stage.camera.position.distanceTo(controls.target) < controls.maxDistance * 0.995;
        resetButton.setAttribute('aria-disabled', String(!moved));
    }

    // Slide camera and target up or down together, so the angle and zoom hold
    function centre() {
        const { camera } = stage;
        if (controls.maxDistance === Infinity) return;   // not sized yet
        const distance = camera.position.distanceTo(controls.target);
        // How far in, 0 to 1. By ratio, so every scroll notch counts the same
        const zoomed = Math.log(controls.maxDistance / distance) / Math.log(controls.maxDistance / controls.minDistance);
        // An S-curve: it leaves the body gently, sweeps up and settles on the face
        const y = size.y * THREE.MathUtils.lerp(0.5, FACE_HEIGHT, THREE.MathUtils.smoothstep(zoomed, 0, 1));
        camera.position.y += y - controls.target.y;
        controls.target.y = y;

        // Tilt: the camera may drop below what it is aimed at, but never lower than
        // it can when fully out (level with the middle of the body). So there is no
        // looking up from there, and more of it the closer in it is
        const drop = THREE.MathUtils.clamp((size.y * 0.5 - y) / distance, -1, 1);
        controls.maxPolarAngle = Math.acos(drop) - 0.02;
    }

    function resize() {
        const W = view.clientWidth;
        const H = view.clientHeight;
        if (!W || !H) return;
        const { camera, renderer } = stage;
        // No limit yet means the model has only just arrived: start fully out
        const wasOut = size && (controls.maxDistance === Infinity
            || camera.position.distanceTo(controls.target) >= controls.maxDistance - 0.01);
        camera.aspect = W / H;
        camera.updateProjectionMatrix();
        renderer.setSize(W, H, false);   // CSS sizes the canvas
        if (!size) return;
        zoom.shown = null;        // a change of shape is not the operator zooming
        zoom.speed = 0;
        controls.minDistance = headDistance();
        controls.maxDistance = fitDistance();
        // Fully zoomed out stays fully zoomed out
        if (wasOut) camera.position.sub(controls.target).setLength(controls.maxDistance).add(controls.target);
    }

    return { load, showStage, unload, resize };
}
