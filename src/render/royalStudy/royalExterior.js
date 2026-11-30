import { mergeGeometries } from '/vendor/three/addons/utils/BufferGeometryUtils.js';

function brassEnvironment(THREE, renderer) {
  const room = new THREE.Scene();
  room.background = new THREE.Color(0x352c20);
  const cards = [
    [6.4,18,-4.5,1.3,9.5,0xffead0,.87],
    [1.3,20,-.28,0,9,0xfff4db,1.34],
    [1.8,19,5.9,0,8,0xffebbe,1.02],
    [4.8,17,8.7,1,-3,0xc7b483,.49],
    [14,5,0,8.1,2,0xffe4b6,1.02],
    [12,7,0,-7,4,0x9e7849,.52],
  ];
  for (const [width,height,x,y,z,color,gain] of cards) {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width,height),new THREE.MeshBasicMaterial({
      color:new THREE.Color(color).multiplyScalar(gain),side:THREE.DoubleSide,toneMapped:false,
    }));
    mesh.position.set(x,y,z);mesh.lookAt(0,0,0);room.add(mesh);
  }
  const pmrem = new THREE.PMREMGenerator(renderer);
  try {
    return pmrem.fromScene(room,.058,.1,40,{size:128});
  } finally {
    pmrem.dispose();
    for(const card of room.children){card.geometry.dispose();card.material.dispose();}
  }
}

