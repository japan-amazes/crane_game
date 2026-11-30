// Isolated royal interior prototype for Three.js r187. Cabinet units are cm.
const SIDE = 19.52;
const BACK = -14.6;
const FRONT = 14;
const UPPER = 43.15;
const LOWER = 0.68;
const LENS_X = SIDE - 0.54;
const LENS_RISE = 0.37;
const RAIL_CENTER_Z = -0.10;

function canvasMap(THREE, width, height, draw) {
  const image = document.createElement('canvas');
  image.width = width;
  image.height = height;
  draw(image.getContext('2d'), width, height);
  const map = new THREE.CanvasTexture(image);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

function backMap(THREE, art) {
  return canvasMap(THREE, 640, 896, (ctx, w, h) => {
    ctx.drawImage(art, 0, 0, w, h);
    // Preserve the existing artwork. Build a dark red surround and warm
    // falloff where the upper and lower light rails meet the rear panel.
    const vignette = ctx.createRadialGradient(w*.51,h*.43,w*.10,w*.51,h*.46,w*.69);
    vignette.addColorStop(0,'rgba(58,0,16,0)');
    vignette.addColorStop(.57,'rgba(36,0,10,.04)');
    vignette.addColorStop(1,'rgba(27,2,10,.63)');
    ctx.fillStyle = vignette;ctx.fillRect(0,0,w,h);
    ctx.globalCompositeOperation='screen';
    const center=ctx.createRadialGradient(w*.51,h*.47,w*.04,w*.51,h*.47,w*.43);
    center.addColorStop(0,'rgba(160,6,24,.37)');
    center.addColorStop(.70,'rgba(141,4,19,.14)');
    center.addColorStop(1,'rgba(141,4,19,0)');
    ctx.fillStyle=center;ctx.fillRect(0,0,w,h);
    for(const x of [w*.031,w*.969]) {
      for (const [y,radius,strength] of [
        [h*(56-UPPER)/58,w*.255,.58],[h*(56-LOWER)/58,w*.235,.36],
      ]) {
        ctx.save();
        ctx.translate(x,y);
        ctx.scale(1,1.46);
        const spill=ctx.createRadialGradient(0,0,0,0,0,radius);
        spill.addColorStop(0,`rgba(244,119,46,${strength})`);
        spill.addColorStop(.43,`rgba(224,51,18,${strength*.55})`);
        spill.addColorStop(1,'rgba(200,22,8,0)');
        ctx.fillStyle=spill;ctx.fillRect(-radius,-radius,radius*2,radius*2);
        ctx.restore();
      }
    }
    ctx.globalCompositeOperation='source-over';
    ctx.strokeStyle='rgba(255,158,100,.069)';
    ctx.lineWidth=1;
    for(let y=5;y<h;y+=21) for(let x=5+(y%42>21?11:0);x<w;x+=22) {
      ctx.beginPath();
      ctx.moveTo(x,y-4);ctx.quadraticCurveTo(x+1,y-1,x+4,y);
      ctx.quadraticCurveTo(x+1,y+1,x,y+4);ctx.quadraticCurveTo(x-1,y+1,x-4,y);
      ctx.quadraticCurveTo(x-1,y-1,x,y-4);ctx.stroke();
    }
  });
}

function floorMap(THREE) {
  return canvasMap(THREE, 512, 512, (ctx, width, height) => {
    const map = ctx.createImageData(width, height);
    let random = 19714;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
        const noise = (random / 4294967296 - .5) * 5;
        const a = Math.sin(x * .037 + Math.sin(y * .021) * 2.7 + Math.sin(x * .014 + y * .019) * 2);
        const b = Math.sin(y * .063 + Math.sin(x * .039 + y * .017) * 2.3 + a * 1.5);
        const vein = Math.pow(1 - Math.abs(b), 16);
        const tone = 5 * a + 14 * vein + noise;
        const i = (y * width + x) * 4;
        map.data.set([89 + tone, 9 + .28 * tone, 25 + .46 * tone, 255], i);
      }
    }
    ctx.putImageData(map, 0, 0);
  });
}

