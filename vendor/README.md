# vendor/

Third-party code served from this repository instead of a CDN, so that the
executable surface of the site is fixed at whatever is committed here.

| Path | Package | Version | License |
|---|---|---|---|
| `three/` | [three](https://github.com/mrdoob/three.js) | 0.160.0 | MIT |

## three/

Fetched from `https://cdn.jsdelivr.net/npm/three@0.160.0/`, following the static
import graph from the six entry points `panels/model-viewer.js` uses until it
closed — 10 files, ~1.4 MB.

```
build/three.module.js
examples/jsm/controls/OrbitControls.js
examples/jsm/loaders/GLTFLoader.js
examples/jsm/postprocessing/{EffectComposer,RenderPass,ShaderPass,MaskPass,Pass}.js
examples/jsm/shaders/CopyShader.js
examples/jsm/utils/BufferGeometryUtils.js
```

**One modification to upstream:** the seven addon files that imported the bare
specifier `'three'` now import `'../../../build/three.module.js'` instead:

```
sed -i "s|^} from 'three';$|} from '../../../build/three.module.js';|" <files>
```

That removes the need for an inline `<script type="importmap">` in
`index.html`, which in turn is what lets the CSP run `script-src 'self'` with
no inline allowance and no hash to keep in sync. Nothing else in these files
is changed. To upgrade three.js, re-fetch and re-apply that one substitution.

## Speech libraries

The third-party code behind voice lives with the comms system, so it can be
replaced along with it. See `comms/README.md`.
