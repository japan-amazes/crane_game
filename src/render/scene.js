// =============================================================
// 3D描画（Three.js）
// 物理側が返す visual（body ＋ 部品リスト）から形を作り、毎フレーム位置を写す
// カメラ：正面（front）/ フック付近の斜めからの拡大（zoom）/ 正面の向きのままフック付近を拡大（zoomFront）
// =============================================================

import { createRoyalGoldFinish } from './royalGold.js';
import * as cabinetMod from './cabinet.js';
// 試験：Codex の royal 仕上げ版（上部外装・内装・下部外装）。ファイルは Codex のものをそのまま使う
import { mountRoyalStudy } from './royalStudy/mountRoyalStudy.js';
const USE_ROYAL_FINISH = true;   // false にすると、前の Codex 製の上部 GLB と下部外装に戻る

export function createScene(THREE, canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  // デフォルト（royal）の筐体の鏡面ゴールド（Codex 製）。反射マップはここで一度だけ作り、テーマを切り替えても使い回す
  const royalGold = createRoyalGoldFinish(THREE, renderer);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.localClippingEnabled = true;   // 試験：床を筐体の内側だけ描くため
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;   // 影のふちを柔らかく

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x12151c);

  const camera = new THREE.PerspectiveCamera(35, 1, 0.5, 500);

  // 照明
  // 全体の明るさは少し控えめにして、影がはっきり出るようにする（色はテーマで変える）
  const hemi = new THREE.HemisphereLight(0xffffff, 0x334455, 0.7);
  scene.add(hemi);
  // 筐体の照明の色：左右の壁のネオンから部品に色が回り込む（テーマで色を変える）
  const sideLights = [-1, 1].map(sx => {
    const l = new THREE.PointLight(0xff6fb0, 60, 60, 1.6);
    l.position.set(sx * 17, 14, 2);
    scene.add(l);
    return l;
  });
  // 手前上からの柔らかい光：部品の正面を明るくして、つやを見せる
  const fill = new THREE.DirectionalLight(0xffffff, 0.5);
  fill.position.set(0, 20, 40);
  scene.add(fill);
  const THEME_LIGHT = {
    cute: { sky: 0xfff0f8, ground: 0x6a3a5a, side: 0xff6fb0 },
    cool: { sky: 0xe6f2ff, ground: 0x1a2a44, side: 0x3aa8ff },
    royal: { sky: 0xfff3dc, ground: 0x5a1a10, side: 0xffc46a }
  };
  function applyThemeLight(th) {
    const c = THEME_LIGHT[th];
    hemi.color.set(c.sky); hemi.groundColor.set(c.ground);
    for (const l of sideLights) l.color.set(c.side);
  }
  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  sun.position.set(6, 40, 12);   // ほぼ真上から：部品のすぐ下に影が落ちる
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -24; sun.shadow.camera.right = 24;
  sun.shadow.camera.top = 24; sun.shadow.camera.bottom = -24;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  sun.shadow.radius = 3;
  scene.add(sun);

  // 真下ガイド：アームの真下に、周りをぼかした丸（影のような目印）を表示
  // テーマで変える（キュート：黒いぼかしの丸／クール：床が黒っぽいので、レーザーポインターのような赤い十字）
  const GUIDE_SIZE = 3.5;    // 直径（cm）
  const guide = new THREE.Mesh(
    new THREE.PlaneGeometry(GUIDE_SIZE, GUIDE_SIZE),
    new THREE.MeshBasicMaterial({
      map: softDotTexture(),
      color: 0x000000,
      toneMapped: false,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2
    })
  );
  guide.rotation.x = -Math.PI / 2;
  guide.visible = false;
  scene.add(guide);
  // 板の上に映す分の目印。床の目印（guide）は板の外だけ、こちら（guideOnBoard）は板の上だけを描く
  //   板のふちをまたぐときは、本物の影のように床と板に分かれて映る
  const guideOnBoard = new THREE.Mesh(guide.geometry, guide.material.clone());
  guideOnBoard.visible = false;
  scene.add(guideOnBoard);
  const guideClip = { boardInv: { value: new THREE.Matrix4() }, half: { value: new THREE.Vector2(0, 0) } };
  // 目印の材質に「板の範囲の中だけ／外だけ描く」を足す（mode：1＝中だけ、−1＝外だけ）
  function clipGuideMaterial(mat, mode) {
    mat.onBeforeCompile = sh => {
      sh.uniforms.uBoardInv = guideClip.boardInv;
      sh.uniforms.uHalf = guideClip.half;
      sh.vertexShader = 'varying vec3 vGW;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n  vGW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = 'varying vec3 vGW;\nuniform mat4 uBoardInv;\nuniform vec2 uHalf;\n' + sh.fragmentShader.replace('void main() {',
        `void main() {
  vec4 gl = uBoardInv * vec4(vGW, 1.0);
  bool onBoard = abs(gl.x) <= uHalf.x && abs(gl.z) <= uHalf.y;
  if (onBoard != ${mode > 0 ? 'true' : 'false'}) discard;`);
    };
    mat.customProgramCacheKey = () => 'guideClip' + mode;
    mat.needsUpdate = true;
  }
  clipGuideMaterial(guide.material, -1);
  clipGuideMaterial(guideOnBoard.material, 1);

  // 中心が濃く、外側に向かって透明になる丸い画像（白で作り、色は材質の color で付ける）
  function softDotTexture() {
    const size = 128;
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.35, 'rgba(255,255,255,0.85)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }
  // 赤い十字＋真ん中の点。周りを少しぼかして光っているように見せる（クール用）
  function laserCrossTexture() {
    const size = 128, m = size / 2;
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    g.strokeStyle = g.fillStyle = 'rgb(255,30,30)';
    g.shadowColor = 'rgba(255,0,0,0.9)';
    g.lineCap = 'round';
    for (const [blur, w] of [[14, 6], [4, 3]]) {   // 外側のぼかし → 内側の芯
      g.shadowBlur = blur; g.lineWidth = w;
      g.beginPath();
      // 横の棒（リングの面の向き）は長く、縦の棒（穴の向き）は短く（向きが分かるように）
      g.moveTo(m, 40); g.lineTo(m, m - 12); g.moveTo(m, m + 12); g.lineTo(m, size - 40);
      g.moveTo(14, m); g.lineTo(m - 12, m); g.moveTo(m + 12, m); g.lineTo(size - 14, m);
      g.stroke();
      g.beginPath(); g.arc(m, m, w * 0.9, 0, Math.PI * 2); g.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }
  const guideTex = { cute: guide.material.map, royal: guide.material.map, cool: laserCrossTexture() };

  // メッキの写り込み用の周囲（画面には出さない）：暗い筐体の中に、照明の光る帯が並んでいるイメージ
  let chromeEnvTex = null;
  function chromeEnv() {
    if (chromeEnvTex) return chromeEnvTex;
    const env = new THREE.Scene();
    env.background = new THREE.Color(0x1a1d24);
    const lit = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
    const warm = new THREE.MeshBasicMaterial({ color: 0xfff1dc, side: THREE.DoubleSide });
    const dim = new THREE.MeshBasicMaterial({ color: 0x5a6070, side: THREE.DoubleSide });
    const add = (mat, w, h, x, y, z, rx = 0, ry = 0) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
      m.position.set(x, y, z); m.rotation.set(rx, ry, 0); env.add(m);
    };
    add(lit, 30, 3, 0, 9, -6, Math.PI / 2);        // 天井の蛍光灯（2本）
    add(lit, 30, 3, 0, 9, 6, Math.PI / 2);
    add(warm, 2, 14, -10, 2, 0, 0, Math.PI / 2);   // 左右の縦の照明
    add(warm, 2, 14, 10, 2, 0, 0, Math.PI / 2);
    add(lit, 16, 1.2, 0, 4, 10);                   // 手前上の帯
    add(dim, 40, 40, 0, -8, 0, Math.PI / 2);       // 下（板・台のぼんやりした反射）
    const pm = new THREE.PMREMGenerator(renderer);
    chromeEnvTex = pm.fromScene(env, 0.02).texture;
    pm.dispose();
    return chromeEnvTex;
  }

  // 景品の箱の絵（呼び出し側が setPrizeBoxArt で渡す）と、網の格子の絵
  let prizeBoxArt = null;
  function canvasTex(canvas) {
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }
  let netTex = null;
  function netTexture() {
    if (netTex) return netTex;
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    g.strokeStyle = '#c9d1db'; g.lineWidth = 6;
    g.strokeRect(0, 0, 64, 64);
    netTex = new THREE.CanvasTexture(c);
    netTex.wrapS = netTex.wrapT = THREE.RepeatWrapping;
    netTex.repeat.set(6, 8);
    return netTex;
  }

  let tracked = [];   // { body, group }
  let round = null;
  let viewName = 'front';
  let guideMode = 'off';   // 影（真下の目印）：arm＝アームの真下／ring＝リングの真下（揺れと一緒に動く）／off＝出さない

  // 試験：筐体の外にはみ出した部分を描かない（見た目だけ。当たり判定はそのまま）
  const CABINET_CLIP = [
    new THREE.Plane(new THREE.Vector3(1, 0, 0), 20), new THREE.Plane(new THREE.Vector3(-1, 0, 0), 20),
    new THREE.Plane(new THREE.Vector3(0, 0, 1), 14.6), new THREE.Plane(new THREE.Vector3(0, 0, -1), 15.5)
  ];
  function clipGroup(group) {
    group.traverse(o => { if (o.isMesh) for (const m of [].concat(o.material)) { m.clippingPlanes = CABINET_CLIP; } });
  }
  function buildPart(p) {
    let geo;
    if (p.type === 'box') geo = p.round ? roundedBox(p.size[0], p.size[1], p.size[2], p.round)
      : new THREE.BoxGeometry(p.size[0], p.size[1], p.size[2]);
    else if (p.type === 'capsule') geo = new THREE.CapsuleGeometry(p.radius, p.halfHeight * 2, 8, 16);
    else if (p.type === 'cylinder') geo = new THREE.CylinderGeometry(p.radius, p.radius, p.height, p.sides || 24);
    else if (p.type === 'rod') geo = new THREE.CylinderGeometry(p.radius, p.radius, 1, 12);
    else if (p.type === 'ball') geo = new THREE.SphereGeometry(p.radius, 16, 12);
    else if (p.type === 'torus') geo = new THREE.TorusGeometry(p.radius, p.tube, 12, 40);
    else if (p.type === 'chainlink') geo = chainLinkGeometry(p.length, p.width, p.wire, 0);
    else if (p.type === 'curblink') geo = chainLinkGeometry(p.length, p.width, p.wire, p.twist);
    else if (p.type === 'splitring') geo = splitRingGeometry(p.radius, p.wire, p.gap);
    let mat;
    if (p.floor) {
      // 台の上面（床）：テーマ別の材質
      mat = cabinetMod.floorMaterial(THREE, theme, chromeEnv());
    } else if (p.finish === 'brass') {
      // 真ちゅう（フック）：金色の金属のつや＋筐体照明の写り込み
      mat = new THREE.MeshStandardMaterial({ color: 0xe0b24a, metalness: 1, roughness: 0.22, envMap: chromeEnv(), envMapIntensity: 1.4 });
    } else if (p.finish === 'gloss' && theme === 'royal' && USE_PLATED_BOARD) {
      mat = platedBoardMaterials();
    } else if (p.finish === 'gloss') {
      // つやのあるプラスチック（板）：表面に薄いコーティングの光沢（royal は白い板）
      mat = new THREE.MeshPhysicalMaterial({ color: boardColor(p.color), roughness: 0.4, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.12,
        envMap: chromeEnv(), envMapIntensity: 0.5 });
    } else if (p.finish === 'chrome') {
      // メッキ調（リング・チェーン・つなぎのリング）：強い光沢＋筐体照明の写り込み
      mat = new THREE.MeshStandardMaterial({ color: p.color, metalness: 1, roughness: 0.14, envMap: chromeEnv(), envMapIntensity: 1.2 });
    } else if (p.plastic) {
      // プラスチック（景品の網を引くチェーン）
      mat = new THREE.MeshStandardMaterial({ color: p.color, metalness: 0, roughness: 0.35 });
    } else if (p.net) {
      // 網：格子の絵を貼った半透明の板
      mat = new THREE.MeshStandardMaterial({ map: netTexture(), transparent: true, alphaTest: 0.3, metalness: 0.5, roughness: 0.5, side: THREE.DoubleSide });
    } else if (p.prizeBox && prizeBoxArt) {
      // 景品の箱：正面・背面に景品の絵、側面はカテゴリーの色
      // 紙の箱：少しつやのある印刷面（角は丸めた形）
      const face = new THREE.MeshStandardMaterial({ map: canvasTex(prizeBoxArt.front), roughness: 0.55, envMap: chromeEnv(), envMapIntensity: 0.25 });
      const side = new THREE.MeshStandardMaterial({ color: prizeBoxArt.side, roughness: 0.55, envMap: chromeEnv(), envMapIntensity: 0.25 });
      const top = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, envMap: chromeEnv(), envMapIntensity: 0.25 });
      mat = [side, side, top, side, face, face];   // +x, −x, +y, −y, +z（正面）, −z
    } else {
      mat = new THREE.MeshStandardMaterial({
        color: p.color,
        metalness: p.type === 'box' ? 0.1 : 0.6,
        roughness: 0.45
      });
    }
    const mesh = new THREE.Mesh(geo, mat);
    if (p.floor) mesh.userData.floor = true;
    if (p.finish === 'gloss') mesh.userData.boardColor = p.color;   // テーマを切り替えたときに色を変える
    if (p.hideInView) mesh.userData.armPole = true;   // アームの上に突き出た棒：デフォルトのときだけ隠す（updateGantry）
    if (p.type === 'rod') {
      // 2点を結ぶ棒（from → to）
      const a = new THREE.Vector3(...p.from), b = new THREE.Vector3(...p.to);
      mesh.scale.y = a.distanceTo(b);
      mesh.position.copy(a).add(b).multiplyScalar(0.5);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
      mesh.castShadow = p.castShadow !== false;
      mesh.receiveShadow = true;
      return mesh;
    }
    mesh.position.set(p.pos[0], p.pos[1], p.pos[2]);
    if (p.quat) mesh.quaternion.set(p.quat.x, p.quat.y, p.quat.z, p.quat.w);
    if (p.rotY) mesh.rotation.y = p.rotY;
    mesh.castShadow = p.castShadow !== false; // リング・チェーン・アームは影を落とさない（真下の目印を影として使う）
    mesh.receiveShadow = true;
    return mesh;
  }

  // 角を丸めた箱（見た目だけ。当たり判定はふつうの箱のまま）
  //   細かく分けた箱の頂点を、角から r の帯に寄せてから丸める。面ごとの材質（景品の箱の絵）はそのまま使える
  // ---- 試験：royal の天井の下のレールとアームの台車（見た目だけ。物理・当たり判定には関係しない）----
  //   奥行き方向のレール2本（左右の壁ぎわに固定）、左右方向の梁1本（アームと一緒に前後に動く）、
  //   梁に吊るされた台車（アームと一緒に左右・前後に動く）、台車から下りる軸（アームが下がった分だけ伸びる）、
  //   鎖を吊る金具（今の灰色の箱の代わり）。材質はアルミの削り出し風の銀
  const USE_GANTRY = true;
  const GANTRY = {
    railX: 17.6, railZ: [-13, 13], railY: [47.2, 47.8], railW: 0.9,   // 奥行き方向のレール（天井 y 47.95 の下）
    beamY: [46.95, 47.55], beamD: 1.0,                                  // 左右方向の梁
    carY: [46.75, 46.95], carW: 2.4,                                    // 台車（梁の下に付いた薄い板。ここからワイヤーが下りる）
    body: { w: 4.6, d: 3.4, above: 0.45, below: 2.6, neck: 0.3 },      // 本体（アームを外した UFO の頭）。チェーンの付け根からの上下の大きさ
    rodR: 0.09                                                          // 吊り棒の太さ
  };
  // 実機の作り：天井のレールと台車から、吊り棒で本体を吊って上げ下げする。本来は本体から左右にアームが出ているが、
  //   アームを外して、本体の下にチェーンとリングを付けている（見た目だけ。物理・当たり判定には関係しない）
  let gantry = null;
  function buildGantry() {
    const g = GANTRY, grp = new THREE.Group();
    const alu = new THREE.MeshStandardMaterial({ color: 0xc8ccd2, metalness: 0.85, roughness: 0.38, envMap: chromeEnv(), envMapIntensity: 0.9 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x6d7178, metalness: 0.8, roughness: 0.45, envMap: chromeEnv(), envMapIntensity: 0.6 });
    const box = (w, h, d, m) => new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    const rh = g.railY[1] - g.railY[0], rz = g.railZ[1] - g.railZ[0];
    for (const sx of [-1, 1]) {
      const r = box(g.railW, rh, rz, alu); r.position.set(sx * g.railX, (g.railY[0] + g.railY[1]) / 2, (g.railZ[0] + g.railZ[1]) / 2); grp.add(r);
      const slot = box(0.25, 0.08, rz, dark); slot.position.set(sx * (g.railX - g.railW / 2 + 0.05), g.railY[0] + 0.04, r.position.z); grp.add(slot);   // レールの溝
    }
    const beam = new THREE.Group();
    const bh = g.beamY[1] - g.beamY[0];
    const bm = box(g.railX * 2, bh, g.beamD, alu); bm.position.y = (g.beamY[0] + g.beamY[1]) / 2; beam.add(bm);
    for (const sx of [-1, 1]) { const e = box(1.4, bh + 0.25, g.beamD + 0.3, dark); e.position.set(sx * g.railX, bm.position.y + 0.1, 0); beam.add(e); }   // レールに乗る端の金具
    grp.add(beam);
    const car = box(g.carW, g.carY[1] - g.carY[0], g.carW, alu); car.position.y = (g.carY[0] + g.carY[1]) / 2; grp.add(car);
    // 本体：角の丸い白い箱（アームを外した UFO の頭）。前に暗い窓、左右に光る線、上に首と吊り棒。下の真ん中にチェーンが付く
    //   チェーンの付け根（アームの位置）は本体の中。本体は付け根より B.below 下から B.above 上まで
    const body = new THREE.Group();
    const B = g.body;
    const white = new THREE.MeshPhysicalMaterial({ color: 0xf2f3f5, roughness: 0.32, metalness: 0, clearcoat: 0.6, clearcoatRoughness: 0.2, envMap: chromeEnv(), envMapIntensity: 0.5 });
    const glass = new THREE.MeshPhysicalMaterial({ color: 0x2a2d33, roughness: 0.15, metalness: 0.2, clearcoat: 1, envMap: chromeEnv(), envMapIntensity: 0.8 });
    const accent = new THREE.MeshBasicMaterial({ color: 0x7fd8ff, toneMapped: false });
    const H = B.above + B.below;
    const shell = new THREE.Mesh(roundedBox(B.w, H, B.d, 0.9), white); shell.position.y = (B.above - B.below) / 2; body.add(shell);
    const band = new THREE.Mesh(roundedBox(B.w + 0.08, H * 0.42, B.d + 0.08, 0.5), white); band.position.y = shell.position.y; body.add(band);   // 胴の帯（少し太い）
    const win = new THREE.Mesh(roundedBox(B.w * 0.68, H * 0.5, 0.12, 0.25), glass); win.position.set(0, shell.position.y + H * 0.04, B.d / 2 + 0.02); body.add(win);   // 前の窓
    for (const sx of [-1, 1]) for (let k = -1; k <= 1; k++) {   // 窓の左右の光る線
      const ln = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.06, 0.05), accent);
      ln.position.set(sx * B.w * 0.42, shell.position.y + k * 0.17, B.d / 2 + 0.05); body.add(ln);
    }
    const led = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.05, 20), accent);
    led.rotation.x = Math.PI / 2; led.scale.x = 1.8; led.position.set(0, shell.position.y - H * 0.3, B.d / 2 + 0.03); body.add(led);   // 窓の下のランプ
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.62, B.neck, 24), white); neck.position.y = B.above + B.neck / 2; body.add(neck);
    grp.add(body);
    body.userData.accent = accent;
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(g.rodR, g.rodR, 1, 10), dark); grp.add(rod);   // 吊り棒（台車から本体の首まで）
    const wires = [rod];
    grp.userData = { beam, car, body, wires };
    return grp;
  }
  function updateGantry(armGroup) {
    const on = USE_GANTRY && round && armGroup;
    // 今までの吊り元（灰色の箱）と上に伸びる棒は、レール・台車・本体に置き換えるので隠す
    if (armGroup) for (const c of armGroup.children) c.visible = !on;
    if (on && !gantry) { gantry = buildGantry(); scene.add(gantry); }
    if (!gantry) return;
    gantry.visible = !!on;
    if (!on) return;
    const a = armGroup.position, g = GANTRY, u = gantry.userData;
    u.beam.position.z = a.z;
    u.car.position.x = a.x; u.car.position.z = a.z;
    u.body.position.set(a.x, a.y, a.z);   // 本体の下の面＝チェーンの付け根（アームの位置）
    const top = a.y + g.body.above + g.body.neck, len = g.carY[0] - top;
    const rod = u.wires[0];
    rod.visible = len > 0.02;
    if (len > 0.02) { rod.scale.y = len; rod.position.set(a.x, top + len / 2, a.z); }
    u.body.userData.accent.color.set(theme === 'royal' ? 0xf3c64a : theme === 'cute' ? 0xff8fc8 : 0x7fd8ff);   // 光る線の色はテーマに合わせる
  }
  // ---- 試験：royal のフックの板をメッキ調に（見た目だけ）----
  //   完成予想図の板の上面と手前の縁から作った絵を貼る（光の帯は絵に描いてあるので、明るさは画像のまま出す）
  const USE_PLATED_BOARD = false;   // やめた（メッキにするとリングの映り込みが必要になるため）。royal は白い板にする
  const plated = {};
  function platedBoardMaterials() {
    if (!plated.top) {
      const load = f => { const t = new THREE.TextureLoader().load(`./assets/board/${f}`); t.userData.keep = true; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = renderer.capabilities.getMaxAnisotropy(); return t; };
      plated.top = new THREE.MeshBasicMaterial({ map: load('board_top.png'), toneMapped: false });
      plated.edge = new THREE.MeshBasicMaterial({ map: load('board_front.png'), toneMapped: false });
      plated.bottom = new THREE.MeshBasicMaterial({ color: 0x3a2a28, toneMapped: false });
      for (const m of Object.values(plated)) m.userData.keep = true;
    }
    return [plated.edge, plated.edge, plated.top, plated.bottom, plated.edge, plated.edge];   // +x, −x, +y, −y, +z（正面）, −z
  }
  // 板の色：royal は白い板、それ以外は板の材質の色
  // 板の色：ロイヤル＝白、キュート＝薄紫、クール＝元の色（青）
  function boardColor(c) { return theme === 'royal' ? 0xf4f1ec : theme === 'cute' ? 0xd9c6f2 : c; }
  function roundedBox(w, h, d, r) {
    const m = 3, n = 2 + 2 * m;   // 丸める帯に3分割ずつ
    const geo = new THREE.BoxGeometry(w, h, d, n, n, n);
    const pos = geo.attributes.position, nor = geo.attributes.normal, uv = geo.attributes.uv;
    // 各頂点がどの面か（+x, −x, +y, −y, +z, −z の順に作られている）
    const face = new Array(pos.count);
    for (const [gi, gr] of geo.groups.entries()) for (let i = gr.start; i < gr.start + gr.count; i++) face[geo.index.getX(i)] = gr.materialIndex;
    const half = [w / 2, h / 2, d / 2];
    const band = 2 * m / n;
    const v = [0, 0, 0];
    for (let i = 0; i < pos.count; i++) {
      v[0] = pos.getX(i); v[1] = pos.getY(i); v[2] = pos.getZ(i);
      const inner = [0, 0, 0], off = [0, 0, 0];
      for (let k = 0; k < 3; k++) {
        const H = half[k], rr = Math.min(r, H * 0.9), g = v[k] / H;
        let c;
        if (g < -1 + band) c = -H + rr * (g + 1) / band;
        else if (g > 1 - band) c = H - rr * (1 - g) / band;
        else c = g / (1 - band) * (H - rr);
        inner[k] = Math.max(-(H - rr), Math.min(H - rr, c));
        off[k] = c - inner[k];
        v[k] = c;
      }
      const len = Math.hypot(off[0], off[1], off[2]);
      if (len > 1e-6) {
        const rr = Math.min(r, Math.min(...half) * 0.9);
        for (let k = 0; k < 3; k++) v[k] = inner[k] + off[k] / len * rr;
        nor.setXYZ(i, off[0] / len, off[1] / len, off[2] / len);
      }
      pos.setXYZ(i, v[0], v[1], v[2]);
      // 貼る絵の位置（UV）を、丸めたあとの位置から決め直す（絵が真ん中に寄って引き伸ばされないように）
      const f = face[i], U = (k, sign) => (sign > 0 ? v[k] + half[k] : half[k] - v[k]) / (2 * half[k]);
      if (f === 0) uv.setXY(i, U(2, -1), U(1, 1));        // +x
      else if (f === 1) uv.setXY(i, U(2, 1), U(1, 1));    // −x
      else if (f === 2) uv.setXY(i, U(0, 1), U(2, -1));   // +y
      else if (f === 3) uv.setXY(i, U(0, 1), U(2, 1));    // −y
      else if (f === 4) uv.setXY(i, U(0, 1), U(1, 1));    // +z（正面）
      else uv.setXY(i, U(0, -1), U(1, 1));                // −z
    }
    return geo;
  }

  // チェーンの輪：縦長の楕円（直線＋半円2つ）に沿った管。同じ寸法は1回だけ作って使い回す
  const linkGeoCache = new Map();
  // twist：コマ自体のねじれ（上端と下端で何ラジアン回っているか。0ならふつうの楕円の輪）
  function chainLinkGeometry(length, width, wire, twist) {
    const key = `${length}|${width}|${wire}|${twist}`;
    if (linkGeoCache.has(key)) return linkGeoCache.get(key);
    const rr = width / 2;
    const straight = Math.max(length - width, 0);
    const pts = [];
    const N = 10;
    for (let i = 0; i <= N; i++) {           // 上の半円
      const t = Math.PI * i / N;
      pts.push(new THREE.Vector3(rr * Math.cos(t), straight / 2 + rr * Math.sin(t), 0));
    }
    for (let i = 0; i <= N; i++) {           // 下の半円
      const t = Math.PI + Math.PI * i / N;
      pts.push(new THREE.Vector3(rr * Math.cos(t), -straight / 2 + rr * Math.sin(t), 0));
    }
    // ねじれ：高さに応じて縦軸まわりに回す（キヘイのような平たくねじれたコマ）
    if (twist) {
      for (const p of pts) {
        const a = twist * (p.y / length);
        const x = p.x * Math.cos(a), z = p.x * Math.sin(a);
        p.x = x; p.z = z;
      }
    }
    const curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal');
    const geo = new THREE.TubeGeometry(curve, 48, wire, 6, true);
    geo.userData.shared = true;
    linkGeoCache.set(key, geo);
    return geo;
  }

  // 二重リング（キーリング型）：線をらせん状に2周巻いた形。gap＝2周の間隔
  function splitRingGeometry(radius, wire, gap) {
    const key = `split|${radius}|${wire}|${gap}`;
    if (linkGeoCache.has(key)) return linkGeoCache.get(key);
    const pts = [];
    const N = 64;
    for (let i = 0; i <= N; i++) {
      const t = (i / N) * Math.PI * 4;              // 2周
      pts.push(new THREE.Vector3(radius * Math.cos(t), radius * Math.sin(t), (i / N - 0.5) * gap));
    }
    const curve = new THREE.CatmullRomCurve3(pts, false);
    const geo = new THREE.TubeGeometry(curve, 96, wire, 6, false);
    geo.userData.shared = true;
    linkGeoCache.set(key, geo);
    return geo;
  }

  function clear() {
    unmountStudy();   // 床を作り直すので、仕上げ版（床の反射を含む）も外してから
    for (const t of tracked) {
      scene.remove(t.group);
      t.group.traverse(o => {
        if (o.geometry && !o.geometry.userData.shared) o.geometry.dispose();
        if (o.material) for (const m of [].concat(o.material)) { if (m.map && m.map !== netTex && !m.map.userData.keep) m.map.dispose(); m.dispose(); }
      });
    }
    tracked = [];
  }

  function setRound(r) {
    clear();
    round = r;
    aimBaseY = r.machine.board ? r.machine.board.translation().y : 0;
    setCabinet(r.preset.field);
    for (const v of r.visuals) {
      const group = new THREE.Group();
      for (const p of v.parts) group.add(buildPart(p));
      // 試験：床のかたまり（取り出し口の穴の壁も含む）は、筐体の内側（x −20〜20、z −14.6〜15.5）だけ描く
      if (v.parts.some(p => p.floor)) { group.userData.clipToCabinet = true; clipGroup(group); }
      scene.add(group);
      const t = v.body.translation(), q = v.body.rotation();
      tracked.push({
        body: v.body, group,
        prevP: new THREE.Vector3(t.x, t.y, t.z),
        prevQ: new THREE.Quaternion(q.x, q.y, q.z, q.w)
      });
    }
    fitFrame();   // 手前の枠も置き直す
    setView(viewName);
    remountStudy();
  }

  const FRONT_ARM_HEIGHT = 45;
  let camDistance = 0;   // ノーマルの距離：0＝全体、1＝中、2＝近い
  // 試験：「全体」の構図（完成予想図から逆算した値が出発点）
  const FULL_VIEW = { z: 59, y: 24, widthRatio: 0.95, topAt: 0.091 };
  const NEAR_VIEW = { width: 30, centerY: 22 };   // 近い：z = 0 で横30cmが画面幅。中：全体と近いの真ん中の距離
  function setDistance(level, duration = 0) {
    camDistance = level;
    if (viewName === 'front') setView('front', duration);
  }
  // 各カメラの位置・注視点・画角を計算する
  function viewPose(name) {
    const h = round.machine.hookWorldBase();
    // 縦長の画面でも台全体（横幅約26cm）が入るよう、縦横比に合わせて距離を決める
    const aspect = camera.aspect || 0.5;
    const fit = (width, fovDeg) => {
      const hfov = 2 * Math.atan(Math.tan(fovDeg * Math.PI / 360) * aspect);
      return (width / 2) / Math.tan(hfov / 2);
    };
    // 正面：板からアームまでの高さ全体が入るように引く
    //   距離は通常のアームの高さ（45cm）で決めて固定する（特訓でアームの高さを変えても、筐体の見え方は変わらない）
    const top = FRONT_ARM_HEIGHT + 2;
    const fitH = (height, fovDeg) => (height / 2) / Math.tan(fovDeg * Math.PI / 360);
    // 景品パネルのズーム：パネルを正面から見る。パネル本体（横30cm）が画面幅いっぱい（「未獲得!!」のシールは左上が少し切れる）
    if (name === 'panel' && prizePanel) {
      const look = prizePanel.position.clone();   // パネルの真ん中
      const d = Math.max(fit(30, 40), fitH(28, 40));
      return { fov: 40, pos: look.clone().add(new THREE.Vector3(0, 0, d)), look, offY: 0.5 - playCenter() };
    }
    if (name === 'zoom') {
      const d = Math.max(16, fit(11, 40));
      return {
        fov: 40,
        pos: new THREE.Vector3(h.x + d * 0.45, h.y + 5, h.z + d * 0.9),
        look: new THREE.Vector3(h.x, h.y + 1.5, h.z + 0.8),
        offY: 0.5 - playCenter()   // 試験：見ている点を上のプレイ領域の中央へ
      };
    }
    // 手前の枠（キュート・クール）を置くときに使う、今までの「近い」
    const d = Math.max(40, fit(30, 50), fitH(top * 1.35, 50));
    const oldNear = { fov: 50, pos: new THREE.Vector3(0, top * 0.6, d), look: new THREE.Vector3(0, top * 0.5, 0) };
    if (name === 'frontNear') return oldNear;
    // 試験：新しい画面構成
    //   全体：完成予想図に合わせた構図（layoutFull で決める）
    //   中・近い：全体と同じ横の画角・高さ・水平な視線のまま前へ寄る。上のプレイ領域の中央に、板からアームまで（y ≒ 22）が来るようにずらす
    const OPEN = { halfW: 17.4, bottom: 0, top: 48, z: 15.5 };   // 手前のガラス面（柱の内側の開口部）
    const midY = (OPEN.top + OPEN.bottom) / 2;
    const hookPt = new THREE.Vector3(h.x, h.y, h.z);
    const toward = (base, k) => {   // base から、フックに向かって k 倍に寄る（フックは画面の同じ位置のまま）
      const pos = hookPt.clone().add(base.pos.clone().sub(hookPt).multiplyScalar(1 / k));
      return { fov: base.fov, pos, look: pos.clone().add(new THREE.Vector3(0, 0, -100)), offY: base.offY };
    };
    let full, mid, near;
    if (!FULL_SCREEN()) {
      // main と同じ形：全体＝手前のガラス面がちょうど丸ごと入る距離。中＝フックに向かって 1.2 倍。近い＝1.44 倍
      const HFOV = 51.7;   // 横の画角（前の全体画面と同じ）
      const tH = Math.tan(HFOV * Math.PI / 360), tV = tH / aspect;
      const fov = 2 * Math.atan(tV) * 180 / Math.PI;
      const dz = Math.max(OPEN.halfW / (tH * 0.98), (OPEN.top - OPEN.bottom) / 2 / (tV * 0.96));
      full = { fov, pos: new THREE.Vector3(0, midY, OPEN.z + dz), look: new THREE.Vector3(0, midY, -100), offY: 0 };
      mid = toward(full, 1.2); near = toward(full, 1.44);
    } else {
    const L = layoutFull();
    full = L.pose;
    const tH = Math.tan(L.hHalf), tV = Math.tan(full.fov * Math.PI / 360);
    // 中：手前のガラス面（柱の内側の開口部 x ±17.4、y 0〜48、z = 15.5）が、上のプレイ領域にちょうど丸ごと入る距離
    //   視線は水平、高さは開口部の真ん中（y 24）。開口部の真ん中が、プレイ領域の真ん中に来るようにずらす
    const dzMid = Math.max(OPEN.halfW / (tH * 0.98), (OPEN.top - OPEN.bottom) / 2 / (tV * L.consoleTop * 0.96));
    mid = { fov: full.fov, pos: new THREE.Vector3(0, midY, OPEN.z + dzMid), look: new THREE.Vector3(0, midY, -100), offY: 0.5 - L.playCenter };
    // 近い：中から、フックに向かって 1.2 倍に寄る（フックは画面の同じ位置のまま、まわりが大きくなる）
    near = toward(mid, 1.2);
    }
    const front = camDistance === 2 ? near : camDistance === 1 ? mid : full;
    if (name === 'zoomFront') {
      // 正面ズーム：正面と同じ向き・角度のまま、フック付近へ寄る（見える幅は斜めズームと同じ）
      const dir = front.look.clone().sub(front.pos).normalize();
      const look = new THREE.Vector3(h.x, h.y + 1.5, h.z);
      const dz = Math.max(16, fit(11, 40));
      return { fov: 40, pos: look.clone().addScaledVector(dir, -dz), look, offY: 0.5 - playCenter() };
    }
    return front;
  }

  // 今のカメラの状態（切り替えの途中もここを基準にする）
  const cur = { fov: 50, pos: new THREE.Vector3(), look: new THREE.Vector3() };
  let tween = null;   // { from, to, start, dur }

  function applyPose(p) {
    camera.fov = p.fov;
    camera.position.copy(p.pos);
    camera.lookAt(p.look);
    // 試験：絵を上下にずらす（カメラの向きは変えないので、遠近感はそのまま）
    const off = p.offY || 0;
    const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1;
    if (off) camera.setViewOffset(w, h, 0, off * h, w, h); else camera.clearViewOffset();
    camera.updateProjectionMatrix();
    cur.fov = p.fov; cur.pos.copy(p.pos); cur.look.copy(p.look); cur.offY = off;
  }

  // duration（秒）を付けると、今の位置からなめらかに移る
  function setView(name, duration = 0) {
    viewName = name;
    if (!round) return;
    const to = viewPose(name);
    if (duration > 0) {
      tween = {
        from: { fov: cur.fov, pos: cur.pos.clone(), look: cur.look.clone(), offY: cur.offY || 0 },
        to, start: performance.now(), dur: duration * 1000
      };
    } else {
      tween = null;
      applyPose(to);
    }
  }

  function updateTween() {
    if (!tween) return;
    let t = (performance.now() - tween.start) / tween.dur;
    if (t >= 1) { applyPose(tween.to); tween = null; return; }
    t = t * t * (3 - 2 * t);   // 動き出しと止まり際をゆっくり
    applyPose({
      fov: tween.from.fov + (tween.to.fov - tween.from.fov) * t,
      pos: tween.from.pos.clone().lerp(tween.to.pos, t),
      look: tween.from.look.clone().lerp(tween.to.look, t),
      offY: (tween.from.offY || 0) + ((tween.to.offY || 0) - (tween.from.offY || 0)) * t
    });
  }

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== Math.floor(w * renderer.getPixelRatio()) ||
        canvas.height !== Math.floor(h * renderer.getPixelRatio())) {
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      fitFrame();
      if (tween) tween.to = viewPose(viewName); else setView(viewName);
    }
  }

  // 真下ガイドの形（デフォルト・キュート）：リングの向きに合わせた細長い楕円
  //   リングを真上から見た形と同じ向き（リングの面の横の向きが長い方）。リングが寝ると丸に近づく
  //   クール：赤い十字。リングの面の向きの棒を長くして、向きだけ合わせる
  const GUIDE_ELLIPSE = { long: 0.94, thin: 0.373 };   // 長い方（今の丸の何倍）／縦に立ったリングのときの細さ（長い方に対する割合）。長さは前の75%、太さは前と同じ
  const ringNormal = new THREE.Vector3();
  function shapeGuide(ringGroup) {
    if (!ringGroup) { guide.rotation.set(-Math.PI / 2, 0, 0); guide.scale.set(1, 1, 1); return; }
    ringNormal.set(0, 0, 1).applyQuaternion(ringGroup.quaternion);   // リングの面の向き（穴の向き）
    const h = Math.hypot(ringNormal.x, ringNormal.z);
    const flat = Math.min(1, Math.abs(ringNormal.y));               // 1＝寝ている、0＝縦に立っている
    const ratio = GUIDE_ELLIPSE.thin + (1 - GUIDE_ELLIPSE.thin) * flat;
    // 長い方の向き＝リングの面の中の、水平な向き（穴の向きに直角）
    const dx = h > 1e-4 ? -ringNormal.z / h : 1, dz = h > 1e-4 ? ringNormal.x / h : 0;
    guide.rotation.set(-Math.PI / 2, 0, Math.atan2(-dz, dx));
    if (theme === 'cool') { guide.scale.set(1.4, 1, 1); return; }   // 長い棒をさらに伸ばす（奥行きの向きのときは画面で縮んで見えるため）   // クール：十字は形を変えずに向きだけ合わせる（長い棒がリングの面の向き）
    guide.scale.set(GUIDE_ELLIPSE.long, GUIDE_ELLIPSE.long * ratio, 1);
  }
  // 目印を置く：床の高さに1枚（板の外だけ描く）、板の上面に1枚（板の上だけ描く）
  //   板の上の1枚は、板の傾きに合わせて板の上面にぴったり置く
  const gBoardM = new THREE.Matrix4(), gBoardQ = new THREE.Quaternion(), gLocal = new THREE.Vector3(), gOne = new THREE.Vector3(1, 1, 1);
  function placeGuide(a) {
    const b = round.preset.board;
    const t = round.machine.board.translation(), q = round.machine.board.rotation();
    gBoardQ.set(q.x, q.y, q.z, q.w);
    gBoardM.compose(gLocal.set(t.x, t.y, t.z), gBoardQ, gOne);
    guideClip.boardInv.value.copy(gBoardM).invert();
    guideClip.half.value.set(b.width / 2, b.depth / 2);
    guide.position.set(a.x, 0.02, a.z);
    // 板の上：真下の点を板の座標に直して、上面の高さに置く
    gLocal.set(a.x, t.y, a.z).applyMatrix4(guideClip.boardInv.value);
    gLocal.y = b.height / 2 + 0.02;
    guideOnBoard.position.copy(gLocal.applyMatrix4(gBoardM));
    guideOnBoard.quaternion.copy(gBoardQ).multiply(guide.quaternion);
    guideOnBoard.scale.copy(guide.scale);
  }

  // 物理を1ステップ進める直前に呼ぶ：今の位置を「1つ前」として覚える
  function savePrev() {
    for (const t of tracked) {
      const p = t.body.translation(), q = t.body.rotation();
      t.prevP.set(p.x, p.y, p.z);
      t.prevQ.set(q.x, q.y, q.z, q.w);
    }
  }

  // alpha：1つ前の物理状態(0)〜最新の物理状態(1)の間のどこを描くか
  // 画面の更新と物理の刻みがずれても、動きがカクつかないように間を補って描く
  const tmpP = new THREE.Vector3(), tmpQ = new THREE.Quaternion();
  // ---- ガイドライン（アイテム）：アーム本体の中心の真下を通る、赤いレーザーの光線 ----
  //   高さは板の上面より少し上（AIM.lift）。筐体の内側（x −20〜20、z −14.6〜15.5）の端から端まで1本で通す
  //   縦（手前〜奥）：①を押している間はアームと一緒に横へ動き、①を離して止まった位置で止まる
  //   横（左〜右）：①を離したあと出る。②でアームが奥へ動く間、一緒に動く
  //   見た目：細い明るい芯＋まわりにぼんやり光る赤いにじみ（加算合成）
  const AIM = { core: 0.1, glow: 0.9, lift: 0.3, x0: -20, x1: 20, z0: -14.6, z1: 15.5 };
  // 色：キュートだけネオングリーン（ピンクの床・青い板でも目立つように）。ロイヤル・クールは赤
  const AIM_COLOR = { cute: { core: 0x39ff14, glow: 0x39ff14 }, other: { core: 0xff2020, glow: 0xff3c3c } };
  const glowTex = (() => {   // 横方向に、真ん中が明るく端へ消えていく帯（白で作って、材質の色で染める）
    const c = document.createElement('canvas'); c.width = 64; c.height = 4;
    const g = c.getContext('2d'), gr = g.createLinearGradient(0, 0, 64, 0);
    gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.35, 'rgba(255,255,255,0.35)');
    gr.addColorStop(0.5, 'rgba(255,255,255,0.9)'); gr.addColorStop(0.65, 'rgba(255,255,255,0.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 4);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  })();
  // 芯は普通の重ね方（白い板の上でも赤く見えるように。加算だと白に消える）
  const coreMat = new THREE.MeshBasicMaterial({ color: 0xff2020, toneMapped: false, depthWrite: false });
  const glowMat = new THREE.MeshBasicMaterial({ map: glowTex, color: 0xff3c3c, toneMapped: false, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  const flat = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);   // 寝かせた 1×1 の板（テクスチャの横＝x）
  function makeBeam(along) {   // along：'z'＝縦（手前〜奥） / 'x'＝横
    const g = new THREE.Group();
    const core = new THREE.Mesh(flat, coreMat), glow = new THREE.Mesh(flat, glowMat);
    const len = along === 'z' ? AIM.z1 - AIM.z0 : AIM.x1 - AIM.x0;
    if (along === 'z') { core.scale.set(AIM.core, 1, len); glow.scale.set(AIM.glow, 1, len); }
    else { core.scale.set(len, 1, AIM.core); glow.scale.set(AIM.glow, 1, len); glow.rotation.y = Math.PI / 2; }
    core.renderOrder = 3; glow.renderOrder = 3;
    g.add(glow, core); g.visible = false; scene.add(g);
    return g;
  }
  const beamV = makeBeam('z'), beamH = makeBeam('x');
  beamV.position.z = (AIM.z0 + AIM.z1) / 2; beamH.position.x = (AIM.x0 + AIM.x1) / 2;
  let aimOnV = false, aimOnH = false, aimX = 0, aimBaseY = 0;   // aimBaseY：最初に置かれた板の中心の高さ（setRound で覚える）
  function setAimLines(v, h) { aimOnV = !!v; aimOnH = !!h; }   // 必ず true / false（Three.js は visible が false のときだけ隠すので、undefined だと出てしまう）
  function setAimColor(th) {
    const c = AIM_COLOR[th === 'cute' ? 'cute' : 'other'];
    coreMat.color.setHex(c.core); glowMat.color.setHex(c.glow);
  }
  function updateAim(armGroup) {
    const a = armGroup ? armGroup.position : round.arm.pos;
    const ph = round.arm.phase;
    if (ph === 'ready' || ph === 'moveX' || ph === 'stopX' || !aimOnV) aimX = a.x;   // ①を離して止まった位置で、縦のラインを止める
    const y = aimBaseY + round.preset.board.height / 2 + AIM.lift;   // 最初に置かれた板の上面より少し上（板が持ち上がっても動かない）
    beamV.visible = aimOnV; beamH.visible = aimOnH;
    beamV.position.set(aimX, y, beamV.position.z);
    beamH.position.set(beamH.position.x, y, a.z);
  }

  function render(alpha = 1) {
    resize();
    updateTween();
    let armGroup = null, ringGroup = null;
    for (const t of tracked) {
      const p = t.body.translation(), q = t.body.rotation();
      tmpP.set(p.x, p.y, p.z);
      tmpQ.set(q.x, q.y, q.z, q.w);
      t.group.position.lerpVectors(t.prevP, tmpP, alpha);
      t.group.quaternion.slerpQuaternions(t.prevQ, tmpQ, alpha);
      if (round && t.body === round.arm.body) armGroup = t.group;
      if (round && t.body === round.ring.body) ringGroup = t.group;
    }
    updateGantry(armGroup);
    if (round) updateAim(armGroup);
    if (round) {
      guide.visible = guideOnBoard.visible = guideMode !== 'off';
      // 影の場所：ring のときはリングの真下（リングが揺れると影も一緒に動く）、arm のときはアームの真下
      const a = guideMode === 'ring' && ringGroup ? ringGroup.position : armGroup ? armGroup.position : round.arm.pos;
      shapeGuide(ringGroup);
      placeGuide(a);
    }
    // 試験：上のプレイ領域は今のカメラで、下部外装（操作パネル）は「全体」のカメラで描く
    //   全体の構図で止まっているときは、同じ絵なので1回で描く
    const same = !FULL_SCREEN() || (viewName === 'front' && camDistance === 0 && !tween);
    if (study) study.update(camera);   // 仕上げ版の床の反射（カメラが変わったときだけ描き直される）
    apply2D(same);
    fitGptBackground();
    if (same) { renderer.render(scene, camera); return; }
    const L = updateFixedCam();
    const w = canvas.clientWidth, h = canvas.clientHeight;
    const split = Math.round(L.consoleTop * h);   // 上から split px までがプレイ領域
    renderer.setScissorTest(true);
    renderer.setScissor(0, h - split, w, split);
    renderer.render(scene, camera);
    renderer.setScissor(0, 0, w, h - split);
    renderer.render(scene, fixedCam);
    renderer.setScissorTest(false);
  }

  // 筐体の飾り（テーマ別。cabinet.js）。フィールドの奥行きかテーマが変わったときだけ作り直す
  let theme = 'cute';
  applyThemeLight(theme);
  let cabinet = null, cabinetKey = '';
  // ---- 試験：新しい画面構成 ----
  // 全体の構図：カメラ z = FULL_VIEW.z、高さ y、水平な視線。前面（z = 15.5、幅40cm）が画面幅の ratio になる横の画角
  //   絵の上下の位置は setViewOffset で、上の飾りのてっぺん（y = 56）が画面の上から topAt の位置に来るようにする
  //   決め方：ratio をなるべく大きく（最大 0.95）、topAt はなるべく 0.091（完成予想図）に近く。ただし
  //     ・下部外装の底が画面の下から CONSOLE_FIT.margin px 以内に収まる
  //     ・下部外装の高さ（画面上）が、操作ボタンに必要な高さ（controlsReserve）以上
  let controlsReserve = 0;   // 操作ボタン（流れる文字の帯を含む）に必要な高さ（px）。main.js から
  let layoutCache = null, layoutKey = '';
  function poseFor(ratio, topAt, aspect) {
    const FV = FULL_VIEW;
    const hHalf = Math.atan((40 / ratio / 2) / (FV.z - 15.5));
    const vfov = 2 * Math.atan(Math.tan(hHalf) / aspect) * 180 / Math.PI;
    const t = Math.tan(vfov * Math.PI / 360);
    const frac = (y, z) => 0.5 - ((y - FV.y) / (FV.z - z)) / t / 2;   // ずらす前の、画面の上からの位置（0〜1）
    const offY = frac(56, 15) - topAt;
    return {
      pose: { fov: vfov, pos: new THREE.Vector3(0, FV.y, FV.z), look: new THREE.Vector3(0, FV.y, -100), offY },
      hHalf, ratio, topAt,
      consoleTop: frac(TEMP_CONSOLE.top, TEMP_CONSOLE.front) - offY,
      consoleBottom: frac(TEMP_CONSOLE.bottom, TEMP_CONSOLE.front) - offY,
      planeTop: frac(CONTROL_PLANE.top, TEMP_CONSOLE.front) - offY,
      planeBottom: frac(CONTROL_PLANE.bottom, TEMP_CONSOLE.front) - offY
    };
  }
  // 試験：画面全体に筐体を描く構成（下部外装の中にボタン）を使うか。false なら main と同じ形（上がゲーム画面、下がボタンのパネル）
  const FULL_SCREEN = () => document.body.classList.contains('full-layout');
  function playCenter() { return FULL_SCREEN() ? layoutFull().playCenter : 0.5; }
  function layoutFull() {
    const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1;
    const key = `${w}x${h}:${controlsReserve}`;
    if (layoutCache && key === layoutKey) return layoutCache;
    const aspect = w / h;
    let best = null;
    for (let ratio = FULL_VIEW.widthRatio; ratio >= 0.6 && !best; ratio -= 0.005) {
      // 筐体を CONSOLE_FIT.minRatio まで縮めても下部外装が画面に入らないときは、上の飾りを画面の上の外へ逃がしてよい（HUD の後ろなので）
      const lowest = ratio <= CONSOLE_FIT.minRatio + 1e-9 ? CONSOLE_FIT.minTopAtLast : CONSOLE_FIT.minTopAt;
      for (let topAt = FULL_VIEW.topAt; topAt >= lowest - 1e-9; topAt -= 0.005) {
        const L = poseFor(ratio, topAt, aspect);
        const okBottom = L.consoleBottom * h <= h - (h < 700 ? CONSOLE_FIT.marginShort : CONSOLE_FIT.margin);
        const okHeight = (L.planeBottom - L.planeTop) * h >= controlsReserve;   // ボタンは装飾の内側の平面に収める
        // 筐体は画面幅の CONSOLE_FIT.minRatio より小さくしない（ボタンが入りきらないときは、main.js がボタンを縮小して収める）
        if (okBottom && (okHeight || ratio <= CONSOLE_FIT.minRatio + 1e-9)) { best = L; break; }
      }
    }
    best = best || poseFor(0.6, CONSOLE_FIT.minTopAt, aspect);
    best.playCenter = best.consoleTop / 2;   // 上のプレイ領域（画面の上〜下部外装の上の端）の中央
    layoutCache = best; layoutKey = key;
    return best;
  }
  function setControlsReserve(px) {
    if (Math.abs(px - controlsReserve) < 1) return;
    controlsReserve = px;
    if (round) setView(viewName);
  }
  // 下部外装（操作パネル）は、いつも「全体」のカメラで描く（ズームや距離を変えても動かない）
  const fixedCam = new THREE.PerspectiveCamera(50, 1, 0.1, 500);
  function updateFixedCam() {
    const L = layoutFull(), p = L.pose;
    const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1;
    fixedCam.aspect = w / h; fixedCam.fov = p.fov; fixedCam.near = camera.near; fixedCam.far = camera.far;
    fixedCam.position.copy(p.pos); fixedCam.lookAt(p.look);
    fixedCam.setViewOffset(w, h, 0, p.offY * h, w, h);
    fixedCam.updateProjectionMatrix(); fixedCam.updateMatrixWorld();
    return L;
  }
  // 試験：仮の下部外装。筐体の台（y = −2）の下から、前面 z = TEMP_CONSOLE.front に立つ箱
  const TEMP_CONSOLE = { halfW: 20, top: -2, bottom: -25, front: 16, depth: 2 };
  // 下部外装（Codex 製）の装飾の内側にある平らな面。案内帯とボタンはここに収める（左右の柱 2.2、上の金縁 0.6、下の王冠・月桂樹 2.4 cm の内側）
  const CONTROL_PLANE = { halfW: 17.8, top: -2.6, bottom: -22.6 };
  const CONSOLE_FIT = { margin: 14, marginShort: 10, minTopAt: 0.03, minRatio: 0.85, minTopAtLast: -0.03 };   // 外装の底と画面の下の余白（px）、上の飾りを上げてよい限度
  function tempConsole() {
    const c = TEMP_CONSOLE;
    const color = theme === 'cool' ? 0x26324a : theme === 'cute' ? 0x7a3f9a : 0x8a1424;   // 背景と見分けがつく色
    const m = new THREE.Mesh(new THREE.BoxGeometry(c.halfW * 2, c.top - c.bottom, c.depth),
      new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.1 }));
    m.position.set(0, (c.top + c.bottom) / 2, c.front - c.depth / 2);
    m.userData.tempConsole = true;
    return m;
  }
  // 試験：操作ボタンを置く場所。「全体」の構図で仮外装の前面の四すみを画面に写した位置（ピクセル）
  function consoleRect() {
    const c = TEMP_CONSOLE, q = CONTROL_PLANE;
    const L = updateFixedCam();
    const w = canvas.clientWidth, h = canvas.clientHeight;
    const toPx = (x, y) => { const v = new THREE.Vector3(x, y, c.front).project(fixedCam); return { x: (v.x + 1) / 2 * w, y: (1 - v.y) / 2 * h }; };
    // ボタンを置く平面（装飾の内側）
    const tl = toPx(-q.halfW, q.top), tr = toPx(q.halfW, q.top), bl = toPx(-q.halfW, q.bottom);
    // 外装の前面全体（確認用）
    const otl = toPx(-c.halfW, c.top), otr = toPx(c.halfW, c.top), obl = toPx(-c.halfW, c.bottom);
    return { left: tl.x, right: tr.x, top: tl.y, bottom: bl.y, width: tr.x - tl.x, screenH: h, widthRatio: L.ratio, topAt: L.topAt,
      outer: { left: otl.x, right: otr.x, top: otl.y, bottom: obl.y } };
  }
  function setCabinet(field) {
    const key = theme;   // 筐体はテーマが変わったときだけ作り直す
    if (cabinet && key === cabinetKey) return;
    if (cabinet) {
      unmountStudy();
      scene.remove(cabinet);
      cabinet.traverse(o => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) for (const m of [].concat(o.material)) m.dispose();   // テクスチャは使い回すので残す
      });
    }
    cabinetKey = key;
    cabinet = cabinetMod.buildCabinet(THREE, { field, theme, envMap: chromeEnv(), goldFinish: royalGold, noGlb: USE_ROYAL_FINISH });
    // 試験：仮の下部外装（操作ボタンを囲む部分）。装飾なしの箱
    const temp = tempConsole();
    cabinet.add(temp);
    scene.add(cabinet);
    // 試験：royal のときは Codex の下部外装（GLB）に差し替える。読み込むまでは仮の外装
    //   仕上げ版を使うときは、下部外装も仕上げ版の中で読み込む（remountStudy）
    if (!(USE_ROYAL_FINISH && theme === 'royal')) cabinetMod.attachConsole(THREE, cabinet, theme, chromeEnv(), temp);
    fitFrame();
  }
  // 手前の枠：正面カメラで見たとき、天幕が画面の上端、柱が左右の端、電球の帯が下端に来るように並べる
  function fitFrame() {
    if (!cabinet || !round) return;
    const p = viewPose('frontNear');   // 枠は「近い」で見たときの画面の端に合わせて置く（距離を変えても筐体の同じ場所にある）
    const c = camera.clone();
    c.fov = p.fov; c.position.copy(p.pos); c.lookAt(p.look);
    c.updateProjectionMatrix(); c.updateMatrixWorld();
    const zf = cabinetMod.FRAME.z;
    const at = (nx, ny) => {   // 画面上の点から見た先が、枠を立てる面と交わる位置
      const dir = new THREE.Vector3(nx, ny, 0.5).unproject(c).sub(c.position).normalize();
      return c.position.clone().addScaledVector(dir, (zf - c.position.z) / dir.z);
    };
    cabinetMod.layoutFrame(cabinet, theme, { L: at(-1, 0).x, R: at(1, 0).x, T: at(0, 1).y, B: at(0, -1).y });
  }
  // テーマを切り替える：背景・筐体・床
  function setTheme(t) {
    theme = t === 'cool' || t === 'royal' ? t : 'cute';
    applyThemeLight(theme);
    scene.background = new THREE.Color(cabinetMod.backgroundColor(theme));
    guide.material.map = guideTex[theme];
    setAimColor(theme);
    guide.material.color.set(theme === 'cool' ? 0xffffff : 0x000000);
    guide.material.opacity = theme === 'cool' ? 1 : 0.55;
    guide.material.needsUpdate = true;
    // 板の上の目印も同じ見た目にする
    guideOnBoard.material.map = guide.material.map;
    guideOnBoard.material.color.copy(guide.material.color);
    guideOnBoard.material.opacity = guide.material.opacity;
    guideOnBoard.material.needsUpdate = true;
    applyBadgeTheme();   // 「未獲得」のシールもテーマの絵に
    if (round) {
      setCabinet(round.preset.field);
      for (const tr of tracked) tr.group.traverse(o => {
        if (o.userData.floor) { o.material.dispose(); o.material = cabinetMod.floorMaterial(THREE, theme, chromeEnv()); }
        if (o.userData.floor) o.material.clippingPlanes = CABINET_CLIP;
        if (o.userData.boardColor !== undefined && o.material.color) o.material.color.set(boardColor(o.userData.boardColor));   // 板の色
      });
      remountStudy();
    }
  }
  // ---- 試験：GPT の 2D 外装（画像） ----
  //   画像（上部・左右の柱・前帯）は「全体」で止まっているときだけ出し、そのときは 3D の上部外装を隠す
  //   下部外装は画像をいつも出すので、3D の下部外装（GLB）はいつも隠す
  //   画像の表示・非表示は main.js が onFull2D で受け取って切り替える
  let use2D = false, full2D = null, onFull2D = null;
  function setExterior2D(on, cb) { use2D = !!on; onFull2D = cb || null; full2D = null; }
  function apply2D(same) {
    const on = use2D && theme === 'royal';
    const full = on && same;
    const ext = scene.children.find(o => o.name === 'Royal front cabinet study');
    if (ext) ext.visible = !full;
    if (cabinet) for (const c of cabinet.children) if (c.userData.tempConsole) c.visible = FULL_SCREEN() && !on;   // 下部外装：画面全体の構成のときだけ（2D外装なら画像）
    if (full !== full2D) { full2D = full; if (onFull2D) onFull2D(full, on); }
  }
  // 3D の点（cm）が「全体」の構図で画面のどこに写るか（px）
  function projectFull(x, y, z) {
    updateFixedCam();
    const v = new THREE.Vector3(x, y, z).project(fixedCam);
    return { x: (v.x + 1) / 2 * canvas.clientWidth, y: (1 - v.y) / 2 * canvas.clientHeight };
  }
  // ---- 試験：GPT の内装画像（royal）----
  //   背面・左右の側面・天井：画像の色をそのまま出す（今の面の絵を差し替える）
  //   天井：照明と金の仕切りも画像に描いてあるので、3D の照明の箱と仕切りの箱を隠す（斜めの面・側面のレールは残す）
  //   床：仕上げ版の床の模様（反射の下地）を差し替える。反射はそのまま
  //   背景：画面に固定した背景（中央で切り取る）
  const USE_GPT_INTERIOR = true;
  const gptTex = {};
  if (USE_GPT_INTERIOR) {
    const loader = new THREE.TextureLoader();
    for (const k of ['back', 'left', 'right', 'ceiling', 'floor', 'background']) {
      loader.load(`./assets/interior2d/royal_${k}.png`, t => {
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = renderer.capabilities.getMaxAnisotropy();
        if (k === 'floor') { t.flipY = false; t.needsUpdate = true; }   // 床の模様は「上が奥」（仕上げ版の床の座標に合わせる）
        gptTex[k] = t;
        applyGptInterior();
      });
    }
  }
  function applyGptInterior() {
    if (!USE_GPT_INTERIOR || !study || theme !== 'royal' || !cabinet) return;
    const meshes = cabinet.children.filter(o => o.isMesh);
    // 背面
    const back = meshes[0];
    if (gptTex.back && back.material.map !== gptTex.back) { back.material.map = gptTex.back; back.material.needsUpdate = true; }
    // 左右の側面：ガラスの後ろに置く（ガラスの映り込みが画像の手前に出るように）
    for (const o of meshes) {
      if (Math.abs(Math.abs(o.position.x) - 19.95) > 0.02 || !o.material.map) continue;
      const t = o.position.x < 0 ? gptTex.left : gptTex.right;
      if (!t) continue;
      o.position.x = Math.sign(o.position.x) * 19.99;
      o.material.map = t; o.material.transparent = false;
      o.material.clippingPlanes = [new THREE.Plane(new THREE.Vector3(0, -1, 0), 47.95)];   // 天井より上は描かない（筐体の外に見えてしまうため）
      o.material.needsUpdate = true;
    }
    // 天井
    const inner = scene.children.find(o => o.name === 'Royal interior review');
    if (inner && gptTex.ceiling) for (const o of inner.children) {
      if (!o.isMesh) continue;
      const p = o.position;
      if (o.geometry.type === 'PlaneGeometry' && Math.abs(p.y - 47.95) < 0.01) {
        if (o.material.map !== gptTex.ceiling) { o.material.map = gptTex.ceiling; o.material.needsUpdate = true; }
      } else if (p.y > 47.2 && p.y < 47.95 && Math.abs(p.z) <= 13.75 && Math.abs(Math.abs(p.x) - 17.58) > 0.01) {
        o.visible = false;   // 照明の箱・金の仕切り・小さな照明
      }
    }
    // 床の模様
    if (gptTex.floor) for (const tr of tracked) tr.group.traverse(o => {
      if (!o.userData.floor || o.material.userData.gptFloor) return;
      const m = o.material, orig = m.onBeforeCompile;
      m.onBeforeCompile = (prog, r) => { orig.call(m, prog, r); if (prog.uniforms.royalStone) prog.uniforms.royalStone.value = gptTex.floor; };
      m.userData.gptFloor = true; m.needsUpdate = true;
    });
  }
  // 背景：画面いっぱいに、縦横の比を保って中央で切り取る
  function fitGptBackground() {
    const t = gptTex.background;
    if (!USE_GPT_INTERIOR || !t || theme !== 'royal') return;
    if (scene.background !== t) scene.background = t;
    const ca = canvas.clientWidth / canvas.clientHeight, ia = t.image.width / t.image.height;
    if (ca > ia) { t.repeat.set(1, ia / ca); t.offset.set(0, (1 - ia / ca) / 2); }
    else { t.repeat.set(ca / ia, 1); t.offset.set((1 - ca / ia) / 2, 0); }
  }
  // ---- 試験：Codex の royal 仕上げ版を付ける・外す ----
  //   Codex の mountRoyalStudy をそのまま呼ぶ。床の作り直し・テーマの切り替えのたびに付け直す
  let study = null, studyToken = 0;
  function unmountStudy() {
    studyToken++;
    if (study) { study.dispose(); study = null; }
  }
  async function remountStudy() {
    unmountStudy();
    const token = studyToken;
    if (!USE_ROYAL_FINISH || theme !== 'royal' || !round || !cabinet) return;
    const target = cabinet;
    const back = target.children.find(o => o.isMesh);   // 背面の絵が読み込まれるまで待つ（内装がこの絵を使う）
    while (!(back && back.material.map && back.material.map.image && window.__layout && scene.children.includes(target))) {   // 操作ボタンの配置が済むのも待つ（mountRoyalStudy が確認する）
      await new Promise(r => setTimeout(r, 50));
      if (token !== studyToken || target !== cabinet) return;
    }
    try {
      const s = await mountRoyalStudy({ THREE, renderer, scene, cabinet: target, camera, tracked }, './assets/cabinet3d/royal-console.glb');
      if (token !== studyToken || target !== cabinet) { s.dispose(); return; }
      study = s;
      applyGptInterior();
    } catch (e) { console.warn('royal 仕上げ版の組み込みに失敗', e); }
  }

  // 景品パネル：板の後ろ（移動範囲の奥より後ろ）に立てる。絵は呼び出し側が canvas で渡す
  let prizePanel = null;
  let badgeOn = false;
  // 「未獲得」のシールの絵（テーマごと）。aspect：縦÷横（画像の大きさと同じ）
  const BADGE_W = 10;   // シールの横幅（cm）
  const BADGE = {
    royal: { url: './assets/badge_unowned_royal.webp', aspect: 453 / 512 },
    cute: { url: './assets/badge_unowned_cute.webp', aspect: 467 / 512 },
    cool: { url: './assets/badge_unowned_cool.webp', aspect: 510 / 512 }
  };
  const badgeTex = {};
  function applyBadgeTheme() {
    if (!prizePanel) return;
    const badge = prizePanel.userData.badge, b = BADGE[theme] || BADGE.royal;
    if (!badgeTex[theme]) {
      const t = new THREE.TextureLoader().load(b.url);
      t.colorSpace = THREE.SRGBColorSpace;
      t.userData.keep = true;
      badgeTex[theme] = t;
    }
    badge.material.map = badgeTex[theme];
    badge.material.needsUpdate = true;
    const bh = BADGE_W * b.aspect;
    badge.scale.y = b.aspect;
    badge.position.set(badge.userData.corner.x + BADGE_W / 2, badge.userData.corner.y - bh / 2, 0.3);
  }
  function setPrizePanel(canvas, field) {
    if (!prizePanel) {
      const W = 30, H = 28;   // 台の奥の壁全体を覆う大きさ
      prizePanel = new THREE.Group();
      // 縁取りなし：絵の板だけ（裏は薄い白い板）
      const back = new THREE.Mesh(new THREE.BoxGeometry(W, H, 0.3), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6 }));
      back.position.z = -0.2;
      const face = new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.MeshBasicMaterial({ toneMapped: false }));
      prizePanel.add(back, face);
      prizePanel.userData.face = face;
      // 「未獲得」のシール：左上の角から少しはみ出して、少し斜めに貼る（未獲得の景品のときだけ表示）。テーマごとに絵を変える
      const badge = new THREE.Mesh(new THREE.PlaneGeometry(BADGE_W, BADGE_W),
        new THREE.MeshBasicMaterial({ transparent: true, alphaTest: 0.1, toneMapped: false }));
      badge.userData.corner = { x: -W / 2 - 2.7, y: H / 2 + 3.2 };   // シールの左上を置く場所
      badge.rotation.z = 12 * Math.PI / 180;
      badge.visible = badgeOn;
      prizePanel.add(badge);
      prizePanel.userData.badge = badge;
      applyBadgeTheme();
      prizePanel.position.y = H / 2 + 0.4;
      scene.add(prizePanel);
    }
    const face = prizePanel.userData.face;
    if (face.material.map) face.material.map.dispose();
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    face.material.map = tex;
    face.material.needsUpdate = true;
    prizePanel.position.z = -10 - 3.5;   // 決まった位置（移動範囲を変えても動かない）
  }

  // 画面の点（clientX, clientY）が景品パネル（シールを含む）の上か
  const raycaster = new THREE.Raycaster();
  function hitPrizePanel(cx, cy) {
    if (!prizePanel) return false;
    const r = canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const targets = [prizePanel.userData.face];
    if (prizePanel.userData.badge.visible) targets.push(prizePanel.userData.badge);
    return raycaster.intersectObjects(targets, false).length > 0;
  }

  return {
    setExterior2D, projectFull, hitPrizePanel,
    consoleRect,   // 試験：操作ボタンを置く場所
    setControlsReserve,
    poseInfo: (dist, name = 'front') => { const saved = camDistance; camDistance = dist; const p = viewPose(name); camDistance = saved; const L = layoutFull();
      return { fov: p.fov, hfov: 2 * Math.atan(Math.tan(p.fov * Math.PI / 360) * camera.aspect) * 180 / Math.PI, pos: p.pos.toArray(), look: p.look.toArray(), offY: p.offY, widthRatio: L.ratio, topAt: L.topAt, consoleTop: L.consoleTop, consoleBottom: L.consoleBottom }; },
    setRound,
    setPrizePanel,
    // 景品パネルの「未獲得!!」シールを出す／消す
    setPrizeBadge(on) { badgeOn = on; if (prizePanel) prizePanel.userData.badge.visible = on; },
    setPrizeBoxArt(art) { prizeBoxArt = art; },
    setTheme,
    savePrev,
    setView,
    setDistance,
    render,
    setGuide(mode) { guideMode = mode; }, setAimLines,
  };
}