function warmMetalMap(THREE, renderer) {
  const stage = new THREE.Scene();
  stage.background = new THREE.Color(0x402310);
  for (const [width, height, x, y, z, color, gain] of [
    [8, 15, -3, 2, 10, 0xffca79, .96], [1.8, 19, 5.5, 1, 8, 0xffdb9b, 1.3],
    [4.4, 20, -8, 2, 2, 0xea883c, .78], [13, 4.3, 0, 8, 4, 0xffd89b, 1.15],
    [7, 12, 8, -4, -6, 0xbf4d21, .5],
  ]) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({
      color: new THREE.Color(color).multiplyScalar(gain), side: THREE.DoubleSide,
    }));
    m.position.set(x, y, z);
    m.lookAt(0, 0, 0);
    stage.add(m);
  }
  const gen = new THREE.PMREMGenerator(renderer);
  try {
    return gen.fromScene(stage, .08, .1, 40, { size: 128 });
  } finally {
    gen.dispose();
    for (const m of stage.children) { m.geometry.dispose(); m.material.dispose(); }
  }
}

// Mirror ray intersects the real rail plane. The broad lobe pretends to be
// roughness; the narrow lobe leaves a clearly readable elongated highlight.
const railOptics = `
float railReflection(vec3 p, vec3 ray, vec3 normal, vec3 center, float spread) {
  float direct = dot(ray, normal);
  if (abs(direct) < 0.001) return 0.0;
  float t = dot(center - p, normal) / direct;
  if (t <= 0.0) return 0.0;
  vec3 q = p + ray * t;
  float useful = 1.0 - smoothstep(12.5, 13.3, abs(q.z - center.z));
  float delta = abs(dot(q - center, cross(normal, vec3(0.0, 0.0, 1.0))));
  float blur = spread + min(t, 85.0) * 0.012;
  return useful * (0.74 * exp(-pow(delta / blur, 2.0)) +
    0.26 * exp(-pow(delta / (blur * 3.3), 2.0)));
}
`;