export function createRoyalExterior({ THREE, renderer, scene, cabinet }) {
  const root = new THREE.Group();
  root.name = 'Royal front cabinet study';
  const environment = brassEnvironment(THREE,renderer);
  const surfaces = {
    brass:new THREE.MeshStandardMaterial({color:0xe5ad49,metalness:.94,roughness:.208,
      envMap:environment.texture,envMapIntensity:1.32,emissive:0x73511b,emissiveIntensity:.085}),
    rim:new THREE.MeshStandardMaterial({color:0xf2c16a,metalness:.92,roughness:.168,
      envMap:environment.texture,envMapIntensity:1.27,emissive:0x815719,emissiveIntensity:.09}),
    red:new THREE.MeshPhysicalMaterial({color:0x820e24,metalness:.17,roughness:.29,clearcoat:.45,
      clearcoatRoughness:.25,envMap:environment.texture,envMapIntensity:.49,
      emissive:0x7a0a20,emissiveIntensity:.43}),
    recess:new THREE.MeshStandardMaterial({color:0x380710,metalness:.1,roughness:.38,
      envMap:environment.texture,envMapIntensity:.27,emissive:0x420713,emissiveIntensity:.23}),
    jewel:new THREE.MeshPhysicalMaterial({color:0xcd072d,metalness:.42,roughness:.22,clearcoat:.71,
      envMap:environment.texture,envMapIntensity:.62,emissive:0x96021d,emissiveIntensity:.32}),
    bulb:new THREE.MeshBasicMaterial({color:0xffedbd,toneMapped:false}),
    amber:new THREE.MeshBasicMaterial({color:0xf4a34a,toneMapped:false}),
  };
  const consoleLacquer = surfaces.red.clone();
  consoleLacquer.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vConsole;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvConsole=(modelMatrix*vec4(position,1.0)).xy;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vConsole;')
      .replace('#include <map_fragment>', `
        #include <map_fragment>
        vec2 glaze=(vConsole-vec2(-6.0,-10.8))/vec2(22.0,12.9);
        float highlight=exp(-dot(glaze,glaze)*1.3);
        float framed=1.0-smoothstep(12.0,18.1,abs(vConsole.x));
        diffuseColor.rgb *= mix(vec3(.33,.20,.32),vec3(1.09,.97,1.03),highlight)*(.71+.29*framed);
      `);
  };
  consoleLacquer.customProgramCacheKey = () => 'royal-console-lacquer-glaze';
  const piles = new Map();
  const matrix = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  let frontLift = 0;
  function add(surface, geo, x=0,y=0,z=0, sx=1,sy=1,sz=1, tilt=0) {
    if(!piles.has(surface))piles.set(surface,[]);
    q.setFromAxisAngle(new THREE.Vector3(0,0,1),tilt);
    matrix.compose(new THREE.Vector3(x,y+frontLift,z),q,new THREE.Vector3(sx,sy,sz));
    geo.applyMatrix4(matrix);
    // All batches use the same attribute layout.
    if(geo.index){const expanded=geo.toNonIndexed();geo.dispose();geo=expanded;}
    if(!geo.attributes.normal)geo.computeVertexNormals();
    piles.get(surface).push(geo);
  }
  function bevelShape(shape,depth,bevel=.08) {
    return new THREE.ExtrudeGeometry(shape,{depth,bevelEnabled:bevel>0,bevelThickness:bevel,
      bevelSize:bevel,bevelSegments:2,curveSegments:7});
  }
  function polygon(vertices) {
    const shape=new THREE.Shape();
    vertices.forEach((p,i)=>i ? shape.lineTo(...p) : shape.moveTo(...p));
    shape.closePath();
    return shape;
  }
  function capsule(w,h) {
    const s=new THREE.Shape(), r=h/2, left=-w/2+r, right=w/2-r;
    s.moveTo(left,-r);s.lineTo(right,-r);s.quadraticCurveTo(w/2,-r,w/2,0);
    s.quadraticCurveTo(w/2,r,right,r);s.lineTo(left,r);s.quadraticCurveTo(-w/2,r,-w/2,0);
    s.quadraticCurveTo(-w/2,-r,left,-r);s.closePath();return s;
  }
  function strip(surface,x,y,z,w,h,d,bevel=.055) {
    add(surface,bevelShape(capsule(w,h),d,bevel),x,y,z);
  }
  function cutStone(surface,x,y,z,r,sy=1,sz=.5) {
    add(surface,new THREE.SphereGeometry(r,18,10),x,y,z,1,sy,sz);
  }
  function loftColumn(surface,x,z,profile,flutes=0) {
    const steps=flutes ? 96 : 40,p=[],i=[];
    for(const [y,r,cut] of profile) for(let j=0;j<steps;j++) {
      const a=j*2*Math.PI/steps;
      const wave=flutes ? (0.5+0.5*Math.cos(a*flutes))**2.5 : 0;
      const radius=r-cut*wave;
      p.push(x+Math.cos(a)*radius,y+Math.max(0,y-24)*4.35/20.19,z+Math.sin(a)*radius);
    }
    for(let k=0;k<profile.length-1;k++)for(let j=0;j<steps;j++) {
      const a=k*steps+j,b=k*steps+(j+1)%steps,c=a+steps,d=b+steps;
      i.push(a,c,b,b,c,d);
    }
    const geo=new THREE.BufferGeometry();
    geo.setIndex(i);geo.setAttribute('position',new THREE.Float32BufferAttribute(p,3));
    const uv=[];for(let k=0;k<profile.length;k++)for(let j=0;j<steps;j++)uv.push(j/steps,k/(profile.length-1));
    geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
    geo.computeVertexNormals();add(surface,geo);
  }
  for(const side of [-1,1]) {
    const x=side*18.46,z=13.29;
    loftColumn('brass',x,z,[[2.35,1.17,0],[2.55,1.12,.12],[3.03,1.10,.20],
      [11,1.08,.20],[27,1.01,.19],[40,1.00,.19],[40.66,1.02,.14],[40.92,1.08,0]],12);
    loftColumn('brass',x,z,[[0,1.48,0],[.18,1.52,0],[.39,1.53,0],[.56,1.45,0],[.70,1.29,0],
      [.84,1.21,0],[1.52,1.22,0],[1.66,1.35,0],[1.89,1.38,0],[2.03,1.29,0],[2.43,1.11,0]]);
    loftColumn('brass',x,z,[[40.76,1.08,0],[40.94,1.15,0],[41.10,1.19,0],[41.27,1.14,0],[41.48,1.10,.075],
      [41.74,1.19,.21],[42.22,1.36,.25],[42.89,1.48,.21],[43.15,1.51,.085],
      [43.33,1.44,0],[43.52,1.51,0],[44.19,1.50,0]],8);
    for(const [y,r] of [[.45,1.54],[1.83,1.39],[2.31,1.20],[41.16,1.20],[43.47,1.53],[43.94,1.54]]) {
      loftColumn('rim',x,z,[[y-.073,r-.03,0],[y,r,0],[y+.059,r-.026,0]]);
    }
  }

  function crestShape() {
    const s=new THREE.Shape();
    s.moveTo(-19.40,44.0);s.lineTo(19.40,44.0);s.lineTo(19.40,46.11);
    s.bezierCurveTo(17.0,47.33,11.7,46.28,8.4,47.15);
    s.bezierCurveTo(5.3,47.94,3.35,50.0,0,50.02);
    s.bezierCurveTo(-3.35,50.0,-5.3,47.94,-8.4,47.15);
    s.bezierCurveTo(-11.7,46.28,-17.0,47.33,-19.40,46.11);
    s.closePath();return s;
  }
  frontLift = 4.35;
  add('brass',bevelShape(crestShape(),.56,.135),0,0,13.42);
  add('red',bevelShape(crestShape(),.34,.07),0,.33,13.95,.982,.99,1);
  strip('recess',0,44.87,14.19,39.06,1.36,.19,.09);
  strip('rim',0,45.54,14.25,39.12,.28,.23);
  strip('brass',0,44.16,14.21,39.39,.44,.32,.10);
  strip('rim',0,44.13,14.53,39.38,.15,.18,.026);
  strip('brass',0,43.78,13.99,39.30,.39,.45,.10);
  for(let i=-7;i<=7;i++){
    const x=i*2.37;
    cutStone('rim',x,44.88,14.44,.40,1,.39);
    cutStone('amber',x,44.88,14.57,.346,1,.55);
    cutStone('bulb',x,44.88,14.72,.273,1,.70);
  }

  function crown(x,y,z,scale) {
    const band=new THREE.Shape();
    band.moveTo(-2.16,-.62);
    band.quadraticCurveTo(0,-1.02,2.16,-.62);
    band.lineTo(2.36,-.06);
    band.quadraticCurveTo(0,-.38,-2.36,-.06);
    band.closePath();
    add('brass',bevelShape(band,.33,.10),x,y,z,scale,scale,scale);
    const moulding = new THREE.CatmullRomCurve3([[-2.20,-.59],[0,-.84],[2.20,-.59]]
      .map(([dx,dy])=>new THREE.Vector3(dx,dy,.34)));
    add('rim',new THREE.TubeGeometry(moulding,24,.086,10,false),x,y,z,scale,scale,scale);
    // Sculpted open arches with an oval section, full 3D depth and gold finials.
    for(const points of [
      [[-1.89,-.13,.28],[-2.30,.42,.27],[-2.16,1.18,.23],[-1.67,1.14,.24],[-1.44,-.09,.29]],
      [[-1.03,-.19,.31],[-1.29,.64,.24],[-1.08,1.62,.19],[-.58,1.64,.23],[-.45,-.13,.28]],
      [[-.30,-.18,.36],[-.39,.62,.23],[-.23,1.76,.20],[0,2.04,.24],[.23,1.76,.20],[.39,.62,.23],[.30,-.18,.36]],
      [[.45,-.13,.28],[.58,1.64,.23],[1.08,1.62,.19],[1.29,.64,.24],[1.03,-.19,.31]],
      [[1.44,-.09,.29],[1.67,1.14,.24],[2.16,1.18,.23],[2.30,.42,.27],[1.89,-.13,.28]],
    ]){
      const path=new THREE.CatmullRomCurve3(points.map(v=>new THREE.Vector3(...v)));
      const g=new THREE.TubeGeometry(path,22,.18,10,false);
      add('brass',g,x,y,z,scale,scale,scale);
    }
    for(const [dx,dy,r] of [[0,2.10,.21],[-.86,1.63,.15],[.86,1.63,.15],[-2.02,1.22,.15],[2.02,1.22,.15]]){
      cutStone('rim',x+dx*scale,y+dy*scale,z+.24*scale,r*scale,1,.88);
    }
    for(const dx of [-1.22,0,1.22]){
      const r=(dx===0?.252:.196)*scale;
      cutStone('rim',x+dx*scale,y-.42*scale,z+.341*scale,r,1,.40);
      cutStone('jewel',x+dx*scale,y-.42*scale,z+.42*scale,r*.71,1,.47);
    }
  }
  function leaf(side,x,y,z,scale,angle) {
    const shape=new THREE.Shape();
    shape.moveTo(0,0);shape.quadraticCurveTo(side*.35,-.38,side*.86,0);
    shape.quadraticCurveTo(side*.33,.45,0,0);
    add('rim',bevelShape(shape,.134,.048),side*x,y,z,scale,scale,scale,side*angle);
  }
  function foliage(y,z,scale) {
    for(const side of [-1,1]){
      const x=side*3.07*scale;
      const path=new THREE.CatmullRomCurve3([[0,0],[.7,.08],[1.35,.44],[1.78,1.03],[1.99,1.46]]
        .map(([dx,dy])=>new THREE.Vector3(x+side*dx*scale,y+dy*scale,z)));
      add('brass',new THREE.TubeGeometry(path,16,.073*scale,6,false));
      for(let i=0;i<5;i++){
        const pos=path.getPointAt(.14+i*.16);
        leaf(side,Math.abs(pos.x),pos.y,pos.z,scale*(1.03-i*.07),.88+i*.10);
        leaf(side,Math.abs(pos.x),pos.y,pos.z,scale*(.82-i*.04),-.29+i*.03);
      }
    }
  }
  crown(0,46.89,14.42,1.21);
  foliage(46.20,14.42,1.40);
  frontLift = 0;

  // The fascia ends at the existing floor/rim. It preserves both possible
  // pickup wells and doesn't extend around the controls.
  strip('red',0,-.99,14.29,39.35,1.52,.42,.12);
  strip('brass',0,-.18,14.36,39.55,.28,.53,.095);
  strip('rim',0,-.21,14.81,39.43,.13,.34,.026);
  strip('brass',0,-1.73,14.35,39.59,.28,.64,.10);
  strip('rim',0,-1.71,14.94,39.52,.13,.36,.034);
  for(const x of [-13.31,13.31]){
    strip('brass',x,-1.04,14.73,7.33,.58,.35,.08);
    strip('amber',x,-1.04,15.06,6.88,.34,.14,.045);
    strip('bulb',x,-1.04,15.18,6.68,.17,.14,.027);
  }
  crown(0,-1.23,14.74,.36);
  foliage(-1.26,14.88,.64);

  // A deep rear header ties the ceiling coffers into the two cove lights.
  strip('recess',0,46.84,-14.04,37.55,1.88,.20,.086);
  for(const [y,h] of [[46.01,.38],[46.55,.13],[47.87,.40]]){
    strip(y===46.55?'rim':'brass',0,y,-13.75,37.95,h,.40,.10);
  }
  for(const x of [-6.35,6.35]){
    const beam=bevelShape(capsule(.51,.38),22.8,.059);
    add('brass',beam,x,47.47,-12.56);
  }

  for(const [name,geometries] of piles){
    const geometry=mergeGeometries(geometries);
    if(!geometry)throw Error('Could not batch exterior material '+name);
    for(const part of geometries)part.dispose();
    const batch=new THREE.Mesh(geometry,surfaces[name]);
    batch.name='Royal exterior '+name;root.add(batch);
  }
  const oldFrame=cabinet.children.filter(o=>o.userData.framePart);
  let mounted=false;
  return {
    root,
    applyMatchingGold(lower){
      lower.traverse(obj=>{
        if(!obj.isMesh)return;
        const name=obj.material.name;
        if(name==='Console satin gold')obj.material=surfaces.brass;
        else if(name==='Console polished gold edge')obj.material=surfaces.rim;
        else if(name==='Console oxblood lacquer')obj.material=consoleLacquer;
        else if(name==='Console dark red recess')obj.material=surfaces.recess;
        else if(name==='Console ruby')obj.material=surfaces.jewel;
      });
    },
    get triangleCount(){return root.children.reduce((total,m)=>total+m.geometry.attributes.position.count/3,0);},
    enable(){if(mounted)return;mounted=true;for(const o of oldFrame)o.visible=false;scene.add(root);},
    disable(){if(!mounted)return;mounted=false;scene.remove(root);for(const o of oldFrame)o.visible=true;},
    dispose(){this.disable();for(const m of root.children){m.geometry.dispose();m.material.dispose();}consoleLacquer.dispose();environment.dispose();},
  };
}