function makeFloor(THREE, previous, stone, floorReflection) {
  const material = previous.clone();
  material.roughness = .25;
  material.metalness = .12;
  material.onBeforeCompile = (program) => {
    program.uniforms.royalStone = { value: stone };
    program.uniforms.royalMirror = { value: floorReflection.target.texture };
    program.uniforms.royalMirrorProjection = { value: floorReflection.projection };
    program.uniforms.royalMirrorReady = floorReflection.ready;
    program.vertexShader = program.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRoyalPosition;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoyalPosition = (modelMatrix * vec4(position, 1.0)).xyz;');
    program.fragmentShader = program.fragmentShader
      .replace('#include <common>', `
        #include <common>
        varying vec3 vRoyalPosition;
        uniform sampler2D royalStone;
        uniform sampler2D royalMirror;
        uniform mat4 royalMirrorProjection;
        uniform float royalMirrorReady;
        ${railOptics}
      `)
      .replace('#include <opaque_fragment>', `
        vec3 p = vRoyalPosition;
        if (abs(p.x) > 20.0 || p.z < -14.6 || p.z > 14.2) discard;
        vec3 eye = normalize(cameraPosition - p);
        vec3 royalNormal = transformNormalByInverseViewMatrix(nonPerturbedNormal, viewMatrix);
        vec3 ray = reflect(-eye, royalNormal);
        vec3 rock = texture2D(royalStone, vec2(p.x / 40.0 + .5, p.z / 29.0 + .5)).rgb;
        float l = railReflection(p, ray, vec3(1, 0, 0), vec3(-${LENS_X}, ${LOWER+LENS_RISE}, ${RAIL_CENTER_Z}), .16);
        float r = railReflection(p, ray, vec3(1, 0, 0), vec3( ${LENS_X}, ${LOWER+LENS_RISE}, ${RAIL_CENTER_Z}), .16);
        float topL = railReflection(p, ray, vec3(1, 0, 0), vec3(-${LENS_X}, ${UPPER-LENS_RISE}, ${RAIL_CENTER_Z}), .52);
        float topR = railReflection(p, ray, vec3(1, 0, 0), vec3( ${LENS_X}, ${UPPER-LENS_RISE}, ${RAIL_CENTER_Z}), .52);
        float edge = exp(-abs(19.3 - abs(p.x)) * .41);
        float railExtent = 1.0 - smoothstep(11.5, 13.9, abs(p.z + .1));
        float upward = smoothstep(.35, .82, royalNormal.y);
        float edgeCore = exp(-pow((abs(p.x) - ${LENS_X-1.63}) / .39, 2.0));
        float edgeHalo = exp(-pow((abs(p.x) - ${LENS_X-1.63}) / 1.35, 2.0));
        float fresnel = pow(1.0-abs(dot(eye,royalNormal)),2.0);
        vec3 mirror = vec3(1.0,.50,.205) * (0.80*(l+r) + .105*(topL+topR) +
          railExtent * (edgeCore * (.33+.20*fresnel) + .103*edgeHalo));
        vec3 warmth = vec3(.102,.014,.007) * edge * railExtent;
        vec4 mirrorPosition = royalMirrorProjection * vec4(p, 1.0);
        vec2 mirrorUV = mirrorPosition.xy / max(.001, mirrorPosition.w) * .5 + .5;
        vec2 border = smoothstep(vec2(0.0),vec2(.033),min(mirrorUV,1.0-mirrorUV));
        float glossLod = mix(.21,.95,rock.r);
        vec3 reflected = textureLod(royalMirror,mirrorUV,glossLod).rgb;
        float floorGloss = (.41 + .45*fresnel) * border.x * border.y * royalMirrorReady;
        // The optical image is tinted by the red lacquer and softly reflected.
        vec3 optical = reflected * vec3(1.0,.79,.61) * floorGloss;
        outgoingLight = mix(outgoingLight * .20,
          outgoingLight * .16 + rock * .79 + mirror * .69 + warmth + optical, upward);
        #include <opaque_fragment>
      `);
  };
  material.customProgramCacheKey = () => 'royal-interior-review-floor-planar';
  return material;
}

function makeGlass(THREE, side) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { railSide: { value: side } },
    vertexShader: `
      varying vec3 vGlassPosition;
      void main() {
        vGlassPosition = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float railSide;
      varying vec3 vGlassPosition;
      ${railOptics}
      void main() {
        vec3 eye = normalize(cameraPosition - vGlassPosition);
        vec3 n = vec3(-railSide, 0, 0);
        vec3 ray = reflect(-eye, n);
        float grazing = 1.0 - abs(dot(eye, n));
        float farGlints = railReflection(vGlassPosition, ray, n, vec3(-railSide * ${LENS_X}, ${LOWER+LENS_RISE}, ${RAIL_CENTER_Z}), .32)
          + railReflection(vGlassPosition, ray, n, vec3(-railSide * ${LENS_X}, ${UPPER-LENS_RISE}, ${RAIL_CENTER_Z}), .48);
        float depth = vGlassPosition.z;
        float height = vGlassPosition.y;
        float falloff = 1.0-smoothstep(11.9,13.8,abs(depth + .10));
        float top = height - ${UPPER-LENS_RISE-2.55} + .071*depth;
        float base = height - ${LOWER+LENS_RISE+1.65} - .055*depth;
        float primary = falloff * (.51*exp(-pow(top/.19,2.0)) + .48*exp(-pow(base/.16,2.0)));
        float ghost = falloff * (.19*exp(-pow((top+.57)/.13,2.0))
          + .16*exp(-pow((base-.52)/.13,2.0)));
        float haze = falloff * (.21*exp(-abs(top)*.52) + .23*exp(-abs(base)*.57));
        float paneGate = smoothstep(1.5,8.5,height)*(1.0-smoothstep(35.0,45.0,height));
        float frame = paneGate * (
          .50*exp(-pow((depth+11.4)/.22,2.0)) +
          .18*exp(-pow((depth+9.3)/.66,2.0)) +
          .34*exp(-pow((depth-7.9)/.36,2.0)));
        float ceilings = 0.0;
        if (ray.y > .004) {
          float t = (47.298-height)/ray.y;
          vec3 hit = vGlassPosition + t*ray;
          float xGap = min(abs(hit.x), abs(abs(hit.x)-11.6));
          float zGap = abs(mod(hit.z+8.98,5.32)-2.66);
          float aperture = (1.0-smoothstep(1.8,2.27,xGap)) *
            (1.0-smoothstep(2.3,2.6,zGap)) *
            smoothstep(-8.8,-8.4,hit.z) * (1.0-smoothstep(6.55,6.8,hit.z));
          ceilings = .52 * aperture / (1.0+.008*t);
        }
        float paneBloom = paneGate * (.27*exp(-pow((depth+7.6)/1.95,2.0)) *
          exp(-pow((height-24.4)/14.1,2.0)));
        float specular = clamp(farGlints*.72 + primary*1.10 + ghost + haze + frame*1.08 + ceilings + paneBloom, 0.0, .94);
        float fresnel = pow(grazing,2.4);
        gl_FragColor = vec4(mix(vec3(.095,.009,.019),vec3(1.0,.73,.47),specular),
          .042 + .12*fresnel + specular*.68);
        #include <colorspace_fragment>
      }
    `,
  });
}

function createFloorReflection(THREE, renderer) {
  // One small render of the static cabinetry. The mirrored pass never
  // renders the gameplay scene, floor, or glass shaders.
  // Claude 変更：256×320 では床の映り込みが粗く見えるため、縦長の画面に合わせて大きくした
  const target = new THREE.WebGLRenderTarget(512, 1024, {
    minFilter: THREE.LinearMipmapLinearFilter,
    generateMipmaps: true,
  });
  const projection = new THREE.Matrix4();
  const ready = { value: 0 };
  const mirror = new THREE.PerspectiveCamera();
  const stage = new THREE.Scene();
  stage.background = new THREE.Color(0x1c070d);
  const pos = new THREE.Vector3(), forward = new THREE.Vector3(), up = new THREE.Vector3();
  const orientation = new THREE.Quaternion();
  const previousView = new THREE.Matrix4(), previousLens = new THREE.Matrix4();

  function render(camera) {
    camera.updateMatrixWorld();
    if (ready.value && camera.matrixWorld.equals(previousView) &&
        camera.projectionMatrix.equals(previousLens)) return;
    camera.getWorldPosition(pos);
    camera.getWorldDirection(forward);
    camera.getWorldQuaternion(orientation);
    up.set(0,1,0).applyQuaternion(orientation);
    pos.y *= -1; forward.y *= -1; up.y *= -1;
    mirror.position.copy(pos);
    mirror.up.copy(up);
    mirror.lookAt(pos.clone().add(forward));
    mirror.projectionMatrix.copy(camera.projectionMatrix);
    mirror.projectionMatrixInverse.copy(mirror.projectionMatrix).invert();
    mirror.updateMatrixWorld();
    projection.multiplyMatrices(mirror.projectionMatrix, mirror.matrixWorldInverse);
    const previousTarget = renderer.getRenderTarget();
    const shadowUpdates = renderer.shadowMap.autoUpdate;
    try {
      renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(target);
      renderer.clear();
      renderer.render(stage,mirror);
      previousView.copy(camera.matrixWorld);
      previousLens.copy(camera.projectionMatrix);
      ready.value = 1;
    } finally {
      renderer.setRenderTarget(previousTarget);
      renderer.shadowMap.autoUpdate = shadowUpdates;
    }
  }
  return { target, projection, ready, stage, render };
}

function crossSection(THREE, points, depth, bevel) {
  const section = new THREE.Shape();
  for (const [i, p] of points.entries()) {
    if (i === 0) section.moveTo(...p);
    else section.lineTo(...p);
  }
  section.closePath();
  return new THREE.ExtrudeGeometry(section, {
    depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel,
    bevelSegments: 2, curveSegments: 4,
  });
}

export async function createInteriorReview(fixture) {
  const { THREE, renderer, scene, cabinet, tracked } = fixture;
  const originalMeshes = cabinet.children.filter(o => o.isMesh);
  const [back, ceiling] = originalMeshes;
  const backArt = back.material.map.image;
  if (!backArt) throw Error('The original royal background texture has not loaded');
  const environment = warmMetalMap(THREE, renderer);
  const stone = floorMap(THREE);
  const floorReflection = createFloorReflection(THREE, renderer);
  const backTexture = backMap(THREE, backArt);
  const group = new THREE.Group();
  group.name = 'Royal interior review';
  const material = {
    gold: new THREE.MeshStandardMaterial({ color: 0xf5b74b, metalness: .9, roughness: .235,
      envMap: environment.texture, envMapIntensity: 1.48, emissive: 0x7d380a, emissiveIntensity: .22 }),
    dark: new THREE.MeshBasicMaterial({ color: 0x3c0913 }),
    enamel: new THREE.MeshStandardMaterial({ color: 0x690b1d, metalness: .21, roughness: .29,
      envMap: environment.texture, envMapIntensity: .7, emissive: 0x5e081a, emissiveIntensity: .38 }),
    hot: new THREE.MeshBasicMaterial({ color: 0xffecb9, toneMapped: false }),
    amber: new THREE.MeshBasicMaterial({ color: 0xf0a548, toneMapped: false }),
    lacquer: new THREE.MeshBasicMaterial({ color: 0x780f24, toneMapped: false }),
  };
  function put(geometry, surface, x, y, z) {
    const mesh = new THREE.Mesh(geometry, surface);
    mesh.position.set(x, y, z);
    group.add(mesh);
    return mesh;
  }
  const box = (x,y,z,w,h,d, surface) => put(new THREE.BoxGeometry(w,h,d), surface, x,y,z);
  const profile = [[-.46,-.32],[.35,-.32],[.40,-.17],[.38,.27],[.23,.37],[-.37,.37],[-.48,.22]];
  function rail(side, y, upper) {
    const other = upper ? -1 : 1;
    const railShape = crossSection(THREE, profile, 26.3, .065);
    const metal = put(railShape, material.gold, side*SIDE,y,-13.25);
    metal.rotation.z = side * other * .47;
    const amber = box(side*(LENS_X+.065),y+other*(LENS_RISE-.033),RAIL_CENTER_Z,.84,.231,26.16,material.amber);
    const lamp = box(side*LENS_X,y+other*LENS_RISE,RAIL_CENTER_Z,.60,.174,26.05,material.hot);
    amber.rotation.z = lamp.rotation.z = side * other * .64;
    // Side strip and a thinner return make the lit rail readable in depth.
    for (const end of [-13.25,13.05]) {
      box(side*SIDE,y,end,.84,.65,.20,material.gold);
      if (upper) box(side*19.53, y+3.36,end,.39,6.31,.32,material.gold);
    }
  }

  const linerMap = canvasMap(THREE, 640, 448, (ctx,w,h) => {
    const lacquer = ctx.createLinearGradient(0,0,w,h);
    lacquer.addColorStop(0,'#3c0711');
    lacquer.addColorStop(.42,'#6f1422');
    lacquer.addColorStop(.66,'#430912');
    lacquer.addColorStop(1,'#65101c');
    ctx.fillStyle=lacquer; ctx.fillRect(0,0,w,h);
    for (const x of [0,w]) {
      const bounce = ctx.createRadialGradient(x,h*.53,0,x,h*.53,w*.29);
      bounce.addColorStop(0,'rgba(255,118,45,.43)');
      bounce.addColorStop(1,'rgba(255,118,45,0)');
      ctx.fillStyle=bounce;ctx.fillRect(0,0,w,h);
    }
  });
  const ceilingPlane = put(new THREE.PlaneGeometry(39.2,28.0),
    new THREE.MeshBasicMaterial({map:linerMap,toneMapped:false}),0,47.95,-.28);
  ceilingPlane.rotation.x = Math.PI / 2;
  // Facing the floor (Three's plane normal starts at +Z).
  for (const x of [-19.27,-6.35,6.35,19.27]) {
    box(x,47.7,-.35,.30,.33,27.62,material.gold);
  }
  for (const z of [-13.71,13.21]) box(0,47.7,z,38.7,.34,.48,material.gold);
  for (const x of [-11.6,0,11.6]) {
    box(x,47.73,-1,5.9,.22,18.4,material.gold);
    box(x,47.57,-1,5.43,.16,17.88,material.dark);
    box(x,47.45,-1,4.84,.14,16.68,material.gold);
    for (const z of [-6.32,-1,4.32]) {
      box(x,47.36,z,4.52,.10,5.07,material.amber);
      box(x,47.298,z,4.15,.047,4.74,material.hot);
    }
  }
  const coveMap = canvasMap(THREE, 256, 72, (ctx,w,h) => {
    const shading=ctx.createLinearGradient(w,0,0,0);
    shading.addColorStop(0,'#261018');
    shading.addColorStop(.44,'#57131d');
    shading.addColorStop(.8,'#821e22');
    shading.addColorStop(1,'#af4526');
    ctx.fillStyle=shading;ctx.fillRect(0,0,w,h);
  });
  const cove = new THREE.MeshBasicMaterial({map:coveMap,side:THREE.DoubleSide,toneMapped:false});
  const coveGold = new THREE.MeshStandardMaterial({
    color:0xe1a845,metalness:.79,roughness:.26,envMap:environment.texture,envMapIntensity:1.49,
    emissive:0xa85d1e,emissiveIntensity:.36,
  });
  for (const side of [-1,1]) {
    const slope = new THREE.BufferGeometry();
    slope.setAttribute('position', new THREE.Float32BufferAttribute([
      side*19.59,UPPER+.10,-13.24, side*19.59,UPPER+.10,13.08,
      side*17.58,47.890,-13.24, side*17.58,47.890,13.08,
    ],3));
    slope.setAttribute('uv', new THREE.Float32BufferAttribute([0,0,0,1,1,0,1,1],2));
    slope.setIndex([0,1,2,1,3,2]);
    slope.computeVertexNormals();
    put(slope,cove,0,0,0);
    box(side*19.48,UPPER+.73,RAIL_CENTER_Z,.57,.24,26.40,coveGold);
    box(side*17.58,47.7,RAIL_CENTER_Z,.34,.34,26.40,coveGold);
    rail(side,UPPER,true);
    rail(side,LOWER,false);
    const sidePane = put(new THREE.PlaneGeometry(28.36,47.73),makeGlass(THREE,side),side*19.965,24.9,-.26);
    sidePane.rotation.y = -side * Math.PI / 2;
    sidePane.renderOrder = 1;
    for (const z of [-13.7,13.42]) {
      box(side*19.72,24.82,z,.32,48.5,.30,material.gold);
    }
    for (const z of [-8.3,7.2]) {
      put(new THREE.CylinderGeometry(.54,.62,.14,24),material.gold,side*16.52,47.79,z);
      put(new THREE.CylinderGeometry(.39,.47,.08,24),material.hot,side*16.52,47.68,z);
    }
  }
  // A lower lacquered return and the continuous brass sill are visible in
  // the planar floor image. Keep them behind the existing prize panel.
  box(0,.48,-14.28,38.90,.86,.44,material.enamel);
  box(0,.15,-14.00,38.70,.16,.36,coveGold);
  box(0,.84,-14.10,38.85,.13,.37,coveGold);
  for (const side of [-1,1]) {
    box(side*19.57,21.40,-13.87,.36,42.28,.39,coveGold);
    box(side*19.62,21.40,-13.62,.17,42.23,.12,material.gold);
  }
  box(0,UPPER+.19,-14.27,38.85,.72,.45,material.enamel);
  box(0,UPPER+.52,-14.08,38.85,.19,.48,coveGold);
  box(0,47.420,-14.22,38.9,.88,.5,material.enamel);
  for (const y of [47.06,47.76]) box(0,y,-14.02,38.9,.20,.42,material.gold);

  const backOriginal = back.material;
  const backMaterial = new THREE.MeshBasicMaterial({ map: backTexture, toneMapped: false });
  const hidden = new Map([[ceiling,ceiling.visible]]);
  const orders = new Map();
  for (const o of originalMeshes) {
    const sideWall = Math.abs(o.position.x) >=19.9 && o.material.transparent;
    if (sideWall && !o.material.map) hidden.set(o,o.visible);
    if (sideWall && o.material.map) orders.set(o,o.renderOrder);
    if (!o.userData.framePart && !o.material.map && o.position.y >= 55) hidden.set(o,o.visible);
  }
  const floors = [];
  const floorMaterials = new Map();
  for (const entry of tracked) entry.group.traverse(o => {
    if (!o.userData.floor) return;
    const original = o.material;
    if (!floorMaterials.has(original)) floorMaterials.set(original,makeFloor(THREE,original,stone,floorReflection));
    floors.push({mesh:o,original,interior:floorMaterials.get(original)});
  });

  const reflectedBack = back.clone();
  reflectedBack.material = backMaterial;
  floorReflection.stage.add(reflectedBack);
  for (const part of group.children) {
    if (part.isMesh && !part.material.transparent) floorReflection.stage.add(part.clone());
  }
  for (const item of scene.children) {
    if (!item.isLight || item.isSpotLight) continue;
    const light = item.clone();
    light.castShadow = false;
    floorReflection.stage.add(light);
  }
  let mounted = false;
  return {
    addReflectiveCabinet(root) {
      // Claude 変更：外装（前帯の王冠・電球など）は外向きの飾りなので、筐体の中の床には映さない
      return;
      floorReflection.stage.add(root.clone(true));
      floorReflection.ready.value = 0;
    },
    prepareReflections(camera) { floorReflection.render(camera); },
    enable() {
      if (mounted) return;
      mounted = true;
      back.material = backMaterial;
      for (const o of hidden.keys()) o.visible = false;
      for (const o of orders.keys()) o.renderOrder = 2;
      for (const f of floors) f.mesh.material = f.interior;
      scene.add(group);
    },
    disable() {
      if (!mounted) return;
      mounted = false;
      scene.remove(group);
      back.material = backOriginal;
      for (const [o,visible] of hidden) o.visible = visible;
      for (const [o,order] of orders) o.renderOrder = order;
      for (const f of floors) f.mesh.material = f.original;
    },
    dispose() {
      this.disable();
      const surfaces = new Set(Object.values(material));
      group.traverse(o => {
        if (!o.isMesh) return;
        o.geometry.dispose();
        surfaces.add(o.material);
      });
      surfaces.add(backMaterial);
      for (const m of floorMaterials.values()) surfaces.add(m);
      for (const m of surfaces) m.dispose();
      for (const map of [stone, backTexture, linerMap, coveMap]) map.dispose();
      environment.dispose();
      floorReflection.target.dispose();
    },
  };
}
