
/* Игра — обычный (не module) скрипт: так она работает и при открытии файла напрямую с устройства (file://),
   где Chrome запрещает <script type="module">. Запуск самого тела отложен до готовности three.js: загрузчик вызывает window.__xmasStart. */
(function(){
var __xmasStarted=false;
function __xmasMain(){
if(__xmasStarted)return; __xmasStarted=true;

// Показ ошибки на экране загрузки (для ТВ-боксов и старых WebView без консоли)
function showFatal(msg){
  try{
    const ld=document.getElementById('loader');
    if(ld&&ld.classList.contains('hide'))return;
    const lm=document.getElementById('loaderMsg');
    if(lm){lm.textContent='⚠ '+msg;lm.style.whiteSpace='pre-wrap';lm.style.fontSize='13px';lm.style.maxWidth='82vw';lm.style.textAlign='center';}
  }catch(e){}
}
window.showFatal=showFatal;

// ═══════════════════ UTILS ═══════════════════
const TAU = Math.PI*2;
const rand = (a,b) => a + Math.random()*(b-a);
const irand = (a,b) => Math.floor(rand(a,b+1));
const pick = (a,rng=Math.random) => a[Math.floor(rng()*a.length)];
const clamp = (v,a,b) => v<a?a:v>b?b:v;
const lerp = (a,b,t) => a+(b-a)*t;
const nnz=(v,d)=>v===null||v===undefined?d:v;
function hash2i(x,y,s=0){
  let h=(Math.imul(x|0,73856093)^Math.imul(y|0,19349663)^Math.imul(s|0,83492791))>>>0;
  h=Math.imul(h^h>>>16,2246822519); h=Math.imul(h^h>>>13,3266489917);
  return (h^h>>>16)>>>0;
}
function mulberry32(a){return function(){a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}
const rng2 = (x,y,s) => mulberry32(hash2i(x,y,s));

// Безопасное слияние геометрий (работает и без индексов, и без uv)
// v51: слияние на типизированных массивах — раньше миллионы push() в обычный JS-массив
// давали GC-фризы 100-300мс при постройке чанков. Результат идентичен, память — 1 выделение.
function mergeGeos(geos){
  let nv=0,ni=0;
  // v55: неиндексная геометрия (RB/ExtrudeGeometry) тоже занимает ni, иначе хвост объединения (колёса) молча обрезается
  for (const g of geos){const p=g.attributes.position.array;nv+=p.length/3;ni+=g.index?g.index.array.length:p.length/3;}
  const pos=new Float32Array(nv*3),nrm=new Float32Array(nv*3),uvs=new Float32Array(nv*2),col=new Float32Array(nv*3);
  const idx=new Uint32Array(ni);
  let vo=0,io=0;
  for (const g of geos){
    const p=g.attributes.position.array, n=g.attributes.normal.array;
    const u=g.attributes.uv ? g.attributes.uv.array : null;
    const c=g.attributes.color ? g.attributes.color.array : null;
    const vc=p.length/3;
    pos.set(p,vo*3); nrm.set(n,vo*3);
    if(u)uvs.set(u,vo*2);
    if(c)col.set(c,vo*3); else for(let k=0;k<vc;k++){col[(vo+k)*3]=1;col[(vo+k)*3+1]=1;col[(vo+k)*3+2]=1;}
    if (g.index){ const i=g.index.array; for (let k=0;k<i.length;k++) idx[io++]=i[k]+vo; }
    else { for (let k=0;k<vc;k++) idx[io++]=k+vo; }
    vo+=vc;
    g.dispose();
  }
  const m=new THREE.BufferGeometry();
  m.setAttribute('position',new THREE.BufferAttribute(pos,3));
  m.setAttribute('normal',new THREE.BufferAttribute(nrm,3));
  m.setAttribute('uv',new THREE.BufferAttribute(uvs,2));
  m.setAttribute('color',new THREE.BufferAttribute(col,3));
  m.setIndex(new THREE.BufferAttribute(idx,1));
  return m;
}

// ═══════════════════ CONFIG ═══════════════════
const LS_KEY='xmaswalk.v7';
// Актуальная версия игры — единственный источник: заголовок настроек, лоадер и подсказка берутся отсюда
const GAME_VERSION='v114';
const CFG={snow:true,music:true,vol:30,idle:10,fps:true,moveSpeed:7,farGeo:true};
try{Object.assign(CFG,JSON.parse(localStorage.getItem(LS_KEY)||'{}'));}catch(e){}
const WEAK_DEV=(navigator.hardwareConcurrency||8)<=4;
// Направление всех ползунков единое: вправо = больше/лучше (разрешение выше, дальность дальше).
// resIdx: 0=HD(720) 1=2K(1080) 2=4K(2160); distIdx: 0=Близко … 2=Далеко; ИИ пешеходов привязан к ползунку «Пешеходы», авто — всегда на полную
if(CFG.resIdx===undefined){CFG.resIdx=WEAK_DEV?0:1;CFG.distIdx=2;CFG.resVer=5;}
else if(CFG.resVer!==5){ // v56: разовая миграция — старые проценты -> ближайший пресет HD/2K/4K по высоте буфера
  if(CFG.resVer!==4){CFG.resIdx=clamp(4-CFG.resIdx,0,4);if(CFG.distIdx!==undefined)CFG.distIdx=clamp(2-CFG.distIdx,0,2);}
  const oldH=Math.round(innerHeight*([25,33,50,75,100][clamp(nnz(CFG.resIdx,0),0,4)])/100);
  CFG.resIdx=oldH>=1620?2:oldH>=900?1:0;
  CFG.resVer=5;
}
if(CFG.distIdx===undefined)CFG.distIdx=2;
if(CFG.farGeo===undefined)CFG.farGeo=true;
if(CFG.lightN===undefined)CFG.lightN=WEAK_DEV?4:6;
// v108: в сцене больше нет пула из 12 источников — только фонари и редкие
// фонарики в переулках. Старое сохранение (12) подрезаем до нового максимума.
if(CFG.lightN>8)CFG.lightN=8;
if(CFG.pedN===undefined)CFG.pedN=100;
// Плотность авто и ИИ авто управляемых ползунков больше не имеют — всегда максимум (см. CAR_CAP и AI_CAR[2])
// v56: пресеты буфера — фиксированные вертикальные разрешения (вправо = выше). Буфер держит высоту пресета
// (с сохранением аспекта окна), канвас растягивается CSS: 4K на ТВ 1080p = суперсэмплинг x2.
const RES_PRESETS=[{label:'HD',h:720},{label:'2K',h:1080},{label:'4K',h:2160}];
// v42/v43: компенсация размера глоу-точек. gl_PointSize задаётся в ПИКСЕЛЯХ буфера, поэтому на низком
// разрешении та же точка накрывает бОльшую относительную площадь экрана и после растяжения буфера
// выглядит крупным мягким пятном света. Чтобы этот вид был одинаковым на ЛЮБОМ разрешении,
// размер точек умножается на k = разрешение%/12.5 (v43: база ужата в 4 раза — «крупнее раза 4»):
// 100% -> x8, 75% -> x6, 50% -> x4, 33% -> ~x2.6, 25% -> x2. Фаллофф (1-d)^2 не трогаем —
// апскейл его не меняет. Драйвер может дополнительно зажать размер своим ALIASED_POINT_SIZE_RANGE.
// v56: референс размеров гирлянд — 2K (1080 строк буфера), там k=8 — вид ровно тот же, что прежде на «100%» ТВ 1080p.
// Раньше k считался от процента и НЕ знал фактическую высоту буфера — на другой высоте окна размер гирлянд уплывал.
// Теперь k пропорционален фактической высоте буфера: HD(720)->5.3, 2K(1080)->8, 4K(2160)->16 — в буферных пикселях
// точки растут пропорционально, и после растяжения канваса визуальный размер гирлянд одинаков на любом разрешении.
function glowKVal(){return Math.max(0.5,BH*(8/1080));}
var GLOW_K_MATS=[]; // глоу-материалы регистрируются здесь при создании; обновляются из applyRes
// v44: энергокомпенсация. Свет точки аддитивен: суммарный свет пропорционален площади (k^2).
// В v43 размер вырос x4, а яркость осталась — каждый bulb стал излучать в 16 раз больше света
// и заливал дворы/скверы (снеговики и постаменты «растворялись», оставались тёмные силуэты).
// Теперь alpha *= min(1, 8/k^2): при k=8 суммарный свет лишь x2 от одобренной v42,
// пятно при этом остаётся крупным и мягким.
// v47: гирлянды на полную яркость по просьбе пользователя — компенсация uGlowFade убрана (alpha всегда 1.0).
// Внимание: при высокой энергии (k^2) возможен засвет плотных кластеров (дворы, скверы) — как в v43.
function updateGlowK(){if(!GLOW_K_MATS)return;const k=glowKVal();for(const m of GLOW_K_MATS){m.uniforms.uGlowK.value=k;m.uniforms.uGlowFade.value=1.0;}}
// Огни светят до линии видимости (граница тумана uOuter=far−24), за ней отсекаются вместе с контурами — экономия буфера
// ВАЖНО: индекс = позиция ползунка, 0=Близко … 2=Далеко (легенда ['Близко','Средне','Далеко'])
const DIST_PRESETS=[{far:140,fog:0.030,R:1,farR:3},{far:190,fog:0.024,R:2,farR:4},{far:260,fog:0.020,R:3,farR:5}];
// Снегопад всегда на максимум (настройки снега убраны)
const SNOW_MAX=1200;
const saveCFG=()=>{try{localStorage.setItem(LS_KEY,JSON.stringify(CFG));}catch(e){}};

// ═══════════════════ RENDERER / SCENE ═══════════════════
const host=document.getElementById('game');
let renderer;
try{
  renderer=new THREE.WebGLRenderer({antialias:false,powerPreference:'high-performance'});
  // v40: сортировка объектов отключена — все прозрачные материалы аддитивные (порядок не важен,
  // сложение коммутативно), непрозрачные корректно отсекаются depth-тестом; экономия CPU на сортировке
  renderer.sortObjects=false;
}catch(e){
  // Если библиотека не загрузилась (нет сети и рядом нет файла three.min.js) — пишем об этом,
  // а не про WebGL: иначе причина ошибки вводит в заблуждение.
  showFatal(typeof THREE==='undefined'
    ? (window.__threeFailMsg||'Не удалось загрузить three.js из интернета')
    : 'WebGL недоступен на этом устройстве: '+e.message);
  throw e;
}
// ВАЖНО: setPixelRatio сам по себе буфер не меняет — обязателен setSize следом,
// иначе ползунок разрешения не действует до случайного resize окна
// v51: буфер задаётся вручную (pixelRatio=1 + setSize(...,false)), канвас растягивается CSS.
// Раньше буфер умножался на devicePixelRatio — на WebView с DPR>1 «50%» на деле давало ×1.5-3 пикселей.
let BW=1920,BH=1080;
const applyRes=()=>{const pr=RES_PRESETS[clamp(nnz(CFG.resIdx,0),0,2)];const p=Math.min(pr.h/Math.max(1,innerHeight),3840/Math.max(1,innerWidth));BW=Math.max(320,Math.round(innerWidth*p));BH=Math.max(180,Math.round(innerHeight*p));renderer.setPixelRatio(1);renderer.setSize(BW,BH,false);updateGlowK();};
applyRes();
renderer.setSize(innerWidth,innerHeight);
renderer.outputColorSpace=THREE.SRGBColorSpace;
renderer.toneMapping=THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure=1.5;
host.appendChild(renderer.domElement);

const FOG_COLOR=0x39456e, FOG_DENSITY=0.020;
const scene=new THREE.Scene();
scene.background=new THREE.Color(0x2a3560);
scene.fog=new THREE.FogExp2(FOG_COLOR,FOG_DENSITY);

const camera=new THREE.PerspectiveCamera(62,innerWidth/innerHeight,0.25,260);
camera.rotation.order='YXZ';
addEventListener('resize',()=>{renderer.setSize(innerWidth,innerHeight);camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();});

scene.add(new THREE.HemisphereLight(0xa8bce8,0x3a2a54,1.55));
const moonLight=new THREE.DirectionalLight(0xb8c6f4,0.8);
moonLight.position.set(-60,90,40);
scene.add(moonLight);
scene.add(new THREE.AmbientLight(0x5e4c78,1.2));

// ═══════════════════ GLOW SHADER (огни сквозь туман) ═══════════════════
const GLOW_VERT=`
attribute float size; attribute vec3 pcolor;
varying vec3 vColor; varying float vFog; varying float vFade;
uniform float uFogDensity; uniform float uFogK; uniform float uGlowK; uniform float uOuter; uniform float uFarFade;
void main(){
  vColor=pcolor;
  vec4 mv=modelViewMatrix*vec4(position,1.0);
  float d=length(mv.xyz);
  vFog=(1.0-exp(-pow(d*uFogDensity,2.0)))*uFogK;
  // v76: размер по ИСТИННОМУ расстоянию, а не по глубине вдоль оси взгляда (-mv.z): у края кадра
  // -mv.z мало, и точка раздувалась до потолка 46*uGlowK — «пятно», растущее при отходе/повороте
  // v77: ближний слой — размер строго ~1/d; потолок 46*uGlowK (34% высоты кадра) оставлен как
  // страховка только для огня вплотную к камере, он не включается дальше ~2–3 м
  gl_PointSize=min(size*(210.0/max(1.0,d))*uGlowK,46.0*uGlowK);
  // v76: огни гаснут вместе с геометрией — за линией видимости от них не остаётся пятен в тумане
  vFade=1.0-uFarFade*0.92*smoothstep(uOuter*0.55,uOuter,d);
  gl_Position=projectionMatrix*mv;
}`;
const GLOW_FRAG=`
varying vec3 vColor; varying float vFog; varying float vFade;
uniform vec3 uFogColor; uniform float uOpacity; uniform float uGlowFade; uniform float uFogA;
void main(){
  vec2 p=gl_PointCoord-0.5; float d=length(p)*2.0;
  float a=clamp(1.0-d,0.0,1.0); a*=a;
  vec3 col=mix(vColor,uFogColor,vFog);
  gl_FragColor=vec4(col,a*uOpacity*(1.0-vFog*uFogA)*uGlowFade*vFade);
}`;
// v76: uFarFade=1 — огни затухают у линии видимости (как геометрия), 0 — светят всегда (звёзды, маяки)
const GLOW_FADE_MATS=[];
function makeGlowMat(fogK,opacity,fogA,farFade){
  const _dp=DIST_PRESETS[clamp(nnz(CFG.distIdx,0),0,2)]||DIST_PRESETS[0];
  const m=new THREE.ShaderMaterial({
    vertexShader:GLOW_VERT,fragmentShader:GLOW_FRAG,
    transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,
    uniforms:{
      uFogDensity:{value:FOG_DENSITY},
      uFogColor:{value:new THREE.Color(FOG_COLOR)},
      uFogK:{value:fogK}, uOpacity:{value:opacity}, uGlowK:{value:glowKVal()}, uGlowFade:{value:1.0},
      uFogA:{value:fogA===undefined?0.8:fogA},
      uOuter:{value:_dp.far-24}, uFarFade:{value:farFade?1.0:0.0}
    }
  });
  if(farFade)GLOW_FADE_MATS.push(m);
  return m;
}
const MAT_GLOW_PTS=makeGlowMat(0.55,1.0,0.8,1);
const MAT_SKY_PTS=makeGlowMat(0.0,1.0,0.8,0);
const MAT_SNOWY=makeGlowMat(0.0,0.95,0.8,0);
GLOW_K_MATS.push(MAT_GLOW_PTS,MAT_SKY_PTS,MAT_SNOWY);
// v61: указатели монументальных зданий — без depth-теста (видны сквозь дома) и без тумана
const MAT_BEACON=makeGlowMat(0.0,1.0,0.8,0);
MAT_BEACON.depthTest=false;
GLOW_K_MATS.push(MAT_BEACON);

const MAT_SOLID=new THREE.MeshLambertMaterial({vertexColors:true});
const MAT_EMISSIVE=new THREE.MeshBasicMaterial({vertexColors:true});
const MAT_POOL=new THREE.MeshBasicMaterial({vertexColors:true,blending:THREE.AdditiveBlending,transparent:true,depthWrite:false});

// ═══════════════════ SHARED GEOMETRY ═══════════════════
const BOX=new THREE.BoxGeometry(1,1,1);
const PLANE=new THREE.PlaneGeometry(1,1);
const CYL6=new THREE.CylinderGeometry(1,1,1,6);
const CYL20=new THREE.CylinderGeometry(1,1,1,20); // v64: гладкий цилиндр (апсида храма)
const CYL20Z=(()=>{const g=new THREE.CylinderGeometry(1,1,1,20);g.rotateX(Math.PI/2);return g;})(); // v90: ось по Z — барабан часов смотрит из стены, а не лежит горизонтальной плитой
// v52: колесо — готовая геометрия с осью вдоль X (без трюков с масштабом при повороте через матрицу)
const WHEEL=(()=>{const w=new THREE.CylinderGeometry(1,1,1,10);w.rotateZ(Math.PI/2);return w;})();
const CYL5=new THREE.CylinderGeometry(1,1,1,5);
const CONE6=new THREE.ConeGeometry(1,1,6);
const CONE4=new THREE.ConeGeometry(1,1,4);
// v41: тот же конус с запечённым поворотом 45°. Дело в порядке T·R·S в push(): неоднородный масштаб
// (sx≠sz) ПЕРЕД поворотом косит основание пирамиды в скошенный четырёхугольник — у коттеджей (w≠d)
// крыша выглядела сдвинутой. Здесь поворот уже в геометрии, scale после него даёт ровный прямоугольник.
const CONE4R=(()=>{const g=new THREE.ConeGeometry(1,1,4);g.rotateY(Math.PI/4);return g;})();
const SPH=new THREE.SphereGeometry(1,6,5);
const CIRC=new THREE.CircleGeometry(1,14);
const _m4=new THREE.Matrix4(),_q=new THREE.Quaternion(),_v3=new THREE.Vector3(),_s3=new THREE.Vector3();
const YQ=new THREE.Quaternion();

// Добавить трансформированную раскрашенную геометрию в список
let farMode=0,farB=null; // дальний слой: 1 = упрощённая геометрия + glow-точки без деталей
// v70: РЕЛЬЕФ. Глобальные координаты статики строятся относительно уровня земли:
// GY — абсолютная высота основы текущего объекта (статика поднимается на неё),
// GFOLLOW=1 — «поверхность идёт по рельефу» (длинные гирлянды, висящие между объектами).
let GY=0,GFOLLOW=0;
function withGround(x,z,fn){
  const py=GY,pf=GFOLLOW;
  GY=terrainH(x,z)+surfOff(x,z); GFOLLOW=0;
  try{return fn();}finally{GY=py;GFOLLOW=pf;}
}
function push(list,geo,color,x,y,z,ry,sx,sy,sz){
  if(farMode&&Math.max(sx===undefined?1:sx,sy===undefined?1:sy,sz===undefined?1:sz)<2.2)return;
  const g=geo.clone();
  _q.setFromAxisAngle(_v3.set(0,1,0),ry||0);
  _m4.compose(new THREE.Vector3(x,y+GY,z),_q,_s3.set(sx===undefined?1:sx,sy===undefined?1:sy,sz===undefined?1:sz));
  g.applyMatrix4(_m4);
  const col=new THREE.Color(color);
  const n=g.attributes.normal, arr=new Float32Array(n.count*3);
  for(let i=0;i<n.count;i++){
    const nx=n.getX(i),ny=n.getY(i),nz=n.getZ(i);
    let f=1.02;
    if(ny>0.5)f=1.16; else if(ny<-0.5)f=0.92;
    else if(Math.abs(nx)>Math.abs(nz))f=0.9; else f=1.05;
    arr[i*3]=col.r*f; arr[i*3+1]=col.g*f; arr[i*3+2]=col.b*f;
  }
  g.setAttribute('color',new THREE.BufferAttribute(arr,3));
  list.push(g);
}
// v58: push без far-отсечения — для мелких деталей, которые не должны теряться в дальнем слое:
// голова фонаря (0.14–0.16) вырезалась порогом 2.2, а столб (2.8–3.8) выживал → вокруг площадей и базара
// голые «палки в воздухе». Голова — сфера ~50 трис, её пропуск ничего не экономил, а вид портил.
function pushNC(list,geo,color,x,y,z,ry,sx,sy,sz){
  const fm=farMode;farMode=0;
  push(list,geo,color,x,y,z,ry,sx,sy,sz);
  farMode=fm;
}
// То же, но с полным Эйлером (rx,ry,rz) — для машин и пешеходов (динамика, без far-отсечения).
// Позволяет запекать статичные части car/ped в 1-2 меша вместо ~30 — минус сотни draw calls.
function pushRT(list,geo,color,x,y,z,rx,ry,rz,sx,sy,sz){
  const g=geo.clone();
  _q.setFromEuler(new THREE.Euler(rx||0,ry||0,rz||0,'XYZ'));
  _m4.compose(new THREE.Vector3(x,y+GY,z),_q,_s3.set(sx===undefined?1:sx,sy===undefined?1:sy,sz===undefined?1:sz));
  g.applyMatrix4(_m4);
  const col=new THREE.Color(color);
  const n=g.attributes.normal, arr=new Float32Array(n.count*3);
  for(let i=0;i<n.count;i++){
    const nx=n.getX(i),ny=n.getY(i),nz=n.getZ(i);
    let f=1.02;
    if(ny>0.5)f=1.16; else if(ny<-0.5)f=0.92;
    else if(Math.abs(nx)>Math.abs(nz))f=0.9; else f=1.05;
    arr[i*3]=col.r*f; arr[i*3+1]=col.g*f; arr[i*3+2]=col.b*f;
  }
  g.setAttribute('color',new THREE.BufferAttribute(arr,3));
  list.push(g);
}
// Статичное пятно света на земле (additive, видно издалека)
function poolLight(B,x,z,r,hex){
  if(farMode)return;
  const g=CIRC.clone();
  g.rotateX(-Math.PI/2);
  const pos=g.attributes.position,n=pos.count;
  const c=new THREE.Color(hex);
  const arr=new Float32Array(n*3);
  for(let i=0;i<n;i++){
    const t=Math.min(1,Math.hypot(pos.getX(i),pos.getZ(i)));
    const f=(1-t)*(1-t)*0.85;
    arr[i*3]=c.r*f;arr[i*3+1]=c.g*f;arr[i*3+2]=c.b*f;
  }
  g.setAttribute('color',new THREE.BufferAttribute(arr,3));
  _m4.compose(new THREE.Vector3(x,0.17+(GFOLLOW?terrainH(x,z):GY),z),YQ,_s3.set(r,1,r));
  g.applyMatrix4(_m4);
  B.pool.push(g);
}
// Плоская "накладка" (разметка, снег, отражения)
function pushFlat(list,color,x,y,z,sx,sz,ry){
  if(farMode&&Math.max(sx||0,sz||0)<6)return;
  const g=PLANE.clone();
  g.rotateX(-Math.PI/2);
  _q.setFromAxisAngle(_v3.set(0,1,0),ry||0);
  _m4.compose(new THREE.Vector3(x,y+GY,z),_q,_s3.set(sx,1,sz));
  g.applyMatrix4(_m4);
  const col=new THREE.Color(color);
  const arr=new Float32Array(g.attributes.position.count*3);
  for(let i=0;i<g.attributes.position.count;i++){
    arr[i*3]=col.r*1.04;arr[i*3+1]=col.g*1.04;arr[i*3+2]=col.b*1.04;
  }
  g.setAttribute('color',new THREE.BufferAttribute(arr,3));
  list.push(g);
}

// ── Наземные текстуры (заранее сгенерированные): дороги с разметкой, тротуары, зебры ──
// Дорожная полоса 8×28 м: асфальт + пунктир осевой, запечённый у внешнего края
// (ось дороги — на границе ячеек; соседняя половина достраивает вторую половину пунктира)
function gtCanvas(w,h){const cv=document.createElement('canvas');cv.width=w;cv.height=h;return cv;}
function gtAsphalt(ctx,W,H,base){
  ctx.fillStyle=base;ctx.fillRect(0,0,W,H);
  for(let i=0;i<W*H/22;i++){
    const g=(Math.random()*36-18)|0;
    ctx.fillStyle='rgba('+clamp(69+g,0,255)+','+clamp(75+g,0,255)+','+clamp(88+g,0,255)+',0.55)';
    ctx.fillRect(Math.random()*W,Math.random()*H,2,2);
  }
}
const GT_ROAD_A=(()=>{ // 64×224 px = 8×28 м (8 px/м); пунктир у правого края (u=1)
  const cv=gtCanvas(64,224),ctx=cv.getContext('2d');
  gtAsphalt(ctx,64,224,'#454b58');
  ctx.fillStyle='#cac2a0';
  // ШТРИХ ЦЕНТРИРОВАН на середине периода (y=16): паттерн зеркально-симметричен (y→32−y), иначе
  // половины дороги (ry=0 и ry=π) дают пунктир со сдвигом фазы 0.5 м — встречные полосы «разъезжаются»
  for(let y=7;y<224;y+=32)ctx.fillRect(63,y,1,18);
  const t=new THREE.CanvasTexture(cv);t.wrapS=t.wrapT=THREE.RepeatWrapping;t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=4;return t;
})();
const GT_ROAD_B=(()=>{
  const cv=gtCanvas(64,224),ctx=cv.getContext('2d');
  gtAsphalt(ctx,64,224,'#3c4250');
  ctx.fillStyle='#cac2a0';
  for(let y=7;y<224;y+=32)ctx.fillRect(63,y,1,18); // центрированный штрих — зеркальная симметрия (см. GT_ROAD_A)
  const t=new THREE.CanvasTexture(cv);t.wrapS=t.wrapT=THREE.RepeatWrapping;t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=4;return t;
})();
// Перекрёсток 8×8 м — чистый асфальт без разметки
const GT_ASPH=(()=>{
  const cv=gtCanvas(128,128),ctx=cv.getContext('2d');
  gtAsphalt(ctx,128,128,'#454b58');
  const t=new THREE.CanvasTexture(cv);t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=4;return t;
})();
// Пешеходная зебра 3×16 м: полосы поперёк хода, от бордюра до бордюра
const GT_ZEBRA=(()=>{
  const cv=gtCanvas(48,256),ctx=cv.getContext('2d'); // 16 px/м
  gtAsphalt(ctx,48,256,'#454b58');
  ctx.fillStyle='#e8eef9';
  for(let y=10;y<247;y+=20)ctx.fillRect(0,y,48,9); // полоса 0.55 м, шаг 1.25 м
  const t=new THREE.CanvasTexture(cv);t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=4;return t;
})();
// Тротуарная плитка 2.5×2.5 м (плита 1.25 м, шахматный рисунок), 3 варианта цвета
const GT_SW=[0x8f93a2,0xa09888,0x969aa8].map(col=>{
  const cv=gtCanvas(120,120),ctx=cv.getContext('2d'); // 48 px/м
  const hex='#'+col.toString(16).padStart(6,'0');
  ctx.fillStyle=hex;ctx.fillRect(0,0,120,120);
  ctx.fillStyle='rgba(0,0,0,0.16)';
  for(let i=0;i<2;i++)for(let j=0;j<2;j++)if((i+j)%2===0)ctx.fillRect(i*60,j*60,60,60);
  ctx.fillStyle='rgba(255,255,255,0.45)'; // светлые швы между плитами
  ctx.fillRect(0,0,120,3);ctx.fillRect(0,60,120,3);ctx.fillRect(0,0,3,120);ctx.fillRect(60,0,3,120);
  ctx.fillStyle='rgba(235,242,255,0.8)'; // редкие пятна снега
  for(let i=0;i<5;i++)ctx.fillRect(Math.random()*112,Math.random()*112,4+Math.random()*6,4+Math.random()*6);
  const t=new THREE.CanvasTexture(cv);t.wrapS=t.wrapT=THREE.RepeatWrapping;t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=4;return t;
});
// v110: мостовая переулка — жёлтый дорожный кирпич. Бесшовный тайл 1×1 м (128 px/м),
// кирпич 0.25×0.125 м вразбежку: мелкий рисунок вместо прежних плит 4.15×2.3 м.
const GT_PAV=(()=>{
  const cv=gtCanvas(128,128),ctx=cv.getContext('2d');
  ctx.fillStyle='#8a7550';ctx.fillRect(0,0,128,128);          // раствор в швах
  const COLS=['#c9a86b','#bd9f5f','#d3b57c','#b08f52','#c6a165','#cfae74'];
  const bw=32,bh=16;                                          // 0.25 × 0.125 м
  for(let row=0;row<8;row++){
    const off=(row&1)?bw/2:0;
    for(let col=-1;col<4;col++){
      ctx.fillStyle=COLS[(row*5+col+9)%COLS.length];
      ctx.fillRect(col*bw+off+1,row*bh+1,bw-2,bh-2);
    }
  }
  ctx.fillStyle='rgba(255,250,235,0.12)';                     // блики на кирпичах
  for(let i=0;i<30;i++)ctx.fillRect((Math.random()*128)|0,(Math.random()*128)|0,3+((Math.random()*4)|0),1);
  ctx.fillStyle='rgba(232,238,249,0.45)';                     // снежок в швах
  for(let i=0;i<20;i++)ctx.fillRect((Math.random()*128)|0,(Math.random()*128)|0,2,1);
  const t=new THREE.CanvasTexture(cv);t.wrapS=t.wrapT=THREE.RepeatWrapping;t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=4;return t;
})();
// Материалы: 0/1 — дороги, 2..4 — тротуары, 5 — зебра, 6 — перекрёсток, 7 — мостовая переулка
const GT_MATS=[
  new THREE.MeshLambertMaterial({map:GT_ROAD_A}),
  new THREE.MeshLambertMaterial({map:GT_ROAD_B}),
  ...GT_SW.map(t=>new THREE.MeshLambertMaterial({map:t})),
  new THREE.MeshLambertMaterial({map:GT_ZEBRA}),
  new THREE.MeshLambertMaterial({map:GT_ASPH}),
  new THREE.MeshLambertMaterial({map:GT_PAV}),
];
const GT_ROADA=0,GT_ROADB=1,GT_SW0=2,GT_ZEB=5,GT_ASPHC=6,GT_PAVC=7;
// Текстурная наземная накладка (B.gtex[id], мержится отдельно от MAT_SOLID)
function pushTexQuad(B,id,x,y,z,sx,sz,ry,ur,vr){
  if(farMode&&Math.max(sx,sz)<6)return;
  if(!B.gtex[id])B.gtex[id]=[];
  const g=PLANE.clone();
  g.rotateX(-Math.PI/2);
  const uv=g.attributes.uv;
  for(let i=0;i<uv.count;i++)uv.setXY(i,uv.getX(i)*(ur||1),uv.getY(i)*(vr||1));
  _q.setFromAxisAngle(_v3.set(0,1,0),ry||0);
  _m4.compose(new THREE.Vector3(x,y+GY,z),_q,_s3.set(sx,1,sz));
  g.applyMatrix4(_m4);
  B.gtex[id].push(g);
}

// ═══════════════════ PALETTES ═══════════════════
const FEST=[0xff5a5a,0x5aff8a,0x6aa8ff,0xffd25a,0xff8ae0,0x9affd6];
const WARM=0xffd9a0, WARM2=0xfff0d0;
const WALL_COLORS=[0x8a4a3a,0xa8763e,0x5a6e5e,0x6a6a80,0x7a5a48,0x9a8a6a,0x4e5e7a,0x8a6a5a,0x6e4e5e,0x5a7a6e];
const ROOF_COLORS=[0x4a3a4e,0x3a4a5e,0x5e3a3a,0x3e5e4a,0x4e4a3e];
const AWNING=[0xc43a3a,0x2e7a4a,0x3a5ac4,0xc47a2e,0x8a3ac4];
const SKIN=[0xf2c9a0,0xe8b88a,0xd4a06e,0xf7d7b8,0xc98d5f];
const CLOTH=[0xc43a3a,0x2e6ac4,0x2e7a4a,0xc4962e,0x8a3ac4,0xd4d4e0,0x5a5a6e,0xc46a2e,0x3a8a8a,0xe0e0ea,0x8a2e4a,0x4a4a5e];
const HAIR=[0x2a1a10,0x4a2a14,0x8a5a2a,0xd4b060,0xe8e8e8,0x883020,0x3050a0,0xd45a9a];
const CAR_COLORS=[0xa03030,0x305090,0x2e6a4a,0xc4a030,0xc45a2a,0x8a3ac4,0x2a8ac4,0xc42a6a];

// ═══════════════════ WORLD CONSTANTS ═══════════════════
const CELL=44, ROAD_W=16, CURB_W=1, SW_W=3;
const CORE=CELL-ROAD_W-2*(SW_W+CURB_W); // 20
const HC=CORE/2;                        // 10
const SW_MID=HC+SW_W/2;                 // 11.5 — ось тротуара
const CURB_MID=HC+SW_W+CURB_W/2;        // 13.5 — бордюрная полоса, на ней стоят столбы
let R=3;                                // радиус чанков (меняется настройкой дальности)
const SNOW_TOP=0xdfe8f8, ASPH=0x454b58, ASPH2=0x3c4250;

// ── Типы ячеек (детерминированные, мир бесконечен во все стороны) ──
// v62: тестовый режим «?show=theater,circus» — весь мир из grand-регионов, здания только
// перечисленных типов (или все 10, если ?show=all). Обычная игра — без параметра.
const SHOW_IDS=(()=>{try{const m=(typeof location!=='undefined'&&location.search||'').match(/[?&]show=([^&]+)/);return m?m[1].split(',').map(s=>s.trim()).filter(Boolean):[];}catch(e){return[];}})();
function regionType(rx,rz){
  if(SHOW_IDS.length) return 'grand';
  const r=rng2(rx,rz,777)();
  if(r<0.10) return 'grand';
  if(r<0.22) return 'bigpark';
  return null;
}
function cellType(ix,iz){
  const t=regionType(Math.floor(ix/2),Math.floor(iz/2));
  if(t) return t;
  const r=rng2(ix,iz,555)();
  if(r<0.38) return 'city';
  if(r<0.58) return 'res';
  if(r<0.73) return 'park';
  if(r<0.84) return 'bazaar';
  return 'plaza';
}
// Пешеходные улицы: внутренние дороги гранд-площадей + случайные перекрытые
function isPedX(k,zs){
  if(k%2===0 && regionType(k/2,Math.floor(zs/2))==='grand') return true;
  return hash2i(k,zs,4242)%97<9;
}
function isPedZ(k,xs){
  if(k%2===0 && regionType(Math.floor(xs/2),k/2)==='grand') return true;
  return hash2i(k,xs,4343)%97<9;
}

// ═══════════════════ BUILDER CONTEXT ═══════════════════
function newB(){return {solid:[],emi:[],pool:[],fac:{},wtex:{},gtex:{},pp:[],pc:[],ps:[],bk:[],bkc:[],bks:[],meshes:[],anchors:[],aabbs:[],spots:[],trees:[],foot:[],awn:[],lamps:[]};}
// ёлки не должны перекрывать фонари: trees=[x,z,r] (радиус кроны), anchors=[x,y,z] (фонари y<5)
function treeBlockedByLamps(B,x,z,rad){
  const rr=rad+0.9;
  for(let i=0;i<B.anchors.length;i+=3){
    if(B.anchors[i+1]>5)continue;
    const dx=B.anchors[i]-x,dz=B.anchors[i+2]-z;
    if(dx*dx+dz*dz<rr*rr)return true;
  }
  return false;
}
function lampBlockedByTrees(B,x,z){
  for(let i=0;i<B.trees.length;i+=3){
    const dx=B.trees[i]-x,dz=B.trees[i+1]-z;
    const rr=B.trees[i+2]+0.9;
    if(dx*dx+dz*dz<rr*rr)return true;
  }
  return false;
}
// v60: фонарь не должен стоять вплотную/сквозь лавочки, столбы и стены — проверяем aabbs
// (регистрируются до фонарей в порядке постройки) с запасом 0.55
function lampBlockedByProps(B,x,z){
  for(let i=0;i<B.aabbs.length;i++){
    const a=B.aabbs[i];
    if(x>a.x1-0.55&&x<a.x2+0.55&&z>a.z1-0.55&&z<a.z2+0.55)return true;
  }
  return false;
}
function lampClear(B,x,z){return !lampBlockedByTrees(B,x,z)&&!lampBlockedByProps(B,x,z);}
function lampShift(B,x,z){
  for(const o of[[2,0],[-2,0],[0,2],[0,-2],[4,0],[-4,0],[0,4],[0,-4],[2,2],[-2,2],[2,-2],[-2,-2]])
    if(lampClear(B,x+o[0],z+o[1]))return[x+o[0],z+o[1]];
  return null;
}
function smallLamp(B,x,z){
  if(!lampClear(B,x,z)){
    const s=lampShift(B,x,z);
    if(!s)return;
    x=s[0];z=s[1];
  }
  push(B.solid,CYL5,0x2a3a30,x,1.54,z,0,0.07,2.8,0.07);
  pushNC(B.emi,SPH,WARM,x,3.04,z,0,0.14,0.14,0.14); // v58: голова фонаря не отсекается в дальнем слое
  pt(B,x,3.14,z,WARM,2.7);
  poolLight(B,x,z,3.4,0x4a3c22);
  anchor(B,x,2.8,z);
  lap(B,x,2.8,z,1);
  aabb(B,x,z,0.30,0.30);   // v66: столб фонаря — препятствие (раньше пешеходы ходили сквозь него)
}
function regSpot(B,x,z,kind,hx,hz){
  B.spots.push({x,z,k:kind,r:Math.max(1.6,Math.hypot(hx||0.6,hz||0.6)+0.6)});
}
function pt(B,x,y,z,color,size){
  const c=COLC(color);
  const b=GY+(GFOLLOW?terrainH(x,z):0);
  B.pp.push(x,y+b,z); B.pc.push(c.r,c.g,c.b); B.ps.push(size);
}
const _cc={};
function COLC(hex){let c=_cc[hex];if(!c){c=_cc[hex]=new THREE.Color(hex);}return c;}
function aabb(B,cx,cz,hw,hz){B.aabbs.push({x1:cx-hw,z1:cz-hz,x2:cx+hw,z2:cz+hz});}
function anchor(B,x,y,z){B.anchors.push(x,y,z);} // v70: y — локальная высота над землёй
// v108: lamps — только те якоря, к которым можно цеплять точечный свет:
// 1 — уличный фонарь, 2 — бра/фонарик в переулке. Всё остальное (ёлки,
// памятники, лавочки, машины) свет в сцене больше не получает.
function lap(B,x,y,z,kind){B.lamps.push(x,y,z,kind);}
// Гирлянда из точек-огней
function garland(B,x1,y1,z1,x2,y2,z2,sag,step,rng,palette,scale){
  const sc=scale===undefined?1:scale;    // v73: масштаб огней (монументальные здания светят глуше)
  const d=Math.hypot(x2-x1,y2-y1,z2-z1);
  const n=Math.max(2,Math.ceil(d/step));
  // v72: концы — над землёй в своих точках, между ними нить идёт по прямой
  // (раньше на склоне гирлянда проваливалась под дорогу)
  const g1=GFOLLOW?terrainH(x1,z1):0, g2=GFOLLOW?terrainH(x2,z2):0;
  const gf=GFOLLOW; GFOLLOW=0;           // высоту считаем сами — иначе pt добавит рельеф второй раз
  for(let i=0;i<=n;i++){
    const t=i/n;
    const x=lerp(x1,x2,t), z=lerp(z1,z2,t);
    const y=lerp(y1+g1,y2+g2,t)-Math.sin(Math.PI*t)*sag;
    pt(B,x,y-GY,z,pick(palette,rng),0.34*sc);
    if(rng()<0.3) pt(B,x,y+0.06-GY,z,WARM,0.85*sc);
  }
  GFOLLOW=gf;
}
function helixLights(B,cx,cz,y0,y1,r0,r1,turns,rng){
  const steps=Math.ceil((y1-y0)/0.55);
  for(let i=0;i<=steps;i++){
    const t=i/steps, a=t*turns*TAU;
    const r=lerp(r0,r1,t);
    pt(B,cx+Math.cos(a)*r,y0+(y1-y0)*t,cz+Math.sin(a)*r,pick(FEST,rng),0.45);
    if(rng()<0.35) pt(B,cx+Math.cos(a)*r,y0+(y1-y0)*t+0.1,cz+Math.sin(a)*r,WARM,1.0);
  }
}

// ═══════════════════ PROPS ═══════════════════
function lampPost(B,x,z,rng){
  if(!lampClear(B,x,z)){
    const s=lampShift(B,x,z);
    if(!s)return;
    x=s[0];z=s[1];
  }
  // основание от высоты тротуара (0.19), а не дороги
  push(B.solid,CYL5,0x2a3a30,x,2.09,z,0,0.09,3.8,0.09);
  pushNC(B.solid,CYL5,0x2a3a30,x,3.99,z,0,0.22,0.18,0.22); // v58: шляпка и голова — без far-отсечения
  pushNC(B.emi,SPH,WARM,x,4.04,z,0,0.16,0.16,0.16);
  poolLight(B,x,z,5.5,0x5a4929);
  pt(B,x,4.14,z,WARM,3.1);
  pt(B,x,4.14,z,WARM2,1.3);
  anchor(B,x,3.99,z);
  lap(B,x,3.99,z,1);
  aabb(B,x,z,0.22,0.22);
  // ветка-гирлянда на столбе
  for(let i=0;i<4;i++) pt(B,x,1.39+i*0.6,z+0.12,pick(FEST,rng),0.22);
}
function firTree(B,x,z,s,rng,xmas){
  const cr=1.55*s;
  if(treeBlockedByLamps(B,x,z,cr))return;
  push(B.solid,CYL5,0x4a3020,x,0.7*s,z,0,0.16*s,1.4*s,0.16*s);
  let y=1.1*s;
  const tiers=3+Math.floor(rng()*2);
  for(let i=0;i<tiers;i++){
    const r=(1.5-(i*1.2/tiers))*s, h=1.5*s;
    push(B.solid,CONE6,i%2?0x1c4a2a:0x1a4026,x,y+h*0.4,z,rng()*TAU,r,h,r);
    push(B.solid,CONE6,SNOW_TOP,x,y+h*0.75,z,rng()*TAU,r*0.72,h*0.34,r*0.72);
    y+=h*0.55;
  }
  if(xmas){
    helixLights(B,x,z,1.2*s,y+0.4*s,1.3*s,0.25*s,3,rng);
    pt(B,x,y+0.8*s,z,0xffe08a,1.6);
  } else if(rng()<0.4){
    helixLights(B,x,z,1.2*s,y*0.7,1.1*s,0.3*s,2,rng);
  }
  aabb(B,x,z,1.2*s,1.2*s);
  B.trees.push(x,z,cr);
}
function decidTree(B,x,z,s,rng){
  const cr=1.5*s;
  if(treeBlockedByLamps(B,x,z,cr))return;
  push(B.solid,CYL5,0x4a3828,x,1.1*s,z,0,0.13*s,2.2*s,0.13*s);
  for(let i=0;i<3;i++){
    const a=rng()*TAU, d=rng()*0.7*s;
    push(B.solid,SPH,i?SNOW_TOP:0xbcc8b8,x+Math.cos(a)*d,(1.9+rng()*1.1)*s,z+Math.sin(a)*d,0,(0.9+rng()*0.5)*s,(0.7+rng()*0.4)*s,(0.9+rng()*0.5)*s);
  }
  if(rng()<0.35) garland(B,x-1.2*s,1.8*s,z,x+1.2*s,1.8*s,z,0.25,0.7,rng,FEST);
  aabb(B,x,z,1.1*s,1.1*s);
  B.trees.push(x,z,cr);
}
function bench(B,x,z,ry,rng){
  // v60: лавочка не ставится вплотную к уже стоящим объектам (фонари, деревья, стены — их aabbs)
  for(let i=0;i<B.aabbs.length;i++){
    const a=B.aabbs[i];
    if(x>a.x1-0.7&&x<a.x2+0.7&&z>a.z1-0.7&&z<a.z2+0.7)return;
  }
  // v49: убраны копланарные грани (мигание/з-файтинг на краях): низ снега совпадал с верхом
  // сиденья (0.49==0.49), задняя грань спинки была на 0.005 от грани сиденья, а широкие грани
  // ножек совпадали с гранями сиденья. Теперь зазоры/утоплены: снег +0.01 и меньше сиденья,
  // спинка чётко за задней гранью, ножки уже и короче сиденья.
  push(B.solid,BOX,0x6a4a30,x,0.45,z,ry,1.8,0.08,0.5);
  push(B.solid,BOX,0x6a4a30,x-0.30*Math.sin(ry),0.75,z-0.30*Math.cos(ry),ry,1.8,0.55,0.07);
  // v49: снега на лавочках нет (по просьбе пользователя)
  push(B.solid,BOX,0x3a3a44,x-0.8*Math.cos(ry),0.23,z+0.8*Math.sin(ry),ry,0.08,0.46,0.42);
  push(B.solid,BOX,0x3a3a44,x+0.8*Math.cos(ry),0.23,z-0.8*Math.sin(ry),ry,0.08,0.46,0.42);
  const l=Math.abs(Math.cos(ry))>0.5;
  aabb(B,x,z,l?1.0:0.35,l?0.35:1.0);
  regSpot(B,x+0.9*Math.sin(ry),z+0.9*Math.cos(ry),'bench',0.9,0.9);
}
function snowman(B,x,z,rng){
  push(B.solid,SPH,0xf0f4ff,x,0.45,z,0,0.45,0.45,0.45);
  push(B.solid,SPH,0xf0f4ff,x,1.05,z,0,0.32,0.32,0.32);
  push(B.solid,SPH,0xf0f4ff,x,1.5,z,0,0.22,0.22,0.22);
  pushE(B.solid,CONE6,0xe07830,x,1.5,z+0.2,Math.PI/2,0,0,0.07,0.4,0.07);
  push(B.solid,CYL5,0x2a2a34,x,1.75,z,0,0.24,0.1,0.24);
  push(B.solid,CYL5,0x2a2a34,x,1.95,z,0,0.16,0.24,0.16);
  pt(B,x,1.52,z+0.2,0x222222,0.1); pt(B,x-0.08,1.55,z+0.18,0x222222,0.08);
  aabb(B,x,z,0.5,0.5);
}
function monument(B,x,z,rng){
  push(B.solid,BOX,0x8a8a96,x,0.4,z,0,3.4,0.8,3.4);
  push(B.solid,BOX,0x7a7a88,x,1.1,z,0,2.6,0.7,2.6);
  push(B.solid,BOX,0x6a6a7a,x,1.6,z,0,2.0,0.35,2.0);
  const fig=0x3a4a5e;
  push(B.solid,CYL6,fig,x,2.6,z,0,0.35,1.6,0.35);
  push(B.solid,SPH,fig,x,3.6,z,0,0.28,0.28,0.28);
  push(B.solid,CYL6,fig,x+0.3,3.9,z,0.5,0.12,1.0,0.12);
  push(B.solid,SPH,0xffe9b0,x+0.62,4.4,z,0,0.16,0.16,0.16);
  pt(B,x+0.62,4.4,z,0xffe9b0,1.6);
  // венок на постаменте — вровень с верхней кромкой (раньше концы висели в воздухе за постаментом)
  garland(B,x-1.0,1.8,z-0.2,x+1.0,1.8,z-0.2,0.12,0.4,rng,FEST);
  aabb(B,x,z,1.8,1.8);
  anchor(B,x,3.2,z);
  regSpot(B,x,z,'monument',1.8,1.8);
}
function gazebo(B,x,z,rng){
  push(B.solid,CYL6,0x8a8a96,x,0.25,z,0,3.2,0.5,3.2);
  for(let i=0;i<6;i++){
    const a=i/6*TAU;
    push(B.solid,CYL5,0x5a4a3a,x+Math.cos(a)*2.6,1.9,z+Math.sin(a)*2.6,0,0.12,2.8,0.12);
  }
  push(B.solid,CONE6,0x8a3a3a,x,4.2,z,Math.PI/6,3.6,1.6,3.6);
  push(B.solid,CONE6,SNOW_TOP,x,4.7,z,Math.PI/6,3.0,0.5,3.0);
  for(let i=0;i<6;i++){
    const a=i/6*TAU;
    pt(B,x+Math.cos(a)*2.6,3.1,z+Math.sin(a)*2.6,pick(FEST,rng),0.3);
  }
  pt(B,x,5.3,z,0xffe08a,2.0);
  aabb(B,x,z,3.2,3.2);
  anchor(B,x,3.5,z);
  regSpot(B,x,z,'gazebo',3.2,3.2);
}
function tent(B,x,z,rng,scale,open){
  const s=scale||1;
  const awn=pick([0xc43a3a,0x2e7a4a,0x3a5ac4,0xc47a2e,0xd4d4e0],rng);
  const ph=3.2*s;
  const ra=rng()*TAU;
  const P=[];
  for(let k=0;k<4;k++){
    const a=ra+k*Math.PI/2;
    const px=x+Math.sin(a)*2.6*s, pz=z+Math.cos(a)*2.6*s;
    P.push([px,pz]);
    push(B.solid,CYL5,0x6a5a44,px,ph/2,pz,0,0.07*s,ph,0.07*s);
    aabb(B,px,pz,0.26,0.26);   // v66: ножки палатки (стояли за пределами общего aabb)
  }
  push(B.solid,CONE4,awn,x,ph+0.65*s,z,ra,2.6*s,1.3*s,2.6*s);
  push(B.solid,CONE4,SNOW_TOP,x,ph+0.93*s,z,ra,1.55*s,0.75*s,1.55*s);
  // открытая палатка: прилавки под навесом
  push(B.solid,BOX,0x7a5a3a,x,0.5,z,0,2.6*s,1.0,1.1*s);
  push(B.solid,BOX,SNOW_TOP,x,1.04,z,0,2.6*s,0.07,1.1*s);
  for(let i=0;i<4;i++){
    const g=pick([0xd4c04a,0xc46a4a,0x4ac4a0,0xd46a9a,0x8ac44a],rng);
    push(B.solid,BOX,g,x-0.9+i*0.6,1.25,z,0,0.4,0.4,0.5);
  }
  garland(B,P[0][0],ph-0.2,P[0][1],P[1][0],ph-0.2,P[1][1],0.1,0.5,rng,FEST);
  garland(B,P[2][0],ph-0.2,P[2][1],P[3][0],ph-0.2,P[3][1],0.1,0.5,rng,FEST);
  pt(B,x,ph+1.5,z,WARM2,1.6);
  aabb(B,x,z,2.0*s,2.0*s);
  anchor(B,x,2.6,z);
  regSpot(B,x,z,'tent',2.0*s,2.0*s);
}
function candyCane(B,x,z,rng){
  push(B.solid,CYL5,0xf2f2f4,x,0.95,z,0,0.09,1.9,0.09);
  for(const yy of[0.35,0.9,1.45])
    push(B.solid,CYL5,0xd43a3a,x,yy,z,0,0.096,0.26,0.096);
  pushE(B.solid,CYL5,0xf2f2f4,x+0.22,1.9,z,0,0,Math.PI/2,0.09,0.46,0.09);
  push(B.solid,CYL5,0xf2f2f4,x+0.44,1.7,z,0,0.09,0.42,0.09);
  push(B.solid,CYL5,0xd43a3a,x+0.44,1.68,z,0,0.096,0.24,0.096);
  aabb(B,x,z,0.15,0.15);
}
function binBox(B,x,z){
  push(B.solid,BOX,0x2e4a38,x,0.5,z,0,0.7,1.0,0.7);
  push(B.solid,BOX,SNOW_TOP,x,1.04,z,0,0.62,0.05,0.62); // v49: был копланарен крышке (мигание)
  aabb(B,x,z,0.4,0.4);
}
// v94: half — половина просвета между столбами (раньше было жёстко 2.2 м при просвете 3.7 м,
// столбы уходили в стены соседних домов). Перекладина и гирлянда подгоняются под просвет.
function archway(B,x,z,ry,rng,half){
  const H=half===undefined?2.2:half, cw=H*2+1.0, bw=Math.min(2.2,H*1.1);
  push(B.solid,CYL6,0x7a6a5a,x-Math.cos(ry)*H,2.5,z+Math.sin(ry)*H,0,0.35,5,0.35);
  push(B.solid,CYL6,0x7a6a5a,x+Math.cos(ry)*H,2.5,z-Math.sin(ry)*H,0,0.35,5,0.35);
  push(B.solid,BOX,0x8a7a64,x,5.2,z,ry,cw,0.8,0.9);
  push(B.solid,BOX,0x5a3a2e,x,5.7,z,ry,cw+0.4,0.3,1.2);
  push(B.solid,BOX,0x2e7a4a,x,5.2,z+0.5,ry,bw,0.5,0.15);
  garland(B,x-Math.cos(ry)*H,4.9,z+Math.sin(ry)*H,x+Math.cos(ry)*H,4.9,z-Math.sin(ry)*H,0.3,0.4,rng,FEST);
  // v78: источника света под/над перекладиной больше нет вообще — ни колбы, ни ореола, ни ядра.
  // Раньше здесь висело пятно (v76 — без светильника, v77 — «фонарик» с ореолом), и оба варианта
  // издалека читались как странный свет над аркой. Арка освещается только своей гирляндой.
  aabb(B,x-Math.cos(ry)*H,z+Math.sin(ry)*H,0.4,0.4);
  aabb(B,x+Math.cos(ry)*H,z-Math.sin(ry)*H,0.4,0.4);
}
function parkedCar(B,x,z,ry,rng){
  const col=pick(CAR_COLORS,rng);
  push(B.solid,BOX,col,x,0.65,z,ry,2.0,0.7,4.2);
  push(B.solid,BOX,col,x+Math.sin(ry)*0.4,1.3,z+Math.cos(ry)*0.4,ry,1.8,0.6,2.2);
  push(B.solid,BOX,SNOW_TOP,x+Math.sin(ry)*0.4,1.63,z+Math.cos(ry)*0.4,ry,1.7,0.08,2.1);
  for(const s1 of[-1,1])for(const s2 of[-1,1])
    push(B.solid,CYL6,0x1a1a20,x+Math.cos(ry)*s1*1.0,0.35,z+Math.sin(ry)*s1*1.0,ry+Math.PI/2,0.35,0.24,0.35);
  aabb(B,x,z,1.3,2.3);
}

// ═══════════════════ v69: РЕЛЬЕФ, КАТКИ, ГОРКИ, ПЕРЕУЛКИ, ДЕТАЛИ МОНУМЕНТОВ ═══════════════════
// Детерминированный шум 0..1 по целочисленной решётке
function hashN1(x,z,s){
  const xi=Math.floor(x),zi=Math.floor(z),xf=x-xi,zf=z-zi;
  const u=xf*xf*(3-2*xf),v=zf*zf*(3-2*zf);
  const a=hash2i(xi,zi,s)/4294967295,b=hash2i(xi+1,zi,s)/4294967295;
  const c=hash2i(xi,zi+1,s)/4294967295,d=hash2i(xi+1,zi+1,s)/4294967295;
  return a+(b-a)*u+(c-a)*v+(a-b-c+d)*u*v;
}
function smooth01(t){t=t<0?0:t>1?1:t;return t*t*(3-2*t);}
// ═══════════ v107: ТЕРРАСЫ — ГОРОД СТОИТ НА НЕСКОЛЬКИХ УРОВНЯХ ═══════════
// Высота задана только в узлах сетки улиц (на перекрёстках). Между узлами — плавная
// интерполяция с «полкой»: в полосе улицы (±12 м от оси) высота зависит ТОЛЬКО от
// координаты вдоль улицы, поэтому поперёк дороги и тротуара уклона нет, а вдоль
// дорога поднимается на террасу. Сам рельеф — не холмы, а ступени: кварталы и площади
// стоят на плоских террасах высотой 0 / 7 / 14 / 21 / 28 м, между террасами идёт один
// склон-эскарп шириной 1–2 квартала, и город продолжается уже на новой отметке.
// Улица, переходящая на следующую террасу, поднимается ровным уклоном (~35 %) на длине
// квартала, а не «ступенькой»; внутри террасы и дорога, и тротуар строго плоские.
// Уровень задаётся по «районам планировки» (ячейки Вороного ~260 м), а уровень района
// берётся из крупного поля (~1 км): соседние районы чаще попадают на одну террасу,
// поэтому площадь ступени — сотни метров, а не «череда горок» через каждый квартал.
const POPAD=12/CELL;                 // половина ширины «полки» улицы (в долях клетки)
const TERR_STEP=7;                   // высота одной террасы, м (улица в гору идёт уклоном ~35 %)
const TERR_LEVELS=4;                 // верхний уровень — 4 ступени (28 м)
const TERR_D=CELL*6;                 // шаг «районов планировки», м
const TERR_SITE=new Map(), TERR_RAW=new Map(), TERR_NODE=new Map();
function nodeKey(i,j){return (i+50000)*100003+(j+50000);}
// уровень района по крупному полю: 0 — обычная равнина, 1..4 — поднятые террасы
function terrSiteRaw(gx,gz){
  const k=(gx+50000)*100003+(gz+50000);
  const c=TERR_RAW.get(k); if(c!==undefined)return c;
  const cx=(gx+0.5)*TERR_D, cz=(gz+0.5)*TERR_D;
  const a=hashN1(cx*0.0009+31.7,cz*0.0009+7.3,741);   // крупное поле «где город выше» (~1 км)
  const f=smooth01((a-0.56)/0.30);
  let lv=Math.round(f*TERR_LEVELS);
  if(Math.hypot(cx,cz)<TERR_D*1.2)lv=0;               // стартовая площадь — нижний уровень
  TERR_RAW.set(k,lv); return lv;
}
// уровень района с выравниванием: соседние районы не могут отличаться больше чем на одну
// ступень. Поэтому обрыв 39 м распадается на 2–3 террасы по 13 м, а не встаёт стеной.
const TERR_R3=3;
function terrSiteLevel(gx,gz){
  const k=(gx+50000)*100003+(gz+50000);
  const c=TERR_SITE.get(k); if(c!==undefined)return c;
  let best=99;
  for(let a=-TERR_R3;a<=TERR_R3;a++)for(let b=-TERR_R3;b<=TERR_R3;b++){
    const d=Math.max(Math.abs(a),Math.abs(b));      // шаг по районам
    const v=terrSiteRaw(gx+a,gz+b)+d;
    if(v<best)best=v;
  }
  TERR_SITE.set(k,best); return best;
}
// уровень узла = уровень ближайшего района (Вороной по смещённым центрам):
// границы террас — ровные линии между районами, а не горки по всей площади
function nodeLevel(i,j){
  const k=nodeKey(i,j);
  const c=TERR_NODE.get(k); if(c!==undefined)return c;
  const x=(i+0.5)*CELL, z=(j+0.5)*CELL;
  const gu=Math.floor(x/TERR_D), gv=Math.floor(z/TERR_D);
  let best=1e18,lv=0;
  for(let a=-1;a<=1;a++)for(let b=-1;b<=1;b++){
    const gx=gu+a, gz=gv+b;
    const cx=(gx+0.5+(hash2i(gx,gz,771)/4294967295-0.5)*0.84)*TERR_D;
    const cz=(gz+0.5+(hash2i(gx,gz,772)/4294967295-0.5)*0.84)*TERR_D;
    const d=(x-cx)*(x-cx)+(z-cz)*(z-cz);
    if(d<best){best=d;lv=terrSiteLevel(gx,gz);}
  }
  TERR_NODE.set(k,lv); return lv;
}
// высота узла — строго уровень террасы: внутри квартала уклон нулевой
function nodeH(i,j){return nodeLevel(i,j)*TERR_STEP;}
// v107: 1 — узел слева, 0 — узел справа. Над улицей (±12 м) — ровная полка, а середина
// клетки — ЛИНЕЙНЫЙ подъём: улица, идущая на следующую террасу, поднимается ровным
// уклоном на всей длине квартала, а не «ступенькой» поперёк дороги.
function mixW(t){
  if(t<=POPAD)return 1;
  if(t>=1-POPAD)return 0;
  return 1-(t-POPAD)/(1-2*POPAD);
}
function terrainH(x,z){
  const fx=x/CELL-0.5, fz=z/CELL-0.5;
  const i0=Math.floor(fx), j0=Math.floor(fz);
  const a=mixW(fx-i0), c=mixW(fz-j0);
  const h00=nodeH(i0,j0),h01=nodeH(i0,j0+1),h10=nodeH(i0+1,j0),h11=nodeH(i0+1,j0+1);
  return a*c*h00+a*(1-c)*h01+(1-a)*c*h10+(1-a)*(1-c)*h11;
}
// v72: равнина или склон? Склонами считаются только целые кварталы: если хоть один
// угол квартала поднят, весь квартал — склон (на нём нет зданий, парков и площадей).
function cellSloped(ix,iz){
  // v107: склоном считается только квартал на эскарпе — тот, где углы стоят на разных
  // террасах. Кварталы на самой террасе (даже на +39 м) — ровные: там стоят дома.
  const h00=nodeH(ix-1,iz-1),h10=nodeH(ix,iz-1),h01=nodeH(ix-1,iz),h11=nodeH(ix,iz);
  return Math.max(h00,h10,h01,h11)-Math.min(h00,h10,h01,h11)>TERR_STEP*0.5;
}
// v73: максимальный уклон квартала (по узлам сетки): на крутых зданий не ставим
function cellGrade(ix,iz){
  const h00=nodeH(ix-1,iz-1),h10=nodeH(ix,iz-1),h01=nodeH(ix-1,iz),h11=nodeH(ix,iz);
  return Math.max(Math.abs(h10-h00),Math.abs(h11-h01),Math.abs(h01-h00),Math.abs(h11-h10))/CELL;
}
function groundY(x,z){return terrainH(x,z);}
// v70: уровень покрытия над рельефом — объекты ставятся на покрытие, а не в снег под ним
function surfOff(x,z){
  const bx=Math.round(x/CELL)*CELL,bz=Math.round(z/CELL)*CELL;
  const lat=Math.max(Math.abs(x-bx),Math.abs(z-bz));
  if(lat>=10&&lat<=14.1)return 0.19;      // тротуар и бордюр
  if(lat>14.1)return 0.06;                // проезжая часть
  const t=cellType(Math.round(x/CELL),Math.round(z/CELL));
  if(t==='plaza'||t==='grand'||t==='park'||t==='bigpark'||t==='bazaar')return 0.14;
  return 0.03;
}
// уровень под ногами пешехода/игрока
function walkSurfY(x,z){
  const s=navSurface(x,z);
  return terrainH(x,z)+(s===0?0.05:s===2?0.10:0.19);
}
// Цвет поверхности по высоте и крутизне: снег, трава в парках, камень на склонах,
// яркий снег на вершинах. Так горы читаются: светлые шапки, тёмные скалистые склоны.
function terrainColAt(x,z,h,slope){
  const g=hashN1(x*0.11+19.3,z*0.11+2.9,998);
  let r=0.86,gg=0.90,b=0.96;
  // v72: на склонах газонов и базарной земли нет — там снег и камень
  const t=cellSloped(Math.round(x/CELL),Math.round(z/CELL))?null:cellType(Math.round(x/CELL),Math.round(z/CELL));
  if(t==='park'||t==='bigpark'){const k=0.26+0.26*g;r=lerp(r,0.68,k);gg=lerp(gg,0.78,k);b=lerp(b,0.70,k);}
  else if(t==='bazaar'){r=lerp(r,0.58,0.5);gg=lerp(gg,0.53,0.5);b=lerp(b,0.46,0.5);}
  const rock=smooth01((slope-0.14)/0.26)*0.85;
  r=lerp(r,0.52,rock); gg=lerp(gg,0.49,rock); b=lerp(b,0.45,rock);
  const high=smooth01((h-9.0)/18.0);    // v107: подсвечиваем только верхние террасы, а не каждый подъём
  r=lerp(r,0.98,high); gg=lerp(gg,0.99,high); b=lerp(b,1.0,high);
  const f=0.93+0.14*hashN1(x*0.53+7.1,z*0.53+3.7,996);
  return [r*f,gg*f,b*f];
}
// Нормаль поверхности по градиенту высоты
function gNorm(x,z,out){
  const e=0.9;
  const dx=(terrainH(x+e,z)-terrainH(x-e,z))/(2*e);
  const dz=(terrainH(x,z+e)-terrainH(x,z-e))/(2*e);
  const l=Math.hypot(dx,1,dz)||1;
  out[0]=-dx/l; out[1]=1/l; out[2]=-dz/l;
  return Math.hypot(dx,dz);
}
function pushTriW(B,ax,ay,az,bx,by,bz,cx,cy,cz,cA,cB,cC){
  const ux=bx-ax,uy=by-ay,uz=bz-az,vx=cx-ax,vy=cy-ay,vz=cz-az;
  let nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx;
  const l=Math.hypot(nx,ny,nz)||1;nx/=l;ny/=l;nz/=l;
  if(ny<0){nx=-nx;ny=-ny;nz=-nz;}
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.BufferAttribute(new Float32Array([ax,ay,az,bx,by,bz,cx,cy,cz]),3));
  g.setAttribute('normal',new THREE.BufferAttribute(new Float32Array([nx,ny,nz,nx,ny,nz,nx,ny,nz]),3));
  g.setAttribute('color',new THREE.BufferAttribute(new Float32Array([cA[0],cA[1],cA[2],cB[0],cB[1],cB[2],cC[0],cC[1],cC[2]]),3));
  B.solid.push(g);
}
// Земля квартала: сетка по рельефу с цветом поверхности (снег/трава/камень).
// Ри сована на весь чанк — под дорогами и тротуарами, чтобы не было щелей.
function buildTerrainMesh(B,ox,oz){
  if(farMode){ // дальний слой: один усреднённый четырёхугольник
    let h=0;
    for(const c of[[-22,-22],[22,-22],[22,22],[-22,22]])h+=terrainH(ox+c[0],oz+c[1]);
    h/=4;
    push(B.solid,BOX,0xc8d4e8,ox,h-0.6,oz,0,CELL,1.2,CELL);
    return;
  }
  const N=26,S=CELL/N,nx=N+1;
  const H=new Float32Array(nx*nx);
  for(let iz=0;iz<=N;iz++)for(let ix=0;ix<=N;ix++)
    H[iz*nx+ix]=terrainH(ox-22+ix*S,oz-22+iz*S);
  const vn=nx*nx;
  const pos=new Float32Array(vn*3),nrm=new Float32Array(vn*3),col=new Float32Array(vn*3);
  const nn=[0,1,0];
  for(let iz=0;iz<=N;iz++)for(let ix=0;ix<=N;ix++){
    const i=iz*nx+ix,x=ox-22+ix*S,z=oz-22+iz*S,h=H[i];
    pos[i*3]=x;pos[i*3+1]=h;pos[i*3+2]=z;
    // нормаль по разностям той же сетки: точно и без четырёх лишних вызовов рельефа
    const hx1=H[iz*nx+Math.min(ix+1,N)],hx0=H[iz*nx+Math.max(ix-1,0)];
    const hz1=H[Math.min(iz+1,N)*nx+ix],hz0=H[Math.max(iz-1,0)*nx+ix];
    const ddx=(hx1-hx0)/((Math.min(ix+1,N)-Math.max(ix-1,0))*S);
    const ddz=(hz1-hz0)/((Math.min(iz+1,N)-Math.max(iz-1,0))*S);
    const ll=Math.hypot(ddx,1,ddz)||1;
    nn[0]=-ddx/ll;nn[1]=1/ll;nn[2]=-ddz/ll;
    const sl=Math.hypot(ddx,ddz);
    nrm[i*3]=nn[0];nrm[i*3+1]=nn[1];nrm[i*3+2]=nn[2];
    const c=terrainColAt(x,z,h,sl);
    col[i*3]=c[0];col[i*3+1]=c[1];col[i*3+2]=c[2];
  }
  const idx=new Uint32Array(N*N*6);
  let q=0;
  for(let iz=0;iz<N;iz++)for(let ix=0;ix<N;ix++){
    const a=iz*nx+ix,b=a+1,c=a+nx+1,d=a+nx;
    idx[q++]=a;idx[q++]=d;idx[q++]=c;
    idx[q++]=a;idx[q++]=c;idx[q++]=b;
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.BufferAttribute(pos,3));
  g.setAttribute('normal',new THREE.BufferAttribute(nrm,3));
  g.setAttribute('color',new THREE.BufferAttribute(col,3));
  g.setIndex(new THREE.BufferAttribute(idx,1));
  B.solid.push(g);
}
// Накладка на землю, повторяющая рельеф (плоская по локальной высоте y над землёй).
// y — высота над рельефом: дорога 0.06, тротуар 0.19, плиты площади 0.14 и т.д.
function gFlat(B,color,x,y,z,sx,sz,ry){
  if(farMode&&Math.max(sx||0,sz||0)<6)return;
  const step=2.2;
  const nx=Math.max(1,Math.ceil((sx||1)/step)),nz=Math.max(1,Math.ceil((sz||1)/step));
  const ca=Math.cos(ry||0),sa=Math.sin(ry||0);
  const col=new THREE.Color(color);col.multiplyScalar(1.04);
  const pos=[],nrm=[],cols=[],nn=[0,1,0];
  for(let iz=0;iz<=nz;iz++)for(let ix=0;ix<=nx;ix++){
    const u=-sx/2+sx*ix/nx,v=-sz/2+sz*iz/nz;
    const wx=x+u*ca+v*sa,wz=z-u*sa+v*ca;
    const h=terrainH(wx,wz)+y;
    pos.push(wx,h,wz);
    gNorm(wx,wz,nn);nrm.push(nn[0],nn[1],nn[2]);
    cols.push(col.r,col.g,col.b);
  }
  const idx=[];
  for(let iz=0;iz<nz;iz++)for(let ix=0;ix<nx;ix++){
    const a=iz*(nx+1)+ix,b=a+1,c=a+nx+2,d=a+nx+1;
    idx.push(a,d,c,a,c,b);
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute('normal',new THREE.Float32BufferAttribute(nrm,3));
  g.setAttribute('color',new THREE.Float32BufferAttribute(cols,3));
  g.setIndex(idx);
  B.solid.push(g);
}
// Текстурная накладка на землю по рельефу (дороги, тротуары, зебры)
function gTex(B,id,x,y,z,sx,sz,ry,ur,vr,wuv,tile){
  if(farMode&&Math.max(sx,sz)<6)return;
  if(!B.gtex[id])B.gtex[id]=[];
  const step=2.2;
  const nx=Math.max(1,Math.ceil(sx/step)),nz=Math.max(1,Math.ceil(sz/step));
  const ca=Math.cos(ry||0),sa=Math.sin(ry||0);
  const pos=[],uvs=[],nrm=[],nn=[0,1,0];
  for(let iz=0;iz<=nz;iz++)for(let ix=0;ix<=nx;ix++){
    const u=-sx/2+sx*ix/nx,v=-sz/2+sz*iz/nz;
    const wx=x+u*ca+v*sa,wz=z-u*sa+v*ca;
    pos.push(wx,terrainH(wx,wz)+y,wz);
    if(wuv)uvs.push(wx/(tile||1.0),wz/(tile||1.0));
    else uvs.push((ix/nx)*(ur||1),(iz/nz)*(vr||1));
    gNorm(wx,wz,nn);nrm.push(nn[0],nn[1],nn[2]);
  }
  const idx=[];
  for(let iz=0;iz<nz;iz++)for(let ix=0;ix<nx;ix++){
    const a=iz*(nx+1)+ix,b=a+1,c=a+nx+2,d=a+nx+1;
    idx.push(a,d,c,a,c,b);
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute('normal',new THREE.Float32BufferAttribute(nrm,3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));
  g.setIndex(idx);
  B.gtex[id].push(g);
}

// ── КАТОК ──
function iceRink(B,x,z,w,d,rng){
  const hw=w/2,hd=d/2,iy=0.19;
  push(B.solid,BOX,0x8ecfe8,x,0.165,z,0,w,0.06,d);
  { // v70: лёд остаётся ровным — под ним платформа до нижней точки рельефа
    let lo=1e9;
    for(const q of[[-1,-1],[1,-1],[1,1],[-1,1]]) lo=Math.min(lo,terrainH(x+q[0]*hw,z+q[1]*hd));
    const dep=Math.max(0.4,GY-lo+0.5);
    push(B.solid,BOX,0x7c8290,x,0.15-dep/2,z,0,w+0.5,dep+0.1,d+0.5);
  }
  for(let k=0;k<7;k++){
    const px=x-hw+1.1+((k+0.5)/7)*(w-2.2);
    pushFlat(B.solid,0xb9e7f7,px,0.202,z,0.45,d-1.6);
  }
  pushFlat(B.solid,0xd8f3ff,x,0.205,z,w-2.4,0.7);
  pushFlat(B.solid,0xa8d8ee,x,0.203,z,0.8,d-2.0);
  const bh=0.92,bt=0.18,wood=0x8a5a3c,wood2=0xa9744a;
  const wall=(cx,cz,sx,sz)=>{
    push(B.solid,BOX,wood,cx,iy+bh/2,cz,0,sx,bh,sz);
    push(B.solid,BOX,wood2,cx,iy+bh+0.04,cz,0,sx+0.06,0.08,sz+0.06);
    push(B.solid,BOX,SNOW_TOP,cx,iy+bh+0.12,cz,0,sx+0.1,0.06,sz+0.1);
    aabb(B,cx,cz,sx/2,sz/2);
  };
  wall(x,z-hd+bt/2,w,bt);
  wall(x-hw+bt/2,z,bt,d);
  wall(x+hw-bt/2,z,bt,d);
  const gw=hw-1.4;
  wall(x-1.4-gw/2,z+hd-bt/2,gw,bt);
  wall(x+1.4+gw/2,z+hd-bt/2,gw,bt);
  // столбики с огнями
  const post=(px,pz)=>{
    push(B.solid,CYL5,0x6a6a76,px,iy+bh+0.30,pz,0,0.11,0.62,0.11);
    pushNC(B.emi,SPH,WARM2,px,iy+bh+0.60,pz,0,0.09,0.09,0.09);
    pt(B,px,iy+bh+0.62,pz,WARM,1.9); pt(B,px,iy+bh+0.62,pz,WARM2,0.9);
  };
  const nx1=Math.max(2,Math.round(w/5.0)),nz1=Math.max(2,Math.round(d/5.0));
  for(let k=0;k<=nx1;k++){
    const px=x-hw+(k/nx1)*w;
    post(px,z+hd-bt*0.5);
    if(k>0&&k<nx1)post(px,z-hd+bt*0.5);
  }
  for(let k=1;k<nz1;k++){
    const pz=z-hd+(k/nz1)*d;
    post(x-hw+bt*0.5,pz); post(x+hw-bt*0.5,pz);
  }
  // гирлянда по бортам
  const gy=iy+bh+0.20;
  garland(B,x-hw,gy,z+hd,x+hw,gy,z+hd,0.18,0.9,rng,FEST);
  garland(B,x-hw,gy,z-hd,x+hw,gy,z-hd,0.18,0.9,rng,FEST);
  garland(B,x-hw,gy,z-hd,x-hw,gy,z+hd,0.18,0.9,rng,FEST);
  garland(B,x+hw,gy,z-hd,x+hw,gy,z+hd,0.18,0.9,rng,FEST);
  // прожекторы по углам
  for(const s1 of[-1,1])for(const s2 of[-1,1]){
    const px=x+s1*(hw+1.5),pz=z+s2*(hd+1.5);
    push(B.solid,CYL5,0x5a5a66,px,2.4,pz,0,0.10,4.8,0.10);
    pushNC(B.emi,BOX,0xfff0cc,px,4.78,pz,0,0.55,0.34,0.55);
    pt(B,px,4.78,pz,0xfff0cc,1.5); pt(B,px,4.78,pz,0xe8f2ff,2.6); // v75: прожектор катка — без гигантских пятен
    aabb(B,px,pz,0.3,0.3);
  }
  // сугробы по краям и лавочки у выхода
  for(let k=0;k<5;k++){
    const pz=z-hd+1.2+k*(d-2.4)/4;
    push(B.solid,SPH,SNOW_TOP,x-hw-0.86,0.34,pz,0,0.55,0.42,0.55);
    push(B.solid,SPH,SNOW_TOP,x+hw+0.86,0.34,pz,0,0.55,0.42,0.55);
    aabb(B,x-hw-0.86,pz,0.5,0.4); aabb(B,x+hw+0.86,pz,0.5,0.4); // v73: сугробы у катка — препятствие
  }
  for(let k=0;k<3;k++)bench(B,x-3+k*3,z+hd+2.5,Math.PI,rng);
  poolLight(B,x,z,Math.max(hw,hd)*1.15,0x2f4b63);
  anchor(B,x,4.7,z-hd); anchor(B,x,4.7,z+hd);
  regSpot(B,x,z,'rink',hw,hd);
  pt(B,x,iy+bh+0.4,z-hd,FEST[0],0.6);
}

// ── ЛЕДЯНАЯ ГОРКА ──
function pushQuadW(B,pa,pb,pc,pd,col){
  pushTriW(B,pa[0],pa[1],pa[2],pb[0],pb[1],pb[2],pc[0],pc[1],pc[2],col,col,col);
  pushTriW(B,pa[0],pa[1],pa[2],pc[0],pc[1],pc[2],pd[0],pd[1],pd[2],col,col,col);
}
function slideHill(B,x,z,ang,rng){
  const ca=Math.cos(ang||0),sa=Math.sin(ang||0);
  const W=(lx,ly,lz)=>[x+lx*ca-lz*sa,ly,z+lx*sa+lz*ca];
  const box=(lx0,ly0,lz0,lx1,ly1,lz1,col)=>{
    const mx=(lx0+lx1)/2,mz=(lz0+lz1)/2;
    push(B.solid,BOX,col,x+mx*ca-mz*sa,(ly0+ly1)/2,z+mx*sa+mz*ca,ang||0,lx1-lx0,ly1-ly0,lz1-lz0);
  };
  const yTop=3.25,zTop=-0.6,zBot=5.3,yBot=0.42;
  { // v70: основание горки — до нижней точки рельефа
    let lo=1e9;
    for(const q of[[-1,-1],[1,-1],[1,1],[-1,1]]) lo=Math.min(lo,terrainH(x+q[0]*3.6,z+q[1]*5.0));
    const dep=Math.max(0.4,GY-lo+0.5);
    push(B.solid,BOX,0x8f93a2,x,0.15-dep/2,z,ang||0,6.6,dep+0.1,9.4);
  }
  const yAt=t=>yTop+(yBot-yTop)*(t*t*0.3+t*0.7);
  const ice=0xa9d9ef,ice2=0xd2eefb,snow=SNOW_TOP,walk=0x8f93a2;
  // насыпь и верхняя площадка
  box(-3.1,0,-3.5,3.1,0.3,5.6,walk);
  box(-3.1,0.3,-3.5,3.1,0.42,5.6,snow);
  box(-2.4,yTop-0.32,-3.4,2.4,yTop,-0.4,walk);
  {const p=W(0,yTop+0.04,-1.9);pushFlat(B.solid,snow,p[0],p[1],p[2],4.8,3.0,ang||0);}
  // опоры и перекрытия
  for(const sx of[-2.1,2.1])for(const sz of[-3.1,-0.7]){
    const p=W(sx,0,sz);
    push(B.solid,CYL5,0x7a5a3c,p[0],0.42+(yTop-0.74)/2,p[2],0,0.16,yTop-0.74,0.16);
  }
  box(-2.5,0.95,-3.45,2.5,1.2,-0.3,0x6a4a30);
  box(-2.5,2.0,-3.45,2.5,2.25,-0.3,0x6a4a30);
  // шатёр наверху
  box(-2.7,yTop+2.05,-3.6,2.7,yTop+2.25,0.05,0x6a4a30);
  {const p=W(0,yTop+2.25+0.75,-1.78);
   push(B.solid,CONE6,snow,p[0],p[1],p[2],ang||0,3.25,1.5,3.25);}
  for(const sx of[-2.4,2.4])for(const sz of[-3.4,-0.2]){
    const p=W(sx,0,sz);
    push(B.solid,CYL5,0x5a5a66,p[0],yTop+1.02,p[2],0,0.09,2.05,0.09);
  }
  // жёлоб
  const chW=0.92,chX=-1.3,N=7;
  for(let k=0;k<N;k++){
    const t0=k/N,t1=(k+1)/N;
    const za=zTop+(zBot-zTop)*t0,zb=zTop+(zBot-zTop)*t1;
    const ya=yAt(t0),yb=yAt(t1);
    pushQuadW(B,W(chX-chW,ya,za),W(chX+chW,ya,za),W(chX+chW,yb,zb),W(chX-chW,yb,zb),k%2?ice:ice2);
    for(const sgn of[-1,1]){
      const sx=chX+sgn*chW;
      pushQuadW(B,W(sx,ya,za),W(sx,yb,zb),W(sx,yb+0.46,zb),W(sx,ya+0.46,za),snow);
    }
    if(k%3===0){
      const p=W(chX,yBot/2,za);
      push(B.solid,BOX,snow,p[0],Math.max(0.55,(ya-0.18)/2),p[2],ang||0,0.6,Math.max(0.5,ya-0.18),0.44);
    }
  }
  // ступени
  const stX=1.45,stW=1.35,nS=11;
  for(let k=0;k<nS;k++){
    const t=k/(nS-1);
    const zz=zBot-0.4+(zTop-0.2-(zBot-0.4))*t;
    const yy=0.42+(yTop-0.42)*t;
    box(stX,0.42,zz-0.34,stX+stW,yy+0.14,zz+0.34,k%2?walk:0x7f8392);
    const p=W(stX+stW/2,yy+0.15,zz);
    pushFlat(B.solid,snow,p[0],p[1],p[2],stW-0.08,0.62,ang||0);
  }
  // перила
  for(let k=0;k<=6;k++){
    const t=k/6;
    const zz=zBot-0.4+(zTop-0.2-(zBot-0.4))*t,yy=0.42+(yTop-0.42)*t;
    const p=W(stX+stW+0.07,yy+0.1,zz);
    push(B.solid,CYL5,0x5a5a66,p[0],p[1]+0.47,p[2],0,0.06,0.95,0.06);
  }
  pushQuadW(B,W(stX+stW+0.02,1.42,zBot-0.4),W(stX+stW+0.12,1.42,zBot-0.4),
              W(stX+stW+0.12,yTop+0.95,zTop-0.2),W(stX+stW+0.02,yTop+0.95,zTop-0.2),0x9a9aa6);
  // свет: гирлянды по краям жёлоба, огни на арке и под навесом
  for(let k=0;k<=9;k++){
    const t=k/9,zz=zTop+(zBot-zTop)*t,yy=yAt(t)+0.52;
    for(const sgn of[-1,1]){
      const p=W(chX+sgn*(chW+0.06),yy,zz);
      pt(B,p[0],p[1],p[2],FEST[k%FEST.length],0.45);
    }
  }
  for(const lx of[-2.45,2.45]){
    const p=W(lx,yTop+1.1,-1.8);
    pt(B,p[0],p[1],p[2],WARM,1.9); pt(B,p[0],p[1],p[2],0xffe9b0,0.95);
  }
  {const pa=W(-2.3,yTop+2.0,-1.8),pb=W(2.3,yTop+2.0,-1.8);
   garland(B,pa[0],pa[1],pa[2],pb[0],pb[1],pb[2],0.35,0.45,rng,FEST);
   const ps=W(0,yTop+0.6,-1.9); pt(B,ps[0],ps[1],ps[2],0xffe0a0,2.6);}
  // столкновения: корпус горки (rotate AABB)
  {const c=Math.abs(ca),s=Math.abs(sa);
   const ex=3.4*c+4.9*s,ez=3.4*s+4.9*c;
   aabb(B,x,z,ex,ez);}
  {const p=W(0,yTop+0.1,-1.9); anchor(B,p[0],p[1]+1.6,p[2]); regSpot(B,x,z,'slide',3.0,4.0);}
}

// ── ДЕТАЛИ МОНУМЕНТАЛЬНЫХ ЗДАНИЙ ──
function wreathAt(B,x,y,z,sgn,rng){
  for(let i=0;i<10;i++){
    const a=i/10*TAU;
    push(B.solid,SPH,0x2e6a3a,x+sgn*0.08,y+Math.sin(a)*0.52,z+Math.cos(a)*0.52,0,0.17,0.17,0.17);
  }
  for(let i=0;i<5;i++){
    const a=i/5*TAU+0.3;
    pt(B,x+sgn*0.22,y+Math.sin(a)*0.42,z+Math.cos(a)*0.42,pick(FEST,rng),0.3);
  }
  push(B.solid,BOX,0xc43a3a,x+sgn*0.16,y-0.64,z,0,0.28,0.3,0.16);
}
function grandDress(B,cx,cz,w,d,yTop,base,rng){
  const x0=cx-w/2,x1=cx+w/2,z0=cz-d/2,z1=cz+d/2;
  // рустованный первый этаж по всему периметру
  for(let y=base+1.0;y<Math.min(7.6,yTop-2.2);y+=0.74){
    push(B.solid,BOX,0xb8a986,cx,y,z0-0.05,0,w+0.14,0.075,0.12);
    push(B.solid,BOX,0xb8a986,cx,y,z1+0.05,0,w+0.14,0.075,0.12);
    push(B.solid,BOX,0xb8a986,x0-0.05,y,cz,0,0.12,0.075,d+0.14);
    push(B.solid,BOX,0xb8a986,x1+0.05,y,cz,0,0.12,0.075,d+0.14);
  }
  // венки и бра на боковых фасадах
  for(const sgn of[-1,1]){
    const xf=sgn<0?x0:x1;
    for(let z=z0+3.0;z<z1-2.2;z+=5.0){
      wreathAt(B,xf,4.6,z,sgn,rng);
      for(const yy of[yTop-2.3,yTop-5.1]){
        if(yy<base+2.8)continue;
        push(B.solid,BOX,0x2a2a34,xf+sgn*0.2,yy,z+2.5,0,0.22,0.34,0.44);
        pt(B,xf+sgn*0.44,yy+0.02,z+2.5,WARM,0.85);
        pt(B,xf+sgn*0.44,yy+0.02,z+2.5,WARM2,0.4);
      }
    }
  }
  // гирлянды по всему карнизу — с боков и сзади, не только спереди
  const gy=yTop+0.55;
  garland(B,x0-0.4,gy,z0-0.4,x0-0.4,gy,z1+0.4,0.35,0.9,rng,FEST,0.55);
  garland(B,x1+0.4,gy,z0-0.4,x1+0.4,gy,z1+0.4,0.35,0.9,rng,FEST,0.55);
  garland(B,x0-0.4,gy,z0-0.4,x1+0.4,gy,z0-0.4,0.35,0.9,rng,FEST,0.55);
  garland(B,x0-0.4,gy,z1+0.4,x1+0.4,gy,z1+0.4,0.35,0.9,rng,FEST,0.55);
  // балюстрада по краю аттика со снегом
  const bY=yTop+0.85,bz=z1-0.9;
  for(let x=x0+1.7;x<x1-1.4;x+=1.1) push(B.solid,BOX,0xd8ccaa,x,bY+0.3,bz,0,0.17,0.62,0.18);
  push(B.solid,BOX,0xd8ccaa,cx,bY+0.66,bz,0,w-2.7,0.14,0.26);
  push(B.solid,BOX,SNOW_TOP,cx,bY+0.76,bz,0,w-2.5,0.06,0.20);
  // v70: балюстрада аттика по всем четырём сторонам
  for(const zz of[z0+0.9]){
    for(let x=x0+1.7;x<x1-1.4;x+=1.1) push(B.solid,BOX,0xd8ccaa,x,bY+0.3,zz,0,0.17,0.62,0.18);
    push(B.solid,BOX,0xd8ccaa,cx,bY+0.66,zz,0,w-2.7,0.14,0.26);
    push(B.solid,BOX,SNOW_TOP,cx,bY+0.76,zz,0,w-2.5,0.06,0.20);
  }
  for(const xx of[x0+0.9,x1-0.9]){
    for(let z=z0+1.7;z<z1-1.4;z+=1.1) push(B.solid,BOX,0xd8ccaa,xx,bY+0.3,z,0,0.18,0.62,0.17);
    push(B.solid,BOX,0xd8ccaa,xx,bY+0.66,cz,0,0.26,0.14,d-2.7);
    push(B.solid,BOX,SNOW_TOP,xx,bY+0.76,cz,0,0.20,0.06,d-2.5);
  }
  // каменные вазы на углах аттика
  for(const vx of[x0+1.7,x1-1.7]){
    {
    push(B.solid,BOX,0xd8ccaa,vx,bY+0.12,bz,0,0.62,0.24,0.62);
    push(B.solid,CYL5,0xd8ccaa,vx,bY+0.5,bz,0,0.19,0.45,0.19);
    push(B.solid,SPH,0xd8ccaa,vx,bY+0.94,bz,0,0.29,0.29,0.29);
    push(B.solid,SPH,SNOW_TOP,vx,bY+1.2,bz,0,0.13,0.12,0.13);
    }
    push(B.solid,BOX,0xd8ccaa,vx,bY+0.12,z0+0.9,0,0.62,0.24,0.62);
    push(B.solid,CYL5,0xd8ccaa,vx,bY+0.5,z0+0.9,0,0.19,0.45,0.19);
    push(B.solid,SPH,0xd8ccaa,vx,bY+0.94,z0+0.9,0,0.29,0.29,0.29);
    push(B.solid,SPH,SNOW_TOP,vx,bY+1.2,z0+0.9,0,0.13,0.12,0.13);
  }
  // флаги на углах карниза
  for(const fx of[x0+0.8,x1-0.8]){
    push(B.solid,CYL5,0x8a8a96,fx,yTop+2.4,z1+0.5,0,0.07,3.8,0.07);
    push(B.solid,BOX,0xc43a3a,fx+0.80,yTop+3.85,z1+0.5,0,1.55,0.68,0.05);
    push(B.solid,BOX,0xd8b04a,fx+0.26,yTop+3.85,z1+0.5,0,0.42,0.68,0.06);
    pt(B,fx,yTop+4.55,z1+0.5,0xffe08a,0.5);
  }
  // v70: пилястры, зубцы, фризовые гирлянды и статуи — количество растёт с размером здания
  const pH=Math.min(yTop-base,16);
  const pil=(x,z,wx,wz)=>{
    push(B.solid,BOX,0xcfc2a0,x,base+pH/2,z,0,wx,pH,wz);
    push(B.solid,BOX,0xe6dcc0,x,base+pH+0.15,z,0,wx+0.24,0.3,wz+0.24);
    push(B.solid,BOX,SNOW_TOP,x,base+pH+0.34,z,0,wx+0.2,0.08,wz+0.2);
  };
  for(let x=x0+1.4;x<=x1-1.4;x+=3.0) pil(x,z1-0.12,0.55,0.7);
  for(const px of[x0+0.55,x1-0.55]) pil(px,z1-0.12,1.0,0.9);
  for(let z=z0+1.5;z<=z1-1.5;z+=3.2){ pil(x1-0.12,z,0.7,0.55); pil(x0+0.12,z,0.7,0.55); }
  for(let x=x0+0.9;x<x1-0.7;x+=0.95){
    push(B.solid,BOX,0xd8ccaa,x,yTop-0.08,z1+0.06,0,0.32,0.34,0.22);
    push(B.solid,BOX,0xd8ccaa,x,yTop-0.08,z0-0.06,0,0.32,0.34,0.22);
  }
  for(let z=z0+0.9;z<z1-0.7;z+=0.95){
    push(B.solid,BOX,0xd8ccaa,x1+0.06,yTop-0.08,z,0,0.22,0.34,0.32);
    push(B.solid,BOX,0xd8ccaa,x0-0.06,yTop-0.08,z,0,0.22,0.34,0.32);
  }
  const fg=yTop-0.55;
  garland(B,x0-0.5,fg,z0-0.5,x0-0.5,fg,z1+0.5,0.28,0.9,rng,FEST,0.55);
  garland(B,x1+0.5,fg,z0-0.5,x1+0.5,fg,z1+0.5,0.28,0.9,rng,FEST,0.55);
  // v70: ярусные пояса, ниши с окнами и гирлянды на всех фасадах
  {
    const H=yTop-base;
    for(const fr of[0.42,0.62,0.82]){
      const yy=base+H*fr;
      if(yy<base+2.5||yy>yTop-1.4) continue;
      push(B.solid,BOX,0xd8ccaa,cx,yy,z1+0.1,0,w+0.1,0.22,0.2);
      push(B.solid,BOX,0xd8ccaa,cx,yy,z0-0.1,0,w+0.1,0.22,0.2);
      push(B.solid,BOX,0xd8ccaa,x1+0.1,yy,cz,0,0.2,0.22,d+0.1);
      push(B.solid,BOX,0xd8ccaa,x0-0.1,yy,cz,0,0.2,0.22,d+0.1);
    }
    const wStep=2.6;
    for(let x=x0+2.0;x<x1-1.6;x+=wStep){
      for(let row=0;row<3;row++){
        const yy=base+H*(0.46+row*0.17);
        if(yy>yTop-1.9) continue;
        push(B.solid,BOX,0x2f3a4a,x,yy,z1+0.02,0,1.05,1.25,0.14);
        push(B.solid,BOX,0x2f3a4a,x,yy,z0-0.02,0,1.05,1.25,0.14);
        if(rng()<0.14) pt(B,x,yy,z1-0.02,WARM,0.45);
      }
    }
    for(let z=z0+2.0;z<z1-1.6;z+=wStep){
      for(let row=0;row<3;row++){
        const yy=base+H*(0.46+row*0.17);
        if(yy>yTop-1.9) continue;
        push(B.solid,BOX,0x2f3a4a,x1+0.02,yy,z,0,0.14,1.25,1.05);
        push(B.solid,BOX,0x2f3a4a,x0-0.02,yy,z,0,0.14,1.25,1.05);
      }
    }
    // v73: вместо двух плотных ярусов — один редкий, глухой (фасад больше не «залит светом»)
    {
      const yy=base+H*0.44;
      if(yy>=base+3.0&&yy<=yTop-2.0){
        garland(B,x0-0.55,yy,z0-0.55,x0-0.55,yy,z1+0.55,0.22,0.95,rng,FEST,0.5);
        garland(B,x1+0.55,yy,z0-0.55,x1+0.55,yy,z1+0.55,0.22,0.95,rng,FEST,0.5);
        garland(B,x0-0.55,yy,z1+0.55,x1+0.55,yy,z1+0.55,0.22,0.95,rng,FEST,0.5);
        garland(B,x0-0.55,yy,z0-0.55,x1+0.55,yy,z0-0.55,0.22,0.95,rng,FEST,0.5);
      }
    }
  }
  for(const sxp of[x0+2.8,x1-2.8,cx-w*0.17,cx+w*0.17]){
    const sz2=z1+1.7;
    push(B.solid,BOX,0xbfb294,sxp,base+0.55,sz2,0,1.0,1.1,1.0);
    push(B.solid,BOX,SNOW_TOP,sxp,base+1.12,sz2,0,1.05,0.08,1.05);
    push(B.solid,CYL6,0xe4d8b8,sxp,base+1.8,sz2,0,0.42,1.3,0.42);
    push(B.solid,SPH,0xe4d8b8,sxp,base+2.6,sz2,0,0.30,0.34,0.30);
    push(B.solid,SPH,SNOW_TOP,sxp,base+2.94,sz2,0,0.17,0.12,0.17);
    aabb(B,sxp,sz2,0.62,0.62);
    pt(B,sxp,base+2.94,sz2,0xffe6b0,0.5);
  }
}

// v94: расстояние от точки до ближайшей стены дома по направлению (dx,dz) — ворота ставятся
// ровно в просвете переулка. Мелкие препятствия (сугробы, тумбы) не учитываем.
function rayWall(B,x,z,dx,dz,maxD){
  let best=maxD;
  for(let i=0;i<B.aabbs.length;i++){
    const a=B.aabbs[i];
    if((a.x2-a.x1)*(a.z2-a.z1)<8)continue;
    let tmin=0,tmax=maxD,ok=true;
    for(let ax=0;ax<2;ax++){
      const p=ax?z:x,d=ax?dz:dx,lo=ax?a.z1:a.x1,hi=ax?a.z2:a.x2;
      if(Math.abs(d)<1e-9){if(p<lo||p>hi){ok=false;break;}}
      else{
        let t1=(lo-p)/d,t2=(hi-p)/d;
        if(t1>t2){const tt=t1;t1=t2;t2=tt;}
        tmin=Math.max(tmin,t1);tmax=Math.min(tmax,t2);
        if(tmin>tmax){ok=false;break;}
      }
    }
    if(ok&&tmin>=0&&tmin<best)best=tmin;
  }
  return best;
}
// ── КРИВЫЕ ПЕРЕУЛКИ ──
function buildAlley(B,ox,oz,rng){
  GFOLLOW=1;
  const hw=1.85;
  const through=rng()<0.62;
  let p0,p1,p2;
  if(through){
    p0=[ox+rand2(rng,-3.5,3.5),oz-10.6];
    p1=[ox+rand2(rng,-4.5,4.5),oz+rand2(rng,-2.5,2.5)];
    p2=[ox+rand2(rng,-3.5,3.5),oz+10.6];
  }else{
    p0=[ox+rand2(rng,-3.5,3.5),oz-10.6];
    p1=[ox+rand2(rng,2.0,6.0),oz+rand2(rng,1.0,6.0)];
    p2=[ox+10.6,oz+rand2(rng,-4,4)];
  }
  const P=t=>{const u=1-t;return[u*u*p0[0]+2*u*t*p1[0]+t*t*p2[0],u*u*p0[1]+2*u*t*p1[1]+t*t*p2[1]];};
  const SAMP=40,pts=[];
  for(let k=0;k<=SAMP;k++)pts.push(P(k/SAMP));
  const distTo=(px,pz)=>{
    let md=1e9;
    for(let k=0;k<SAMP;k++){
      const a=pts[k],b=pts[k+1];
      const vx=b[0]-a[0],vz=b[1]-a[1],wx=px-a[0],wz=pz-a[1];
      const l2=vx*vx+vz*vz||1;
      let t=(wx*vx+wz*vz)/l2;t=t<0?0:t>1?1:t;
      const dx=wx-vx*t,dz=wz-vz*t,dd=dx*dx+dz*dz;
      if(dd<md)md=dd;
    }
    return Math.sqrt(md);
  };
  const CS=1.4,N=14,f=(ix,iz)=>ix*N+iz;
  const free=new Uint8Array(N*N),used=new Uint8Array(N*N);
  for(let ix=0;ix<N;ix++)for(let iz=0;iz<N;iz++){
    const px=ox-9.8+(ix+0.5)*CS,pz=oz-9.8+(iz+0.5)*CS;
    free[f(ix,iz)]=distTo(px,pz)<hw+0.55?1:0;
  }
  const houses=[];
  for(let ix=0;ix<N;ix++)for(let iz=0;iz<N;iz++){
    if(used[f(ix,iz)]||free[f(ix,iz)])continue;
    let wN=1;
    while(ix+wN<N&&!used[f(ix+wN,iz)]&&!free[f(ix+wN,iz)])wN++;
    let hN=1,stop=false;
    while(iz+hN<N&&!stop){
      for(let k=0;k<wN;k++){const c=f(ix+k,iz+hN);if(used[c]||free[c]){stop=true;break;}}
      if(!stop)hN++;
    }
    for(let a2=0;a2<wN;a2++)for(let b2=0;b2<hN;b2++)used[f(ix+a2,iz+b2)]=1;
    const x0=ox-9.8+ix*CS,z0=oz-9.8+iz*CS;
    houses.push([x0,z0,Math.min(ox+9.8,x0+wN*CS),Math.min(oz+9.8,z0+hN*CS)]);
  }
  const parts=[];
  const cut=(rx0,rz0,rx1,rz1,dep)=>{
    const w=rx1-rx0,d=rz1-rz0;
    if(dep<2&&Math.max(w,d)>11.5&&Math.min(w,d)>6.5){
      if(w>=d){const m=(rx0+rx1)/2+rand2(rng,-1.6,1.6);cut(rx0,rz0,m,rz1,dep+1);cut(m,rz0,rx1,rz1,dep+1);}
      else{const m=(rz0+rz1)/2+rand2(rng,-1.6,1.6);cut(rx0,rz0,rx1,m,dep+1);cut(rx0,m,rx1,rz1,dep+1);}
      return;
    }
    parts.push([rx0,rz0,rx1,rz1]);
  };
  for(const h of houses)cut(h[0]+0.32,h[1]+0.32,h[2]-0.32,h[3]-0.32,0);
  for(const q of parts){
    const w=q[2]-q[0],d=q[3]-q[1];
    if(w<3.2||d<3.2)continue;
    const fl=3+Math.floor(rng()*5)+(rng()<0.22?3:0);
    building(B,(q[0]+q[2])/2,(q[1]+q[3])/2,w,d,fl,rng,true);
  }
  // убранство переулка: гирлянды поперёк, бра на стенах, сугробы
  let acc=0;
  for(let k=1;k<=SAMP;k++){
    const a=pts[k-1],b=pts[k];
    const dl=Math.hypot(b[0]-a[0],b[1]-a[1])||1;
    acc+=dl;
    if(acc<3.3)continue;
    acc=0;
    const nx=-(b[1]-a[1])/dl,nz=(b[0]-a[0])/dl;
    const qx=nx*(hw+0.22),qz=nz*(hw+0.22);
    const y=4.7+0.5*Math.sin(k*1.35);
    garland(B,b[0]-qx,y,b[1]-qz,b[0]+qx,y,b[1]+qz,0.52,0.6,rng,FEST);
    if((CFG.lightN|0)>=6&&k%6===0){ // v105: бра в кривых переулках — редко и только при высоком «Динамические света»
      pt(B,b[0]+qx,3.5,b[1]+qz,WARM,1.4); pt(B,b[0]-qx,3.5,b[1]-qz,WARM,1.4);
    }
    if(k%4===0){
      withGround(b[0]+qx*0.8,b[1]+qz*0.8,()=>{
        push(B.solid,SPH,SNOW_TOP,b[0]+qx*0.8,0.36,b[1]+qz*0.8,0,0.52,0.42,0.52);
        aabb(B,b[0]+qx*0.8,b[1]+qz*0.8,0.5,0.42);   // v73: сугроб в переулке — препятствие
      });
    }
  }
  // арки из гирляндных столбов на входах
  for(const t of[0.04,0.96]){
    const a=P(t),b=P(t+(t<0.5?0.04:-0.04));
    const dx=b[0]-a[0],dz=b[1]-a[1],dl=Math.hypot(dx,dz)||1;
    const nx=-dz/dl,nz=dx/dl;
    const ry=Math.atan2(-nz,nx);
    // v94: раньше центр ворот сдвигали на hw-0.2 = 1.65 м в сторону, и один столб всегда
    // оказывался в стене соседнего дома. Теперь ворота меряются по просвету между стенами.
    const L=rayWall(B,a[0],a[1],-nx,-nz,4.5), R=rayWall(B,a[0],a[1],nx,nz,4.5);
    const half=clamp(Math.min(L,R)-0.30,1.05,2.2);
    const off=clamp((R-L)/2,-0.28,0.28);
    archway(B,a[0]+nx*off,a[1]+nz*off,ry,rng,half);
  }
  regSpot(B,p1[0],p1[1],'alley',hw,hw);
}

// ── АРТ-ОБЪЕКТЫ НА ПЛОЩАДЯХ И В ПАРКАХ ──
function spotFree(B,x,z,r){
  for(let i=0;i<B.aabbs.length;i++){
    const a=B.aabbs[i];
    if(x>a.x1-r&&x<a.x2+r&&z>a.z1-r&&z<a.z2+r)return false;
  }
  return true;
}
function artObject(B,x,z,rng){
  const k=Math.floor(rng()*3);
  push(B.solid,CYL6,0x8a8a96,x,0.35,z,0,1.0,0.7,1.0);
  push(B.solid,BOX,SNOW_TOP,x,0.73,z,0,0.92,0.06,0.92);
  if(k===0){ // ёлочный шар на постаменте
    push(B.solid,SPH,pick([0xc43a3a,0x2e6ac4,0xd4c04a,0x8a3ac4],rng),x,1.35,z,0,0.62,0.62,0.62);
    push(B.solid,BOX,0xd8b04a,x,1.94,z,0,0.2,0.22,0.2);
    pt(B,x,1.5,z,0xffe8b0,1.7);
  }else if(k===1){ // ледяная скульптура
    push(B.solid,CONE6,0xa9d9ef,x,1.55,z,rng()*TAU,0.55,1.9,0.55);
    push(B.solid,SPH,0xd2eefb,x,2.65,z,0,0.36,0.36,0.36);
    pt(B,x,1.7,z,0x9adcff,2.2);
  }else{ // горка подарков
    for(let i=0;i<5;i++){
      const s=0.32+rng()*0.2;
      push(B.solid,BOX,pick([0xc43a3a,0x2e6ac4,0xd4c04a,0x2e7a4a],rng),
        x+rand2(rng,-0.45,0.45),0.95+i*0.2,z+rand2(rng,-0.4,0.4),rng(),s*2,s*1.8,s*2);
    }
    pt(B,x,1.75,z,0xffd86a,1.5);
  }
  aabb(B,x,z,0.9,0.9);
  regSpot(B,x,z,'art',1.0,1.0);
}

// ═══════════════════ BUILDING PARTS ═══════════════════
function pushE(list,geo,color,x,y,z,ex,ey,ez,sx,sy,sz){
  if(farMode){
    const c6=color>>>0;
    if(farB&&(((c6>>16)&255)+((c6>>8)&255)+(c6&255))>240)
      pt(farB,x,y,z,color,Math.max(sx||1,sy||1)*1.3);
    return;
  }
  const g=geo.clone();
  _q.setFromEuler(new THREE.Euler(ex||0,ey||0,ez||0));
  _m4.compose(new THREE.Vector3(x,y+GY,z),_q,_s3.set(sx===undefined?1:sx,sy===undefined?1:sy,sz===undefined?1:sz));
  g.applyMatrix4(_m4);
  const col=new THREE.Color(color);
  const n=g.attributes.normal, arr=new Float32Array(n.count*3);
  for(let i=0;i<n.count;i++){
    const ny=n.getY(i); let f=ny>0.5?1.12:(ny<-0.5?0.94:1.02);
    arr[i*3]=col.r*f; arr[i*3+1]=col.g*f; arr[i*3+2]=col.b*f;
  }
  g.setAttribute('color',new THREE.BufferAttribute(arr,3));
  list.push(g);
  return g;
}
const WINDOW_LIT=[0xffe2ae,0xffd894,0xfff0c8,0xcfe2ff,0xffd8d0];
const SHOP_LIT=[0xffe2ae,0xffd894,0xfff0c8,0xcfe2ff,0xffe9c0];

// ═══ ФАСАДНЫЕ ТЕКСТУРЫ: окна выпечены в текстуру вместо сотен боксов ═══
// Тайл = 4 окна × 2 этажа (8.4 × 6.0 м), 8 вариантов (цвет стены + рисунок засветки).
// Корпус дома = ОДИН бокс с текстурой (было: стена + до ~120 боксов окон = ~2900 вершин;
// стало: 24 вершины + emissive-карта для засветки). Здания одного варианта сливаются в 1 меш на чанк.
const FACADE_TILE_W=8.4, FACADE_TILE_H=6.0, FACADE_TILE_G=3.0; // тайл окон 4×2 этажа; цоколь 8.4×3
// 8 вариантов оконных тайлов + к каждому глухая стеновая текстура для цоколя витринных домов
// (цоколь — ОТДЕЛЬНЫЙ бокс, иначе «глухой ряд» в повторяющемся тайле давал бы окна через этаж)
const FACADE_VARIANTS=(()=>{
  const litCols=WINDOW_LIT;
  const out=[];
  for(let v=0;v<8;v++){
    const rng=mulberry32(7717+v*131);
    const wall=pick(WALL_COLORS,rng);
    const cv=document.createElement('canvas');cv.width=256;cv.height=192;
    const cx2=cv.getContext('2d');
    const le=document.createElement('canvas');le.width=256;le.height=192;
    const ex2=le.getContext('2d');
    // глухая стена (цоколь витринных домов), тайл 8.4×3.0
    const cw=document.createElement('canvas');cw.width=256;cw.height=96;
    const wx2=cw.getContext('2d');
    const wh='#'+wall.toString(16).padStart(6,'0');
    wx2.fillStyle=wh;wx2.fillRect(0,0,256,96);
    wx2.fillStyle='rgba(0,0,0,0.16)';wx2.fillRect(0,80,256,16);   // тёмный плинтус
    wx2.fillStyle='rgba(0,0,0,0.08)';wx2.fillRect(0,0,256,10);    // лёгкая тень сверху
    cx2.fillStyle=wh;cx2.fillRect(0,0,256,192);
    // лёгкая тень под каждым этажом
    cx2.fillStyle='rgba(0,0,0,0.10)';
    for(let r=0;r<2;r++)cx2.fillRect(0,r*96+88,256,8);
    ex2.fillStyle='#000';ex2.fillRect(0,0,256,192);
    for(let r=0;r<2;r++)for(let c=0;c<4;c++){
      const x0=c*64,y0=r*96;
      const lit=rng()<0.74;
      cx2.fillStyle='#2a2420';cx2.fillRect(x0+8,y0+29,48,39);                    // рама
      cx2.fillStyle=lit?'#4a3a22':'#151b28';cx2.fillRect(x0+11,y0+32,42,33);     // стекло
      cx2.fillStyle='#2a2420';cx2.fillRect(x0+30,y0+32,4,33);cx2.fillRect(x0+11,y0+46,42,3); // переплёт
      if(lit){
        const wc=pick(litCols,rng);
        ex2.fillStyle='#'+wc.toString(16).padStart(6,'0');
        ex2.fillRect(x0+11,y0+32,42,33);
        ex2.fillStyle='rgba(255,255,255,0.35)';
        ex2.fillRect(x0+11,y0+32,42,10);                                         // блик сверху
      }
    }
    const mk=cnv=>{const t=new THREE.CanvasTexture(cnv);t.wrapS=t.wrapT=THREE.RepeatWrapping;t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=4;return t;};
    out.push({map:mk(cv),lit:mk(le),wall:mk(cw)});
  }
  return out;
})();
const FACADE_MATS=FACADE_VARIANTS.map(v=>new THREE.MeshLambertMaterial({map:v.map,emissive:0xffffff,emissiveMap:v.lit,emissiveIntensity:1.05}));
const FACADE_WALL_MATS=FACADE_VARIANTS.map(v=>new THREE.MeshLambertMaterial({map:v.wall}));
// Текстурированный корпус дома (только ближний слой; UV масштабируем по граням под реальные размеры)
function pushFacadeBox(B,v,list,cx,cy,cz,w,h,d,tileH){
  if(!list[v])list[v]=[];
  const g=BOX.clone();
  const uv=g.attributes.uv;
  const su=[d/FACADE_TILE_W,d/FACADE_TILE_W,0.002,0.002,w/FACADE_TILE_W,w/FACADE_TILE_W];
  const sv=[h/tileH,h/tileH,0.002,0.002,h/tileH,h/tileH];
  for(let f=0;f<6;f++)for(let k=0;k<4;k++){
    const i=f*4+k;
    uv.setXY(i,uv.getX(i)*su[f],uv.getY(i)*sv[f]);
  }
  _m4.compose(new THREE.Vector3(cx,cy+GY,cz),YQ,_s3.set(w,h,d));
  g.applyMatrix4(_m4);
  list[v].push(g);
}
// Корпус дома: обычный — один бокс с окнами; витринный — цоколь (глухая стена) + этажи с окнами,
// иначе «глухой ряд» в повторяющемся тайле 4×2 давал бы окна через этаж
function pushFacade(B,v,cx,cz,w,h,d,shops){
  if(shops){
    const h1=3, h2=h-h1;
    pushFacadeBox(B,v,B.wtex,cx,h1/2,cz,w,h1,d,FACADE_TILE_G);      // цоколь 0..3 — глухая стена
    pushFacadeBox(B,v,B.fac,cx,h1+h2/2,cz,w,h2,d,FACADE_TILE_H);    // этажи 3..H — окна
  } else {
    pushFacadeBox(B,v,B.fac,cx,h/2,cz,w,h,d,FACADE_TILE_H);
  }
}
// v94: навес не должен влезать в соседний дом и в другой навес. В переулках дома стоят
// стеной (зазор между блоками бывает 0.64 м), а навес выходит из стены на 1.17 м — он протыкал
// стену соседа. Габариты навесов проверяются один раз после постройки чанка.
function pruneAwnings(B){
  if(!B.awn||!B.awn.length)return;
  const kept=[];
  for(let n=0;n<B.awn.length;n++){
    const a=B.awn[n];
    let bad=false;
    for(let i=0;i<B.foot.length;i++){
      if(i===a.own)continue;
      const f=B.foot[i];
      if(a.x1<f.x2-0.02&&a.x2>f.x1+0.02&&a.z1<f.z2-0.02&&a.z2>f.z1+0.02){bad=true;break;}
    }
    if(!bad)for(let i=0;i<kept.length;i++){
      const k=kept[i];
      if(a.x1<k.x2-0.02&&a.x2>k.x1+0.02&&a.z1<k.z2-0.02&&a.z2>k.z1+0.02){bad=true;break;}
    }
    if(bad){const i=B.solid.indexOf(a.g);if(i>=0)B.solid.splice(i,1);}
    else kept.push(a);
  }
}
// Один многоэтажный дом с витринами, окнами и гирляндами
function building(B,cx,cz,w,d,fl,rng,shops,noAwn){
  const col=pick(WALL_COLORS,rng), FH=3.0, H=fl*FH;
  const own=B.foot.length;                                  // v94: габарит дома в плане
  B.foot.push({x1:cx-w/2,z1:cz-d/2,x2:cx+w/2,z2:cz+d/2});
  const fv=B.facVar[Math.floor(rng()*B.facVar.length)]; // v40: 1 из 2 вариантов чанка (см. buildChunk)
  if(farMode)push(B.solid,BOX,col,cx,H/2,cz,0,w,H,d); // дальний слой — простой крашеный бокс, как раньше
  else pushFacade(B,fv,cx,cz,w,H,d,shops);            // ближний слой — текстурированный корпус (цоколь отдельно у витринных)
  push(B.solid,BOX,col,cx,H+0.18,cz,0,w+0.5,0.5,d+0.5);
  push(B.solid,BOX,SNOW_TOP,cx,H+0.48,cz,0,w+0.3,0.14,d+0.3);
  if(rng()<0.4) push(B.solid,BOX,0x5a4a44,cx+w*0.2,H+0.9,cz-d*0.15,0,0.9,1.6,0.9);
  // гирлянда по краю крыши
  const hy=H+0.75;
  garland(B,cx-w/2,hy,cz-d/2,cx+w/2,hy,cz-d/2,0.15,0.85,rng,FEST);
  garland(B,cx-w/2,hy,cz+d/2,cx+w/2,hy,cz+d/2,0.15,0.85,rng,FEST);
  garland(B,cx-w/2,hy,cz-d/2,cx-w/2,hy,cz+d/2,0.15,0.85,rng,FEST);
  garland(B,cx+w/2,hy,cz-d/2,cx+w/2,hy,cz+d/2,0.15,0.85,rng,FEST);
  // окна по этажам — сама геометрия выпечена в фасадную текстуру (см. FACADE_VARIANTS);
  // остаются только редкие glow-точки (искра) и якоря динамических света
  const faces=[[w,'z',d],[w,'z',-d],[d,'x',w],[d,'x',-w]];
  for(let f=1;f<fl;f++){
    const wy=f*FH+1.9;
    for(let i=0;i<4;i++){
      const [len,ax,off]=faces[i];
      const cols=clamp(Math.floor((len-1.6)/2.1),2,6);
      for(let c=0;c<cols;c++){
        const t=(c+0.5)/cols-0.5;
        const px=ax==='z'?cx+t*len:cx+off/2+Math.sign(off)*0.035;
        const pz=ax==='z'?cz+off/2+Math.sign(off)*0.035:cz+t*len;
        if(rng()<0.12) pt(B,px,wy,pz+(ax==='z'?Math.sign(off)*0.15:0),WARM,1.45);
      }
      if(litE(rng)) anchor(B,ax==='z'?cx:cx+off/2,wy,ax==='z'?cz+off/2:cz);
    }
  }
  // первый этаж: витрины с "отражениями" и навесами
  if(shops){
    for(let i=0;i<4;i++){
      const [len,ax,off]=faces[i];
      const n=clamp(Math.floor(len/3.4),2,5);
      for(let c=0;c<n;c++){
        const t=(c+0.5)/n-0.5;
        const px=ax==='z'?cx+t*len:cx+off/2+Math.sign(off)*0.04;
        const pz=ax==='z'?cz+off/2+Math.sign(off)*0.04:cz+t*len;
        const scol=pick(SHOP_LIT,rng);
        // v94: витрина 0.25…2.65 — целиком ниже навеса. Раньше стекло было 0.2…2.8, а передняя
        // кромка наклонного навеса опускалась до 2.67, и стекло торчало над козырьком.
        if(ax==='z') push(B.emi,BOX,scol,px,1.45,pz,0,2.5,2.4,0.05);
        else push(B.emi,BOX,scol,px,1.45,pz,0,0.05,2.4,2.5);
        // блик-отражение на стекле
        if(ax==='z') push(B.emi,BOX,0xfff8e6,px+rand(-0.8,0.8),1.45,pz+0.03,0,0.22,2.4,0.02);
        else push(B.emi,BOX,0xfff8e6,px+0.03,1.45,pz+rand(-0.8,0.8),0,0.02,2.4,0.22);
        // навес 2.725…3.175 — выше стекла, ниже вывески и окон 2-го этажа (с 3.87)
        const ac=pick(AWNING,rng), sg=Math.sign(off), TR=0.30;
        let ag=null;
        if(!noAwn){ // v95: у домов в застроенных полосах навесов нет — переулок всего 3.6 м
          if(ax==='z') ag=pushE(B.solid,BOX,ac,px,2.95,pz+sg*0.55,sg*TR,0,0,2.6,0.1,1.2);
          else ag=pushE(B.solid,BOX,ac,px+sg*0.55,2.95,pz,0,0,-sg*TR,1.2,0.1,2.6);
        }
        if(ag&&B.awn){ // v94: габарит навеса в плане — по нему потом выкидываем упёршиеся навесы
          const RE=1.18, HW=1.30;
          B.awn.push(ax==='z'
            ?{g:ag,own,x1:px-HW,x2:px+HW,z1:Math.min(pz-0.06,pz+sg*RE),z2:Math.max(pz+0.06,pz+sg*RE)}
            :{g:ag,own,x1:Math.min(px-0.06,px+sg*RE),x2:Math.max(px+0.06,px+sg*RE),z1:pz-HW,z2:pz+HW});
        }
        // вывеска
        const sc=pick([0xff6a5a,0x5ad0ff,0xffd25a,0x7aff9a,0xff8ae0],rng);
        // плашка-вывеска в полосе между навесом (3.175) и окнами 2-го этажа (3.87)
        if(ax==='z') push(B.emi,BOX,sc,px,3.45,pz+Math.sign(off)*0.05,0,2.3,0.5,0.1);
        else push(B.emi,BOX,sc,px+Math.sign(off)*0.05,3.45,pz,0,0.1,0.5,2.3);
        pt(B,px,3.45,pz+(ax==='z'?Math.sign(off)*0.25:0),sc,1.5);
        anchor(B,px,2.2,pz);
      }
    }
  }
  { // v70: фундамент до самой низкой точки под домом — на склоне не остаётся щели
    let lo=1e9;
    for(const q of[[-1,-1],[1,-1],[1,1],[-1,1]]) lo=Math.min(lo,terrainH(cx+q[0]*w/2,cz+q[1]*d/2));
    const dep=Math.max(0.6,GY-lo+0.8);
    push(B.solid,BOX,0x8a8072,cx,0.35-dep/2,cz,0,w+0.4,dep+0.7,d+0.4);
  }
  aabb(B,cx,cz,w/2+0.1,d/2+0.1);
}
function litE(rng){return rng()<0.5;}
function nutcracker(B,x,z,rng){
  push(B.solid,CYL6,0xc43030,x,0.8,z,0,0.3,1.6,0.3);
  push(B.solid,SPH,0xf0c8a0,x,1.85,z,0,0.22,0.22,0.22);
  push(B.solid,CYL5,0x20202c,x,2.15,z,0,0.24,0.28,0.24);
  push(B.solid,SPH,0xf0f0f0,x,1.72,z+0.1,0,0.14,0.18,0.1);
  pt(B,x,1.85,z+0.2,WARM,0.7);
  aabb(B,x,z,0.35,0.35);
}
function fountain(B,x,z,rng){
  push(B.solid,CYL6,0x8a8a96,x,0.4,z,0,2.4,0.8,2.4);
  push(B.solid,CYL6,0x9ab0d0,x,0.82,z,0,2.0,0.1,2.0);
  push(B.solid,CONE6,0xcfe0f4,x,1.4,z,0,1.2,1.4,1.2);
  pt(B,x,1.8,z,0xaee2ff,1.6);
  aabb(B,x,z,2.4,2.4);
  // v85: точка интереса стояла в центре чаши, то есть внутри её же зоны столкновения —
  // пешеходы упирались в фонтан и «застревали». Теперь места с двух сторон от чаши.
  regSpot(B,x,z+3.0,'fountain',0.7,0.7);
}
// Треугольная призма (фронтон)
const TRI=(()=>{const g=new THREE.CylinderGeometry(1,1,1,3);g.rotateZ(Math.PI/2);g.rotateX(-Math.PI/2);return g;})();
// Монументальное здание (для гранд-площади), фасад смотрит на +z
// ═══════════ МОНУМЕНТАЛЬНЫЕ ЗДАНИЯ (v59) ═══════════
// Реестр GRAND_TYPES: 10 типов, обращение по id/name. Тип здания детерминирован
// по ячейке (rng2(ix,iz,сид)), поэтому каждое здание одного типа всегда стоит
// на своём месте при любом перестроении чанка. Оформление — в стиле бывшего
// монументального здания: камень, колонны, светящиеся арки-окна, снежные карнизы,
// купола, гирлянды, баннеры с именем. Столкновения: каждый корпус — отдельный
// aabb (дворы/проходы остаются проходимыми), во дворах regSpot для пешеходов
// и ёлки (firTree сам ставит свой aabb и регистрируется в B.trees).
// ── общие детали фасадов ──
function gBase(B,cx,cz,w,d){ // цоколь со ступенью по периметру
  push(B.solid,BOX,0xb0a488,cx,0.5,cz,0,w,1.0,d);
  push(B.solid,BOX,0xbfb294,cx,1.35,cz,0,w-1.4,0.7,d-1.4);
}
function gCornice(B,cx,cz,w,d,y){push(B.solid,BOX,0xcabf9e,cx,y,cz,0,w+0.6,0.6,d+0.6);}
function gSnowCornice(B,cx,cz,w,d,y){push(B.solid,BOX,SNOW_TOP,cx,y+0.45,cz,0,w+0.8,0.25,d+0.8);}
function gWinZ(B,cx,y,z,n,step,w,h){for(let i=0;i<n;i++)push(B.emi,BOX,0xffe2ae,cx-(n-1)/2*step+i*step,y,z,0,w,h,0.06);}
function gWinX(B,cx,y,cz,n,step,w,h){for(let i=0;i<n;i++)push(B.emi,BOX,0xffd9a8,cx,y,cz-(n-1)/2*step+i*step,0,0.06,h,w);}
function gColsRow(B,x0,x1,y,h,z,n){for(let i=0;i<n;i++)push(B.solid,CYL6,0xe4d8b8,x0+(x1-x0)*i/(n-1),y,z,0,0.45,h,0.45);}
function gDome(B,cx,y,cz,r,col){
  push(B.solid,SPH,col,cx,y,cz,0,r,r*0.85,r);
  push(B.solid,CYL5,0xd8ccaa,cx,y+r*0.8,cz,0,0.16,r*0.6,0.16);
  push(B.solid,SPH,0xffd86a,cx,y+r*0.8+r*0.6,cz,0,0.38,0.38,0.38);
  pt(B,cx,y+r*0.8+r*0.6,cz,0xffd86a,1.25);
}
function gFlag(B,x,y,z,rng){ // флагшток с рождественским флагом
  push(B.solid,CYL5,0x8a8a96,x,y+1.3,z,0,0.06,2.6,0.06);
  push(B.solid,BOX,pick([0xc43a3a,0x2e7a4a],rng),x+0.55,y+2.2,z,0,1.1,0.6,0.05);
  pt(B,x,y+2.7,z,0xffe08a,0.32);
}
function gBanner(B,cx,y,cz,name,bg){ // баннер с именем здания (кэш текстур)
  addBanner(B,cx,y,cz,0,Math.max(6,name.length*1.15),1.5,name,bg,'#ffe2ae');
  pt(B,cx,y+1.25,cz,0xffd86a,1.6);
}
// v60: ёлка на территории здания не должна входить в корпус (aabbs уже зарегистрированы
// строителем до gYard). Если крона (cr) задевает aabb — отодвигаем от стены, иначе не сажаем.
function gYardTree(B,x,z,rng){
  const s=rand2(rng,0.9,1.3),cr=1.55*s+0.4;
  for(let att=0;att<3;att++){
    let bd=1e9,bi=-1;
    for(let i=0;i<B.aabbs.length;i++){
      const a=B.aabbs[i];
      const dx=Math.max(a.x1-x,0,x-a.x2),dz=Math.max(a.z1-z,0,z-a.z2);
      const d=Math.hypot(dx,dz);
      if(d<bd){bd=d;bi=i;}
    }
    if(bd>=cr)break;
    const a=B.aabbs[bi];
    const ax=clamp(x,a.x1,a.x2),az=clamp(z,a.z1,a.z2);
    let nx=x-ax,nz=z-az,L=Math.hypot(nx,nz);
    if(L<0.01){nx=x-(a.x1+a.x2)/2;nz=z-(a.z1+a.z2)/2;L=Math.hypot(nx,nz);}
    if(L<0.01)break;
    const need=cr-bd+0.1;
    x+=nx/L*Math.min(need,2.0);z+=nz/L*Math.min(need,2.0);
  }
  for(let i=0;i<B.aabbs.length;i++){
    const a=B.aabbs[i];
    const dx=Math.max(a.x1-x,0,x-a.x2),dz=Math.max(a.z1-z,0,z-a.z2);
    if(Math.hypot(dx,dz)<cr)return;
  }
  firTree(B,x,z,s,rng,true);
}
function gYard(B,cx,cz,rng,trees,spots){ // территория здания: ёлки + точки пешеходов
  for(const [tx,tz] of trees) gYardTree(B,cx+tx,cz+tz,rng);
  for(const [sx,sz] of spots) regSpot(B,cx+sx,cz+sz,'yard',1.2,1.2);
}
// v61: указатель монументального здания — золотой столб света от крыши в небо со «звездой»
// на вершине. Точки идут в отдельный список (bk) и рендерятся материалом MAT_BEACON
// без depth-теста и тумана — столб виден сквозь дома и издалека, здание легко найти.
function beacon(B,x,topY,z,col){ // v75: звезда-маяк как раньше (видна сквозь дома)
  const H=topY+2.2+GY;
  let c=COLC(col); B.bk.push(x,H,z); B.bkc.push(c.r,c.g,c.b); B.bks.push(2.6);   // звезда
  c=COLC(col); B.bk.push(x,H+0.9,z); B.bkc.push(c.r,c.g,c.b); B.bks.push(1.4);    // гало
  for(let i=0;i<4;i++){
    const a=i/4*TAU+0.4;
    c=COLC(col); B.bk.push(x+Math.cos(a)*1.1,H+0.35,z+Math.sin(a)*1.1);
    B.bkc.push(c.r,c.g,c.b); B.bks.push(0.8);
  }
}
// v60: вход здания — лесенка к цоколю + площадка (верх цоколя); mode: 1=полный (дверь,
// рама, козырёк, фонарики, гирлянда), 2=дверь без козырька (колоннада/купол над входом),
// 0=только лесенка (арки входа уже есть)
function gSteps(B,cx,fz,w,top){
  push(B.solid,BOX,0xbfb294,cx,top*0.25,fz+1.05,0,w+2.4,top*0.5,1.0);
  push(B.solid,BOX,0xb5a988,cx,top*0.375,fz+0.5,0,w+1.8,top*0.75,1.0);
}
function gEntrance(B,cx,fz,wallZ,baseY,w,dx,mode,rng,cw){   // v84: cw — ширина козырька (по умолчанию w+2.6)
  gSteps(B,cx,fz,w,baseY);
  if(mode===0)return;
  const dxp=cx+dx;
  push(B.solid,BOX,0x6a3a2a,dxp,baseY+1.4,wallZ+0.05,0,w,2.8,0.1); // дверное полотно
  push(B.emi,BOX,0xffd9a8,dxp,baseY+3.05,wallZ+0.04,0,w*0.7,0.35,0.06); // фрамуга
  push(B.solid,BOX,0x8a7a5a,dxp-(w/2+0.2),baseY+1.6,wallZ+0.06,0,0.3,3.2,0.14);
  push(B.solid,BOX,0x8a7a5a,dxp+(w/2+0.2),baseY+1.6,wallZ+0.06,0,0.3,3.2,0.14);
  push(B.solid,BOX,0x8a7a5a,dxp,baseY+3.3,wallZ+0.06,0,w+1.0,0.35,0.16);
  pt(B,dxp-1.4,baseY+2.6,wallZ+0.3,0xffd9a8,0.30); pt(B,dxp+1.4,baseY+2.6,wallZ+0.3,0xffd9a8,0.30);
  if(mode!==1)return;
  const cy=baseY+3.55;   // v89: козырёк опущен под первый ряд окон 2-го этажа (раньше срезал их нижний край)
  // v84: у библиотеки козырёк должен пройти между колоннами, поэтому его ширину можно задать
  const cwid=cw||(w+2.6), cpx=cwid/2-0.30;
  push(B.solid,BOX,0xcabf9e,dxp,cy,wallZ+0.65,0,cwid,0.18,1.7); // козырёк
  push(B.solid,BOX,SNOW_TOP,dxp,cy+0.17,wallZ+0.65,0,cwid+0.2,0.16,1.9);
  push(B.solid,CYL5,0x8a8a96,dxp-cpx,cy/2,wallZ+1.35,0,0.07,cy,0.07);
  push(B.solid,CYL5,0x8a8a96,dxp+cpx,cy/2,wallZ+1.35,0,0.07,cy,0.07);
  aabb(B,dxp-cpx,wallZ+1.35,0.24,0.24);   // v66: трубы — препятствие
  aabb(B,dxp+cpx,wallZ+1.35,0.24,0.24);
  garland(B,dxp-cpx,cy-0.25,wallZ+1.35,dxp+cpx,cy-0.25,wallZ+1.35,0.15,0.5,rng,FEST);
}
// ── 1. МУЗЕЙ ── бывшее монументальное здание (оформление не тронуто)
function bMuseum(B,cx,cz,rng){
  push(B.solid,BOX,0xb0a488,cx,0.5,cz,0,19,1.0,13);
  push(B.solid,BOX,0xbfb294,cx,1.3,cz,0,17,0.8,11.5);
  push(B.solid,BOX,0xd2c4a0,cx,5.6,cz,0,15,7.6,9.5);
  for(const px of[-7.2,-2.4,2.4,7.2]){
    push(B.solid,BOX,0xb8a986,px,5.4,cz+4.83,0,0.6,7.0,0.4);
    push(B.solid,BOX,0xb8a986,px,5.4,cz-4.83,0,0.6,7.0,0.4);
  }
  for(const pz of[-3,0,3]){
    push(B.solid,BOX,0xb8a986,cx+7.43,5.4,cz+pz,0,0.4,7.0,0.6);
    push(B.solid,BOX,0xb8a986,cx-7.43,5.4,cz+pz,0,0.4,7.0,0.6);
  }
  for(let i=0;i<7;i++){
    const px=cx-7.5+i*2.5;
    push(B.solid,CYL6,0xe4d8b8,px,5.0,cz+5.1,0,0.5,6.8,0.5);
  }
  push(B.solid,BOX,0xcabf9e,cx,9.9,cz,0,16,1.3,10.5);
  // v67: фронтон убран
  push(B.solid,SPH,GCUR,cx,13.2,cz,0,3.6,3.6,3.6); // v65: верх в цвет звезды
  push(B.solid,CYL5,0xd8ccaa,cx,15.2,cz,0,0.3,2.4,0.3);
  push(B.solid,SPH,GCUR,cx,16.9,cz,0,0.5,0.5,0.5);
  pt(B,cx,16.9,cz,GCUR,1.6);
  for(let i=0;i<7;i++){
    const px=cx-6.75+i*2.25;
    push(B.emi,BOX,0xffe2ae,px,4.8,cz+4.78,0,1.0,2.4,0.06);
    push(B.emi,BOX,0xffd9a8,px,4.8,cz-4.78,0,1.0,2.4,0.06);
  }
  for(const pz of[-3,0,3]){
    push(B.emi,BOX,0xffd9a8,cx+7.53,4.8,cz+pz,0,0.06,2.4,1.0);
    push(B.emi,BOX,0xffd9a8,cx-7.53,4.8,cz+pz,0,0.06,2.4,1.0);
  }
  for(const fx of[-7,7]){
    push(B.solid,CYL5,0x8a8a96,cx+fx,11.6,cz+4.6,0,0.06,2.6,0.06);
    push(B.solid,BOX,0xc43a3a,cx+fx+0.55,12.5,cz+4.6,0,1.1,0.6,0.05);
    pt(B,cx+fx,12.9,cz+4.6,0xffe08a,1.0);
  }
  garland(B,cx-7.5,10.7,cz+5.35,cx+7.5,10.7,cz+5.35,0.3,0.7,rng,FEST);
  garland(B,cx-8.5,1.9,cz+6.6,cx+8.5,1.9,cz+6.6,0.2,0.7,rng,FEST);
  anchor(B,cx,6,cz+6);
  aabb(B,cx,cz,9.5,6.75);
  // v89: таблички с надписями убраны (старый строитель музея, в игре не используется)
  // v59: передняя территория музея — ёлки и пешеходы (как у остальных grand-зданий)
  gYard(B,cx,cz,rng,[[-8.2,8.2],[8.2,8.2]],[[0,8.4],[-4.2,9.2],[4.2,9.2]]);
  gEntrance(B,cx,cz+6.5,cz+4.78,1.3,1.0,1.25,2,rng); // v60: вход музея между колоннами
}
// ── 2. ТЕАТР ── широкие кулисы, полукруглый портик, огни рампы
function bTheater(B,cx,cz,rng){
  gBase(B,cx,cz-1,20,11);
  push(B.solid,BOX,0xd2c4a0,cx,4.35,cz-1,0,19,6,10);
  gCornice(B,cx,cz-1,19,10,7.7);
  gSnowCornice(B,cx,cz-1,19,10,7.7);
  for(let i=0;i<7;i++){ // полукруглый портик (дуга к улице)
    const a=-1.22+i*(2.44/6);
    // v62: колонны от земли (низ на y=0) — раньше низ был на 1.4 и колонны висели в воздухе
    push(B.solid,CYL6,0xe4d8b8,cx+Math.sin(a)*4.6,4.5,cz+3.5+Math.cos(a)*4.6,0,0.45,9.0,0.45);
  }
  push(B.solid,BOX,0xbfb294,cx,7.55,cz+3.5,0,12.5,0.7,1.0); // антаблемент над портиком
  // v65: таблички с названиями убраны
  gWinZ(B,cx,4.4,cz-6.05,5,2.6,1.2,2.4);
  gWinX(B,cx+9.55,4.4,cz-1,3,2.2,1.2,2.4); gWinX(B,cx-9.55,4.4,cz-1,3,2.2,1.2,2.4);
  for(let i=0;i<9;i++){ // огни рампы по дуге
    const a=-1.15+i*(2.3/8);
    pt(B,cx+Math.sin(a)*5.5,1.7,cz+3.5+Math.cos(a)*5.5,pick(FEST,rng),0.42);
  }
  garland(B,cx-4.0,8.2,cz+7.2,cx,8.6,cz+8.2,0.12,0.5,rng,FEST);
  garland(B,cx,8.6,cz+8.2,cx+4.0,8.2,cz+7.2,0.12,0.5,rng,FEST);
  gFlag(B,cx-9.8,8.0,cz+3.8,rng); gFlag(B,cx+9.8,8.0,cz+3.8,rng);
  anchor(B,cx,6,cz+4);
  aabb(B,cx,cz-1,9.7,5.7);
  gYard(B,cx,cz,rng,[[-7.6,7.4],[7.6,7.4]],[[0,8.2],[-4,9.2],[4,9.2]]);
  gEntrance(B,cx,cz+4.5,cz+4.02,1.35,2.6,0.7,1,rng); // v60: вход театра
}
// ── 3. ХРАМ ── неф с апсидой, звонница с золотым куполом и крестом
function bChurch(B,cx,cz,rng){
  gBase(B,cx,cz-1,10,16);
  push(B.solid,BOX,0xd8cdb0,cx,1.35+3.5,cz-1,0,9,7,15);
  // v68: вместо балки-конька (висела между фронтонами) — двускатная крыша над нефом
  push(B.solid,TRI,0x8a8478,cx,9.25,cz-1,Math.PI/2,15.4,1.8,6.12); // v68: крыша, основание на y=8.35 (верх нефа), свес ±0.8 по X, ±0.2 по Z
  push(B.solid,BOX,SNOW_TOP,cx,11.12,cz-1,0,0.6,0.22,15.5); // v68: снег на коньке крыши (apex y=11.05)
  // v64: апсида — гладкая, на своём цоколе (в v63 висела над землёй вне цоколя корпуса)
  gBase(B,cx,cz-11.0,7,7);
  push(B.solid,CYL20,0xcfc3a2,cx,1.35+2.5,cz-11.0,0,2.8,5,2.8);
  push(B.solid,SPH,0x8a8478,cx,5.1,cz-11.0,0,2.8,1.8,2.8);
  gWinZ(B,cx,5.2,cz+6.55,2,4.6,1.0,2.8); // v66: окна шире от двери (±2.3, рама ±1.25)
  gWinX(B,cx+4.55,5.2,cz-3.4,3,2.8,1.0,2.8); gWinX(B,cx-4.55,5.2,cz-3.4,3,2.8,1.0,2.8); // v66: ровный ряд, сдвинут от звонницы
  // звонница (v64: свой цоколь — раньше низ на 0.85 парил над землёй вне цоколя корпуса)
  gBase(B,cx+5.9,cz+4,5.5,5.5);
  push(B.solid,BOX,0xcfc3a2,cx+5.9,1.35+5.5,cz+4,0,4,11,4);
  gCornice(B,cx+5.9,cz+4,4,4,7.35);
  push(B.emi,BOX,0xffd9a8,cx+5.9,6.2,cz+6.05,0,1.4,1.8,0.06); // арка звона
  gDome(B,cx+5.9,9.6,cz+4,2.0,GCUR); // v65: верх в цвет звезды
  push(B.solid,BOX,GCUR,cx+5.9,13.6,cz+4,0,0.12,1.3,0.12);
  push(B.solid,BOX,GCUR,cx+5.9,13.9,cz+4,0,0.6,0.12,0.12);
  pt(B,cx+5.9,13.9,cz+4,GCUR,1.0);
  garland(B,cx-4.6,2.2,cz+7.6,cx+4.6,2.2,cz+7.6,0.2,0.6,rng,FEST);
  anchor(B,cx,6,cz+4);
  aabb(B,cx,cz-1,4.6,8.1); aabb(B,cx+5.9,cz+4,2.9,2.9); aabb(B,cx,cz-11.0,3.6,3.6);
  gYard(B,cx,cz,rng,[[-6.4,7.6],[6.0,7.9]],[[-2.6,8.4],[2.8,8.4],[0.2,6.8]]);
  gEntrance(B,cx,cz+7.0,cz+6.53,1.35,1.8,0,1,rng); // v60: вход храма
}
// ── 4. ВОКЗАЛ ── стеклянная крыша-арка, башня с часами
function bStation(B,cx,cz,rng){
  gBase(B,cx,cz-2,17,12);
  push(B.solid,BOX,0xd2c4a0,cx,1.35+3.4,cz-2,0,16,6.8,11);
  gCornice(B,cx,cz-2,16,11,8.3);
  for(let i=0;i<3;i++){ // стеклянная арка крыши (ступенчатая)
    push(B.emi,BOX,0xbfe4ff,cx,9.1+i*0.55,cz-2,0,13-i*4.4,0.5,10.6-i*1.4);
    push(B.solid,BOX,SNOW_TOP,cx,9.42+i*0.55,cz-2,0,13.4-i*4.4,0.22,11-i*1.4);
  }
  for(const fx of[-6.4,0,6.4]){ // арки входов
    push(B.solid,BOX,0xbfb294,cx+fx-1.5,3.1,cz+3.6,0,1.2,3.6,0.8);
    push(B.solid,BOX,0xbfb294,cx+fx+1.5,3.1,cz+3.6,0,1.2,3.6,0.8);
    push(B.solid,BOX,0xbfb294,cx+fx,5.2,cz+3.6,0,4.2,0.9,0.8);
    push(B.emi,BOX,0xffe2ae,cx+fx,3.2,cz+3.98,0,1.7,2.6,0.06);
  }
  // башня с часами
  push(B.solid,BOX,0xcabf9e,cx,1.35+5.6,cz-6.2,0,5,11.2,5);
  gCornice(B,cx,cz-6.2,5,5,7.5);
  push(B.emi,CIRC,0xffe9b0,cx,9.6,cz-3.63,0,1.5,1.5,1); // циферблат
  push(B.emi,CIRC,0xffe9b0,cx,9.6,cz-8.77,Math.PI,1.5,1.5,1);
  gDome(B,cx,10.6,cz-6.2,2.3,GCUR); // v65
  gWinX(B,cx+8.05,4.6,cz-2,2,2.6,1.2,2.4); gWinX(B,cx-8.05,4.6,cz-2,2,2.6,1.2,2.4);
  garland(B,cx-8.2,8.9,cz+4.4,cx+8.2,8.9,cz+4.4,0.25,0.7,rng,FEST);
  anchor(B,cx,6,cz+4);
  aabb(B,cx,cz-2,8.1,6.1); aabb(B,cx,cz-6.2,2.6,2.6);
  gYard(B,cx,cz,rng,[[-7.4,7.6],[7.4,7.6]],[[0,8.6],[-4.4,9.6],[4.4,9.6]]);
  gEntrance(B,cx,cz+4.0,cz+3.62,1.35,2.2,0,0,rng); // v60: лесенка к центральному арке-входу
}
// ── 5. РАТУША ── П-образная: задний корпус + два крыла, башня, двор внутри
function bTownhall(B,cx,cz,rng){
  // задний корпус
  gBase(B,cx,cz-5.5,20,6);
  push(B.solid,BOX,0xd2c4a0,cx,1.35+3.1,cz-5.5,0,19,6.2,5);
  gCornice(B,cx,cz-5.5,19,5,7.6); gSnowCornice(B,cx,cz-5.5,19,5,7.6);
  gWinZ(B,cx,4.2,cz-2.95,6,2.6,1.1,2.2);
  // башня по центру заднего корпуса
  push(B.solid,BOX,0xcabf9e,cx,1.35+6.4,cz-5.5,0,5.4,12.8,5.4);
  gCornice(B,cx,cz-5.5,5.4,5.4,8.3);
  push(B.emi,CIRC,0xffe9b0,cx,10.6,cz-2.72,0,1.3,1.3,1);
  gDome(B,cx,11.2,cz-5.5,2.2,GCUR); // v65
  // боковые крылья (П открыта к улице)
  for(const qx of[-1,1]){
    gBase(B,cx+qx*7.2,cz+0.5,6,12);
    push(B.solid,BOX,0xd2c4a0,cx+qx*7.2,1.35+2.9,cz+0.5,0,5,5.8,11);
    gCornice(B,cx+qx*7.2,cz+0.5,5,11,7.2); gSnowCornice(B,cx+qx*7.2,cz+0.5,5,11,7.2);
    gWinZ(B,cx+qx*7.2,4.2,cz+6.05,2,3.4,1.1,2.2); // v60: окна по бокам от двери
    if(qx===1)gEntrance(B,cx+7.2,cz+6.5,cz+6.08,1.35,1.8,0,1,rng); // v60: вход ратуши (правое крыло)
    gWinX(B,cx+qx*9.75,4.2,cz+0.5,3,2.6,1.1,2.2);
  }
  // двор внутри П: ёлки, фонарики-точки, места пешеходов
  garland(B,cx-6.8,7.0,cz+0.5,cx,7.6,cz+0.5,0.15,0.6,rng,FEST);
  garland(B,cx,7.6,cz+0.5,cx+6.8,7.0,cz+0.5,0.15,0.6,rng,FEST);
  for(let i=0;i<4;i++){const a=i/4*TAU+0.8;pt(B,cx+Math.cos(a)*2.2,2.2,cz+0.5+Math.sin(a)*2.6,pick(FEST,rng),0.5);}
  anchor(B,cx,6,cz-2);
  aabb(B,cx,cz-5.5,10,3.1); aabb(B,cx-7.2,cz+0.5,3.1,6.1); aabb(B,cx+7.2,cz+0.5,3.1,6.1);
  gYard(B,cx,cz,rng,[[0,2.6]],[[-2.8,1.4],[2.8,1.4],[0,5.2],[-2.8,5.2],[2.8,5.2]]);
}
// ── 6. УНИВЕРСИТЕТ ── Г-образный корпус с ротондой
function bUniversity(B,cx,cz,rng){
  gBase(B,cx,cz-5,16,6);
  push(B.solid,BOX,0xd2c4a0,cx,1.35+3.3,cz-5,0,15,6.6,5);
  gCornice(B,cx,cz-5,15,5,7.9); gSnowCornice(B,cx,cz-5,15,5,7.9);
  gWinZ(B,cx,4.4,cz-2.45,5,2.4,1.1,2.3);
  gWinZ(B,cx,4.4,cz-7.55,5,2.4,1.1,2.3);
  // правое крыло
  gBase(B,cx+5,cz+1.5,6,14);
  push(B.solid,BOX,0xd2c4a0,cx+5,1.35+3.3,cz+1.5,0,5,6.6,13);
  gCornice(B,cx+5,cz+1.5,5,13,7.9); gSnowCornice(B,cx+5,cz+1.5,5,13,7.9);
  gWinX(B,cx+7.55,4.4,cz+1.5,3,2.8,1.1,2.3);
  gEntrance(B,cx+5,cz+8.5,cz+8.03,1.35,1.8,0,1,rng); // v60: вход университета (фасад крыла)
  // ротонда слева-спереди
  // v63: ротонда стоит на своём цоколе (раньше цилиндр с y=1.35 висел над грунтом)
  gBase(B,cx-6,cz+2,9,9);
  push(B.solid,CYL6,0xd8cdb0,cx-6,1.35+4,cz+2,0,4,8,4);
  gCornice(B,cx-6,cz+2,8,8,9.35);
  gColsRow(B,cx-8.6,cx-3.4,5.65,7.9,cz+5.4,5); // v63: колонны низом на цоколе (верх 1.7)
  gDome(B,cx-6,9.9,cz+2,2.6,GCUR); // v65
  gFlag(B,cx+7.6,7.9,cz+7.6,rng);
  anchor(B,cx,6,cz);
  aabb(B,cx,cz-5,8.1,3.1); aabb(B,cx+5,cz+1.5,3.1,7.1); aabb(B,cx-6,cz+2,4.6,4.6);
  gYard(B,cx,cz,rng,[[-1.4,6.6]],[[1.6,6.8],[-2.2,3.4],[2.4,3.0],[0.2,8.8]]);
}
// ── 7. ДВОРЕЦ ── самое большое: U-образный корпус во всю ячейку, купол, фонтан
function bPalace(B,cx,cz,rng){
  // задний корпус во всю ширину (до тротуаров)
  gBase(B,cx,cz-5.5,22,5.5);
  push(B.solid,BOX,0xd2c4a0,cx,1.35+3.9,cz-5.5,0,21,7.8,4.5);
  gCornice(B,cx,cz-5.5,21,4.5,9.1); gSnowCornice(B,cx,cz-5.5,21,4.5,9.1);
  gWinZ(B,cx,4.8,cz-2.7,7,2.4,1.1,2.5);
  // центральный купол
  push(B.solid,BOX,0xcabf9e,cx,1.35+5.4,cz-5.5,0,7,10.8,6.5);
  gCornice(B,cx,cz-5.5,7,6.5,9.6);
  gDome(B,cx,12.2,cz-5.5,3.2,GCUR); // v65
  // длинные боковые крылья
  for(const qx of[-1,1]){
    gBase(B,cx+qx*7.6,cz+1.5,7,14);
    push(B.solid,BOX,0xd2c4a0,cx+qx*7.6,1.35+3.4,cz+1.5,0,6,6.8,13);
    gCornice(B,cx+qx*7.6,cz+1.5,6,13,8.1); gSnowCornice(B,cx+qx*7.6,cz+1.5,6,13,8.1);
    gWinX(B,cx+qx*10.65,4.6,cz+1.5,3,3.0,1.1,2.4);
    gWinZ(B,cx+qx*7.6,4.6,cz+8.05,2,2.4,1.1,2.4);
    gFlag(B,cx+qx*10.4,8.4,cz+7.2,rng);
  }
  // парадный двор: фонтан, ёлки, гирлянда между крыльями
  fountain(B,cx,cz+1.5,rng);
  garland(B,cx-9.9,8.6,cz+3.4,cx-9.9,8.6,cz+8.2,0.2,0.7,rng,FEST);
  garland(B,cx+9.9,8.6,cz+3.4,cx+9.9,8.6,cz+8.2,0.2,0.7,rng,FEST);
  anchor(B,cx,6,cz);
  aabb(B,cx,cz-5.5,11,2.9); aabb(B,cx-7.6,cz+1.5,3.6,7.1); aabb(B,cx+7.6,cz+1.5,3.6,7.1);
  gYard(B,cx,cz,rng,[[-3.8,5.8],[3.8,5.8]],[[0,5.9],[-4.6,2.9],[4.6,2.9]]);
  gEntrance(B,cx,cz-2.25,cz-2.22,1.35,2.6,0,1,rng); // v60: парадный вход дворца (со стороны двора)
}
// ── 8. БИБЛИОТЕКА ── кубический корпус с колоннадой и золотым куполом
function bLibrary(B,cx,cz,rng){
  gBase(B,cx,cz-2,13,13);
  push(B.solid,BOX,0xd8cdb0,cx,1.35+4,cz-2,0,12,8,12);
  gCornice(B,cx,cz-2,12,12,9.5); gSnowCornice(B,cx,cz-2,12,12,9.5);
  gColsRow(B,cx-4.6,cx+4.6,5.55,7.7,cz+3.6,6); // v63: колонны низом на цоколе (был зазор 0.3м)
  push(B.solid,BOX,0xbfb294,cx,9.6,cz+3.6,0,11,0.8,0.9);
  gWinX(B,cx+6.05,4.6,cz-2,3,2.6,1.1,2.4); gWinX(B,cx-6.05,4.6,cz-2,3,2.6,1.1,2.4);
  gWinZ(B,cx,4.6,cz-8.05,4,2.2,1.1,2.4);
  gDome(B,cx,10.4,cz-2,2.5,GCUR); // v65
  // v64: гирлянда двумя сегментами — не перекрывает дверь (дверь cx+1.84±0.5)
  garland(B,cx-5.4,2.3,cz+5.4,cx+0.6,2.3,cz+5.4,0.2,0.6,rng,FEST);
  garland(B,cx+3.1,2.3,cz+5.4,cx+5.4,2.3,cz+5.4,0.2,0.6,rng,FEST);
  anchor(B,cx,6,cz+2);
  aabb(B,cx,cz-2,6.6,6.6);
  gYard(B,cx,cz,rng,[[-6.6,6.8],[6.6,6.8]],[[0,7.6],[-4,8.8],[4,8.8]]);
  gEntrance(B,cx,cz+4.5,cz+4.03,1.35,1.0,1.84,2,rng); // v60: вход библиотеки между колоннами
}
// ── 9. ЦИРК ── круглый корпус с куполом и флагом
function bCircus(B,cx,cz,rng){
  gBase(B,cx,cz-1,14.4,14.4);
  push(B.solid,CYL6,0xd2b98a,cx,1.35+3.2,cz-1,0,6.8,6.4,6.8);
  push(B.solid,CONE6,GCUR,cx,9.4,cz-1,0,7.4,3.4,7.4); // v65: купол в цвет звезды
  push(B.solid,CONE6,SNOW_TOP,cx,10.6,cz-1,0,4.4,1.6,4.4);
  push(B.solid,CYL5,0xd8ccaa,cx,11.6,cz-1,0,0.14,1.4,0.14);
  push(B.solid,BOX,GCUR,cx+0.5,12.1,cz-1,0,1.0,0.55,0.05);
  pt(B,cx,12.4,cz-1,GCUR,1.0);
  for(let i=0;i<10;i++){ // v64: окна прижаты к грани; v65: сдвиг на полшага — окно не на двери
    const a=(i+0.5)/10*TAU;
    let d=a%(TAU/6); if(d<0)d+=TAU/6; d=Math.abs(d-TAU/12); // угол до центра грани
    const R=6.8*Math.cos(Math.PI/6)/Math.cos(d)+0.03;
    push(B.emi,BOX,0xffe2ae,cx+Math.sin(a)*R,4.6,cz-1+Math.cos(a)*R,a,1.0,2.2,0.5);
  }
  // v62: гирлянда-КОЛЬЦО по дуге окружности (раньше 4 хорды давали «квадрат» с углами)
  {
    const n=Math.max(24,Math.round(TAU*7.3/0.55));
    for(let i=0;i<n;i++){
      const a=i/n*TAU;
      pt(B,cx+Math.sin(a)*7.3,7.6+Math.sin(i*1.7)*0.07,cz-1+Math.cos(a)*7.3,pick(FEST,rng),0.3);
      if(rng()<0.18) pt(B,cx+Math.sin(a)*7.3,7.68+Math.sin(i*1.7)*0.07,cz-1+Math.cos(a)*7.3,WARM,0.45);
    }
  }
  anchor(B,cx,6,cz+2);
  aabb(B,cx,cz-1,7.1,7.1);
  gYard(B,cx,cz,rng,[[-8.6,6.4],[8.6,6.4]],[[0,8.8],[-6.4,8.0],[6.4,8.0]]);
  gEntrance(B,cx,cz+6.2,cz+5.83,1.35,1.8,0,1,rng); // v60: вход цирка
}
// ── 10. ПАССАЖ ── длинная галерея со стеклянными сводами и витринами
function bGallery(B,cx,cz,rng){
  gBase(B,cx,cz-2,22,8);
  push(B.solid,BOX,0xd2c4a0,cx,1.35+2.6,cz-2,0,21,5.2,7);
  gCornice(B,cx,cz-2,21,7,6.9);
  for(let i=0;i<3;i++){ // стеклянные своды-ступени
    push(B.emi,BOX,0xbfe4ff,cx,7.2+i*0.5,cz-2,0,19-i*6.2,0.45,6.6-i*1.2);
    push(B.solid,BOX,SNOW_TOP,cx,7.5+i*0.5,cz-2,0,19.4-i*6.2,0.2,7-i*1.2);
  }
  for(const fx of[-8.4,0,8.4]){ // входы-арки
    push(B.solid,BOX,0xbfb294,cx+fx-1.3,2.7,cz+1.6,0,1.1,2.8,0.7);
    push(B.solid,BOX,0xbfb294,cx+fx+1.3,2.7,cz+1.6,0,1.1,2.8,0.7);
    push(B.emi,BOX,0xffe2ae,cx+fx,2.6,cz+1.98,0,1.5,2.2,0.06);
  }
  for(let i=0;i<7;i++){ // витрины
    const px=cx-9+i*3;
    if(Math.abs(px-(cx-8.4))<1.8||Math.abs(px-cx)<1.8||Math.abs(px-(cx+8.4))<1.8)continue;
    push(B.emi,BOX,0xffd9a8,px,2.9,cz+1.55,0,2.0,2.0,0.06);
  }
  garland(B,cx-10.2,7.4,cz+2.4,cx+10.2,7.4,cz+2.4,0.3,0.7,rng,FEST);
  // v62: флаги стоят на карнизе (верх 7.2), а не висели в воздухе сбоку от стены
  for(const fx of[-10.2,10.2]) gFlag(B,cx+fx,7.2,cz-2,rng);
  anchor(B,cx,5,cz+2);
  aabb(B,cx,cz-2,11,4.1);
  gYard(B,cx,cz,rng,[[-8.4,7.0],[8.4,7.0]],[[-4.4,8.4],[0,9.0],[4.4,8.4],[-8.8,8.8],[8.8,8.8]]);
  gEntrance(B,cx,cz+2.0,cz+1.52,1.35,2.2,0,0,rng); // v60: лесенка к центральной арке пассажа
}
// ═══════════════════════════════════════════════════════════════════
// v74: МОНУМЕНТАЛЬНЫЕ ЗДАНИЯ ПЕРЕРИСОВАНЫ И СТАЛИ В ЧЕТЫРЕ РАЗА КРУПНЕЕ
// (по высоте — около 50–60 м, детализация выросла пропорционально:
//  полные сетки окон по всем фасадам, ярусные пояса, пилястры,
//  балюстрады, статуи, гирлянды по периметру, купола и шпили).
// ═══════════════════════════════════════════════════════════════════
const M_FH=3.25;                    // высота этажа
function mBox(B,list,col,x,y,z,sx,sy,sz,ry){push(list,BOX,col,x,y,z,ry||0,sx,sy,sz);}
function mPlinth(B,cx,cz,w,d,dy){
  // v85: dy — микро-сдвиг по высоте для соседних цоколей одного здания:
  // без него совпадающие верхние плоскости двух плит мерцают (z-fighting).
  const o=dy||0;
  mBox(B,B.solid,0x938773,cx,0.70+o,cz,w+2.0,1.40,d+2.0);
  mBox(B,B.solid,0xb5a98f,cx,1.55+o,cz,w+1.0,0.50,d+1.0);
}
function mCornice(B,cx,cz,w,d,y,snow){
  mBox(B,B.solid,0xcabf9e,cx,y,cz,w+0.72,0.70,d+0.72);
  mBox(B,B.solid,0xe2d8bc,cx,y+0.42,cz,w+0.92,0.18,d+0.92);
  if(snow!==false)mBox(B,B.solid,SNOW_TOP,cx,y+0.56,cz,w+0.96,0.10,d+0.96);
}
function mWinZ(B,x,y,z,sgn,lit,rng,o){
  const lw=o.lw||1.30, lh=o.lh||2.00;
  mBox(B,B.solid,0x8c8272,x,y,z+sgn*0.02,lw+0.30,lh+0.34,0.12);
  if(rng()<0.17) mBox(B,B.emi,lit,x,y,z+sgn*0.07,lw,lh,0.06);
  else mBox(B,B.solid,0x243040,x,y,z+sgn*0.07,lw,lh,0.06);
  if(!o.noSill)mBox(B,B.solid,0xd8ccaa,x,y-lh/2-0.14,z+sgn*0.10,lw+0.52,0.16,0.24);   // v93: подоконник можно не ставить (театр)
  mBox(B,B.solid,0xcabf9e,x,y+lh/2+0.20,z+sgn*0.08,lw+0.34,0.16,0.20);
}
function mWinX(B,x,y,z,sgn,lit,rng,o){
  const lw=o.lw||1.30, lh=o.lh||2.00;
  mBox(B,B.solid,0x8c8272,x+sgn*0.02,y,z,0.12,lh+0.34,lw+0.30);
  if(rng()<0.17) mBox(B,B.emi,lit,x+sgn*0.07,y,z,0.06,lh,lw);
  else mBox(B,B.solid,0x243040,x+sgn*0.07,y,z,0.06,lh,lw);
  if(!o.noSill)mBox(B,B.solid,0xd8ccaa,x+sgn*0.10,y-lh/2-0.14,z,0.24,0.16,lw+0.52);   // v93: подоконник можно не ставить (театр)
  mBox(B,B.solid,0xcabf9e,x+sgn*0.08,y+lh/2+0.20,z,0.20,0.16,lw+0.34);
}
// v81: КОРПУС. mFacade рисует только окна, пилястры и пояса — самой стены в нём нет.
// Без этого бокса от здания оставался каркас из окон и карнизов в воздухе.
function mWalls(B,cx,cz,w,d,y0,H,col){
  mBox(B,B.solid,col,cx,(y0+H)/2,cz,w,H-y0,d);
}
// v82: ТЕРРАСА-СТИЛОБАТ под портиком. Колонны портиков стояли прямо в воздухе:
// низ на 1.6 м, а под ним ничего — ни ступеней, ни пола. Теперь под каждым
// портиком две ступени и каменный пол, на который колонны и опираются.
function mPorticoSteps(B,cx,cz,w,d,yTop){
  const h=yTop*0.5;
  mBox(B,B.solid,0x938773,cx,h*0.5,cz,w,h,d);                  // нижняя ступень
  mBox(B,B.solid,0xb5a98f,cx,h*1.5,cz,w-1.2,h,d-1.2);          // вторая ступень
  mBox(B,B.solid,0xcabf9e,cx,yTop-0.02,cz,w-2.4,0.10,d-2.4);   // пол портика (верх 1.63)
}
function mFacade(B,cx,cz,w,d,y0,floors,rng,o){
  o=o||{};
  const lit=o.lit||0xffe2ae;
  const inset=1.5;
  const stp=o.step||2.30;   // v92: шаг окон можно разрежать (театр: втрое меньше окон)
  const nF=Math.max(2,Math.round((w-2*inset)/stp)+1);
  const nS=Math.max(2,Math.round((d-2*inset)/stp)+1);
  const x0=cx-w/2+inset, x1=cx+w/2-inset;
  const z0=cz-d/2+inset, z1=cz+d/2-inset;
  const sx=(x1-x0)/Math.max(1,nF-1), sz=(z1-z0)/Math.max(1,nS-1);
  for(let f=0;f<floors;f++){
    if(o.rows&&o.rows.indexOf(f)<0)continue;   // v92: окна только на части этажей
    const y=y0+f*M_FH+M_FH*0.55;
    // v93: sillSkip — список этажей без подоконника (у театра нижний ряд стоял на стилобате портика)
    const oo=(o.sillSkip&&o.sillSkip.indexOf(f)>=0)?Object.assign({},o,{noSill:1}):o;
    for(let i=0;i<nF;i++){
      const x=x0+i*sx;
      // v89: окна, ушедшие внутрь пристроенной башни, не ставим — их стёкла совпадали с её стеной и мерцали
      const fClear=o.frontClear&&x>o.frontClear[0]&&x<o.frontClear[1];
      if(!(o.door&&f===0&&Math.abs(x-cx)<2.4)&&!fClear&&!(o.noFront0&&f===0)&&!(o.skipFrontY&&y>o.skipFrontY[0]&&y<o.skipFrontY[1])) mWinZ(B,x,y,cz+d/2,1,lit,rng,oo);
      // v87: окна заднего фасада, ушедшие внутрь башни/апсиды, не ставим — они торчали из её стены
      if(!(o.backClear&&Math.abs(x-cx)<o.backClear)&&!(o.skipBackY&&y>o.skipBackY[0]&&y<o.skipBackY[1])) mWinZ(B,x,y,cz-d/2,-1,lit,rng,oo);
    }
    for(let i=0;i<nS;i++){
      const z=z0+i*sz;
      mWinX(B,cx+w/2,y,z,1,lit,rng,oo);
      mWinX(B,cx-w/2,y,z,-1,lit,rng,oo);
    }
  }
  // пилястры между окнами — по всем четырём фасадам
  const ph=floors*M_FH+0.15;
  for(let i=0;i<nF-1;i++){
    const x=x0+(i+0.5)*sx;
    // v84: пилястр, попавший на ось двери, — это балка 0.5 x 26 м прямо посреди входа
    // (у ратуши во флигеле и у театра он приходился ровно на центр двери). Не ставим его на фасаде с дверью.
    if(!(o.door&&Math.abs(x-cx)<2.4)&&!(o.frontClear&&x>o.frontClear[0]&&x<o.frontClear[1])){
      mBox(B,B.solid,0xcfc2a0,x,y0+ph/2,cz+d/2+0.18,0.50,ph,0.55);
      mBox(B,B.solid,0xe6dcc0,x,y0+ph+0.10,cz+d/2+0.18,0.72,0.26,0.74);
    }
    if(!(o.backClear&&Math.abs(x-cx)<o.backClear)){
      mBox(B,B.solid,0xcfc2a0,x,y0+ph/2,cz-d/2-0.18,0.50,ph,0.55);
      mBox(B,B.solid,0xe6dcc0,x,y0+ph+0.10,cz-d/2-0.18,0.72,0.26,0.74);
    }
  }
  for(let i=0;i<nS-1;i++){
    const z=z0+(i+0.5)*sz;
    mBox(B,B.solid,0xcfc2a0,cx+w/2+0.18,y0+ph/2,z,0.55,ph,0.50);
    mBox(B,B.solid,0xe6dcc0,cx+w/2+0.18,y0+ph+0.10,z,0.74,0.26,0.72);
    mBox(B,B.solid,0xcfc2a0,cx-w/2-0.18,y0+ph/2,z,0.55,ph,0.50);
    mBox(B,B.solid,0xe6dcc0,cx-w/2-0.18,y0+ph+0.10,z,0.74,0.26,0.72);
  }
  // ярусные пояса каждые четыре этажа
  for(let f=4;f<floors;f+=4){
    const y=y0+f*M_FH;
    mBox(B,B.solid,0xd8ccaa,cx,y,cz,w+0.46,0.22,d+0.46);
    mBox(B,B.solid,SNOW_TOP,cx,y+0.16,cz,w+0.52,0.06,d+0.52);
  }
}
function mRoofRail(B,cx,cz,w,d,y){
  mBox(B,B.solid,0xd8ccaa,cx,y+0.12,cz,w+0.30,0.24,d+0.30);
  const x0=cx-w/2+0.6, x1=cx+w/2-0.6, z0=cz-d/2+0.6, z1=cz+d/2-0.6;
  for(let x=x0;x<=x1+0.01;x+=1.15){
    mBox(B,B.solid,0xd8ccaa,x,y+0.48,z1,0.17,0.72,0.18);
    mBox(B,B.solid,0xd8ccaa,x,y+0.48,z0,0.17,0.72,0.18);
  }
  for(let z=z0;z<=z1+0.01;z+=1.15){
    mBox(B,B.solid,0xd8ccaa,x1,y+0.48,z,0.18,0.72,0.17);
    mBox(B,B.solid,0xd8ccaa,x0,y+0.48,z,0.18,0.72,0.17);
  }
  mBox(B,B.solid,0xd8ccaa,cx,y+0.82,z1,w+0.06,0.16,0.22);
  mBox(B,B.solid,0xd8ccaa,cx,y+0.82,z0,w+0.06,0.16,0.22);
  mBox(B,B.solid,0xd8ccaa,x1,y+0.82,cz,0.22,0.16,d+0.06);
  mBox(B,B.solid,0xd8ccaa,x0,y+0.82,cz,0.22,0.16,d+0.06);
  mBox(B,B.solid,SNOW_TOP,cx,y+0.93,z1,w+0.04,0.07,0.18);
  mBox(B,B.solid,SNOW_TOP,cx,y+0.93,z0,w+0.04,0.07,0.18);
}
function mGarlandRing(B,cx,cz,w,d,y,rng,sc){
  const k=sc===undefined?0.55:sc;
  garland(B,cx-w/2-0.3,y,cz-d/2-0.3,cx-w/2-0.3,y,cz+d/2+0.3,0.30,0.95,rng,FEST,k);
  garland(B,cx+w/2+0.3,y,cz-d/2-0.3,cx+w/2+0.3,y,cz+d/2+0.3,0.30,0.95,rng,FEST,k);
  garland(B,cx-w/2-0.3,y,cz-d/2-0.3,cx+w/2+0.3,y,cz-d/2-0.3,0.30,0.95,rng,FEST,k);
  garland(B,cx-w/2-0.3,y,cz+d/2+0.3,cx+w/2+0.3,y,cz+d/2+0.3,0.30,0.95,rng,FEST,k);
}
function mDomeBig(B,cx,y,cz,r,col){
  const dh=r*0.62;
  // v83: юбка барабана вниз — раньше барабан начинался ровно в y, а вызывающие передавали
  // y на 0.4..1.4 м ВЫШЕ верха башни, и купол висел над крышей отдельным кольцом.
  const dp=1.6;
  push(B.solid,CYL20,0xd8ccaa,cx,y+dh/2-dp/2,cz,0,r*0.80,dh+dp,r*0.80);
  push(B.solid,CYL20,0xcabf9e,cx,y+dh+0.18,cz,0,r*0.92,0.36,r*0.92);
  push(B.solid,SPH,col,cx,y+dh+r*0.58,cz,0,r,r*0.96,r);
  push(B.solid,CYL20,SNOW_TOP,cx,y+dh+0.40,cz,0,r*0.94,0.10,r*0.94); // v74: снежный воротник у основания купола
  push(B.solid,CYL5,0xd8ccaa,cx,y+dh+r*1.38,cz,0,r*0.16,r*0.62,r*0.16);
  push(B.solid,SPH,0xffd86a,cx,y+dh+r*1.77,cz,0,r*0.13,r*0.16,r*0.13);
  pt(B,cx,y+dh+r*1.77,cz,0xffd86a,0.28);
}
function mStatue(B,x,y,z,rng){
  mBox(B,B.solid,0xbfb294,x,y+0.35,z,0.95,0.70,0.95);
  mBox(B,B.solid,SNOW_TOP,x,y+0.74,z,1.00,0.08,1.00);
  push(B.solid,CYL6,0xe4d8b8,x,y+1.15,z,0,0.30,0.90,0.30);
  push(B.solid,SPH,0xe4d8b8,x,y+1.72,z,0,0.24,0.28,0.24);
  push(B.solid,SPH,SNOW_TOP,x,y+1.90,z,0,0.13,0.10,0.13);
  pt(B,x,y+1.75,z,0xffe6b0,0.22);
}
function mCornerVases(B,cx,cz,w,d,y){
  for(const sx of[-1,1])for(const sz of[-1,1]){
    const x=cx+sx*(w/2-0.8), z=cz+sz*(d/2-0.8);
    mBox(B,B.solid,0xd8ccaa,x,y+0.12,z,0.62,0.24,0.62);
    push(B.solid,CYL5,0xd8ccaa,x,y+0.52,z,0,0.19,0.52,0.19);
    push(B.solid,SPH,0xd8ccaa,x,y+0.96,z,0,0.28,0.28,0.28);
    push(B.solid,SPH,SNOW_TOP,x,y+1.21,z,0,0.13,0.11,0.13);
  }
}
function mEntry(B,cx,cz,wallZ,fz,w,baseY,rng,cw){
  gEntrance(B,cx,fz,wallZ,baseY,w,0,1,rng,cw);
}
function mFrontSpots(B,cx,cz,w,d){
  for(const sx of[-1,1]){
    regSpot(B,cx+sx*(w/2+1.8),cz+d/2+1.9,'yard',1.1,1.1);
  }
}

// ── 1. МУЗЕЙ: мощный корпус, высокий портик, аттик и большой купол ──
function mMuseum(B,cx,cz,rng){
  const w=19,d=14,y0=1.6,floors=7;
  mPlinth(B,cx,cz,w,d);
  mWalls(B,cx,cz,w,d,y0,y0+floors*M_FH,0xd2c4a0);
  mFacade(B,cx,cz,w,d,y0,floors,rng,{door:true,lit:0xffe2ae});
  mCornice(B,cx,cz,w,d,y0+floors*M_FH);
  mRoofRail(B,cx,cz,w,d,y0+floors*M_FH);
  mCornerVases(B,cx,cz,w,d,y0+floors*M_FH+0.7);
  mGarlandRing(B,cx,cz,w,d,y0+floors*M_FH-1.1,rng,0.55);
  // высокий восьмиколонный портик
  // v83: pz был cz+d/2+2.1 — ступени террасы доходили до z=+12.2 (14.2 от центра квартала,
  // то есть уже на проезжей части). Портик сдвинут на 0.3 м к стене, терраса 5.6 м глубиной.
  const pz=cz+d/2+1.8, span=w-5.0;
  mPorticoSteps(B,cx,pz,span+5.0,5.6,1.6);   // v82: терраса под портиком
  // v87: 8 колонн шли равным шагом от -7 до +7 — две из них (±1.0) стояли прямо в створе
  // двери 2.8 м и загораживали вход. Теперь центральный пролёт 5.1 м раскрыт:
  // колонны только по сторонам, по четыре на каждой (±2.55 ±4.10 ±5.65 ±7.20).
  const colX=[];
  for(let i=0;i<4;i++){const x=2.55+i*1.55; colX.push(x,-x);}
  for(const xc of colX){
    const x=cx+xc;
    push(B.solid,CYL6,0xe4d8b8,x,1.6+7.8,pz,0,0.52,15.6,0.52);
    mBox(B,B.solid,0xd8ccaa,x,1.68,pz,1.24,0.16,1.24);   // v82: база на полу террасы
    mBox(B,B.solid,0xd8ccaa,x,1.90,pz,1.04,0.28,1.04);
    mBox(B,B.solid,0xd8ccaa,x,17.06,pz,1.16,0.36,1.16);  // капитель под антаблементом
  }
  mBox(B,B.solid,0xcabf9e,cx,17.85,pz,span+2.4,1.2,2.9);
  mBox(B,B.solid,SNOW_TOP,cx,18.52,pz,span+2.6,0.13,3.1);
  // v83: ярусы аттика стояли с зазором 0.17 м, а снежная плита — 0.48 м над ними
  for(let i=0;i<4;i++) mBox(B,B.solid,0xd2c4a0,cx,18.50+i*0.85,pz,span+1.6-i*2.2,1.0,2.4);
  mBox(B,B.solid,SNOW_TOP,cx,21.62,pz,span-4.6,0.12,2.2);
  // верхний ярус
  const uw=13,ud=9,uy=y0+floors*M_FH;
  mBox(B,B.solid,0xd2c4a0,cx,uy+0.35,cz,uw,0.7,ud);
  mWalls(B,cx,cz,uw,ud,uy+0.7,uy+0.7+5*M_FH,0xd2c4a0);
  mFacade(B,cx,cz,uw,ud,uy+0.7,5,rng,{lit:0xffe2ae});
  mCornice(B,cx,cz,uw,ud,uy+0.7+5*M_FH);
  mRoofRail(B,cx,cz,uw,ud,uy+0.7+5*M_FH);
  mCornerVases(B,cx,cz,uw,ud,uy+0.7+5*M_FH+0.7);
  mGarlandRing(B,cx,cz,uw,ud,uy+0.7+5*M_FH-0.8,rng,0.6);
  // статуи на нижней террасе
  for(const sx of[-1,1]) mStatue(B,cx+sx*(w/2-1.6),uy+0.7,cz+d/2-0.7,rng);
  mDomeBig(B,cx,uy+0.7+5*M_FH+0.3,cz,6.0,GCUR);
  for(const sx of[-1,1]) gFlag(B,cx+sx*(w/2-1.0),uy+1.0,cz-d/2+0.8,rng);
  // v89: таблички с надписями у монументальных зданий убраны
  mEntry(B,cx,cz,cz+d/2+0.02,cz+d/2+0.18,2.8,1.6,rng,3.8); // v87: козырёк уже, чтобы прошёл между колоннами
  anchor(B,cx,5.5,cz+d/2+3.2);
  aabb(B,cx,cz,w/2+1.35,d/2+1.35);
  aabb(B,cx,pz-0.1,9.1,2.9);   // v82: терраса портика (v83: по новой глубине)
  mFrontSpots(B,cx,cz,w,d);
}

// ── 2. ТЕАТР: широкий зал, полукруглый портик и высокая сценическая башня ──
function mTheater(B,cx,cz,rng){
  // v92: зал вырос в плане — 24 × 17 м против 20 × 14, площадь зала 408 м² вместо 280.
  // Окон стало втрое меньше: шаг 4.6 м и только 4 яруса из 7 (было 238, стало ~80).
  const w=24,d=17,y0=1.6,floors=7,H=y0+floors*M_FH;
  mPlinth(B,cx,cz,w-1.2,d-1.2);   // цоколь 24.8 x 17.8 — не выходит за фундаментную плиту 25 x 23
  mWalls(B,cx,cz,w,d,y0,H,0xd2c4a0);
  // v93: у нижнего ряда подоконники убраны — они стояли на полу портика (1.6 м) и читались
  // как полки на возвышении, а сам подоконник почти касался нижней кромки окна
  mFacade(B,cx,cz,w,d,y0,floors,rng,{door:true,lit:0xffd9a8,step:4.6,rows:[0,2,4,6],sillSkip:[0]});
  mCornice(B,cx,cz,w,d,H);
  mRoofRail(B,cx,cz,w,d,H);
  mGarlandRing(B,cx,cz,w,d,H-1.0,rng,0.55);
  // полукруглый портик: концы дуги приходят на плоскость фасада (z = cz+d/2),
  // вынос вперёд — 11.15 м от центра здания (13.15 от центра квартала, проезжая часть с 14).
  // Колонны только по сторонам от двери: центральный пролёт 3.3 м раскрыт.
  const Rp=7.6, aEnd=0.66, czp=cz+d/2-Math.cos(aEnd)*Rp;
  push(B.solid,CYL20,0x938773,cx,0.375,czp,0,Rp+1.05,0.75,Rp+1.05);  // нижняя ступень (верх 0.75)
  push(B.solid,CYL20,0xb5a98f,cx,1.000,czp,0,Rp+0.78,0.50,Rp+0.78);  // вторая ступень (верх 1.25)
  push(B.solid,CYL20,0xcabf9e,cx,1.425,czp,0,Rp+0.58,0.35,Rp+0.58);  // пол портика (верх 1.60)
  const PA=[0.29,0.38,0.47,0.56,0.65];   // углы колонн в одну сторону от оси (первая — в 2.2 м от оси, вне двери)
  for(const s of[-1,1]) for(const a0 of PA){
    const a=s*a0, x=cx+Math.sin(a)*Rp, z=czp+Math.cos(a)*Rp;
    push(B.solid,CYL6,0xe4d8b8,x,1.6+8.4,z,0,0.48,16.8,0.48);
    mBox(B,B.solid,0xd8ccaa,x,1.68,z,1.16,0.16,1.16);   // база
    mBox(B,B.solid,0xd8ccaa,x,1.90,z,0.96,0.28,0.96);
    mBox(B,B.solid,0xd8ccaa,x,18.40,z,1.06,0.40,1.06);  // капитель
  }
  // антаблемент дугой между соседними колоннами
  for(const s of[-1,1]) for(let i=0;i<4;i++){
    const a=s*(0.29+(i+0.5)*0.09), x=cx+Math.sin(a)*Rp, z=czp+Math.cos(a)*Rp;
    mBox(B,B.solid,0xcabf9e,x,18.94,z,1.30,0.68,1.45,a);
    mBox(B,B.solid,0xd8ccaa,x,19.46,z,1.36,0.36,1.78,a);
    mBox(B,B.solid,SNOW_TOP,x,19.70,z,1.40,0.12,1.84,a);
    mBox(B,B.solid,0xd2c4a0,x,20.02,z,1.30,0.52,1.32,a);
  }
  // прямая перемычка над раскрытым центральным пролётом
  const xm=Math.sin(0.29)*Rp, zm=czp+Math.cos(0.29)*Rp;
  mBox(B,B.solid,0xcabf9e,cx,18.94,zm,2*xm+0.55,0.68,1.45);
  mBox(B,B.solid,0xd8ccaa,cx,19.46,zm,2*xm+0.62,0.36,1.78);
  mBox(B,B.solid,SNOW_TOP,cx,19.70,zm,2*xm+0.66,0.12,1.84);
  mBox(B,B.solid,0xd2c4a0,cx,20.02,zm,2*xm+0.55,0.52,1.32);
  // потолок портика — диск под антаблементом, доходит до колонн
  push(B.solid,CYL20,0xe6dcc0,cx,18.35,czp,0,Rp+0.05,0.50,Rp+0.05);
  // огни рампы на полу портика (по сторонам от входа)
  for(const s of[-1,1]) for(let i=0;i<6;i++){
    const a=s*(0.33+i*0.06);
    pt(B,cx+Math.sin(a)*6.9,1.66,czp+Math.cos(a)*6.9,pick(FEST,rng),0.34);
  }
  // сценическая башня — вдвинута в корпус (задняя стена 7.7 м при корпусе 8.5 м) и высится
  // над крышей зала; окна только выше карниза зала (этажи 8–12), шаг 3.2 м
  const tw=14,td=8,tx=cx,tz=cz-3.7;
  mBox(B,B.solid,0xc9b998,tx,1.6+22,tz,tw,44,td);
  mFacade(B,tx,tz,tw,td,y0,13,rng,{lit:0xffd9a8,lw:1.1,lh:1.7,step:3.2,rows:[8,9,10,11,12]});
  mCornice(B,tx,tz,tw,td,45.6);
  mRoofRail(B,tx,tz,tw,td,45.6);
  mGarlandRing(B,tx,tz,tw,td,44.4,rng,0.5);
  for(let i=2;i<5;i++) mBox(B,B.solid,0x9a8e76,tx,4.2+i*8.4,tz+td/2+0.30,tw-2.2,0.34,0.18);
  mBox(B,B.solid,0x8a8478,tx,47.0,tz,tw-1.2,2.2,td-1.2);
  push(B.solid,CYL6,0xd8ccaa,tx,51.0,tz,0,0.30,5.8,0.30);
  push(B.solid,SPH,GCUR,tx,54.1,tz,0,0.45,0.35,0.45);
  pt(B,tx,54.1,tz,GCUR,0.5);
  for(const sx of[-1,1]) gFlag(B,cx+sx*(w/2-1.0),y0+floors*M_FH+1.0,cz+d/2-1.0,rng);
  mEntry(B,cx,cz,cz+d/2+0.02,cz+d/2+0.18,3.0,1.6,rng);
  anchor(B,cx,5.0,cz+d/2+3.4);
  aabb(B,cx,cz,w/2+1.35,d/2+1.35);
  aabb(B,tx,tz,tw/2+0.85,td/2+0.85);
  // терраса портика: две коробки вместо одной — накрывают только выступающую часть
  aabb(B,cx,cz+9.2,6.2,1.0);
  aabb(B,cx,cz+10.6,3.6,0.7);
  regSpot(B,cx-9.0,cz+11.0,'yard',1.0,1.0);
  regSpot(B,cx+9.0,cz+11.0,'yard',1.0,1.0);
}

// ── 3. ХРАМ: высокий неф, звонница со шпилем, роза и аркады ──
function mChurch(B,cx,cz,rng){
  const w=12,d=17,y0=1.6,floors=7;
  mPlinth(B,cx,cz,w,d);
  mWalls(B,cx,cz,w,d,y0,y0+floors*M_FH,0xcfc3a2);
  // v87: backClear 2.6 — апсида радиусом 2.6 м накрывает средние 3 столбца окон заднего фасада
  // v89: frontClear — колонны окон слева от входа стоят за звонницей, их стёкла совпадали с её стеной
  mFacade(B,cx,cz,w,d,y0,floors,rng,{door:true,lit:0xffd9a8,lw:1.15,lh:2.4,backClear:2.6,frontClear:[cx-8.65,cx-1.35]});
  mCornice(B,cx,cz,w,d,y0+floors*M_FH);
  // двускатная крыша ступенями
  for(let i=0;i<4;i++) mBox(B,B.solid,0x8a8478,cx,y0+floors*M_FH+0.6+i*1.15,cz,w+0.8-i*2.0,1.25,d+0.6);
  mBox(B,B.solid,SNOW_TOP,cx,y0+floors*M_FH+4.9,cz,w-6.0,0.14,d+0.7);
  mGarlandRing(B,cx,cz,w,d,y0+floors*M_FH-1.0,rng,0.55);
  // апсида
  // v83: апсида стояла с 2.6 м до 16.6 м — 7.6-метровый барабан висел в воздухе
  // (в стену он входит только на 2 м, остальное вынесено наружу). Теперь от земли.
  // v85: апсида радиусом 3.8 при центре в 1.8 м за стеной уходила на 16.2 м от центра
  // квартала (2.2 м по проезжей части). Теперь она меньше и ближе к стене: предел 13.8 м.
  push(B.solid,CYL20,0xcfc3a2,cx,8.3,cz-d/2-0.7,0,2.6,16.6,2.6);
  push(B.solid,SPH,0x8a8478,cx,y0+15.4,cz-d/2-0.7,0,2.7,2.3,2.7);
  push(B.solid,SPH,SNOW_TOP,cx,y0+15.6,cz-d/2-0.7,0,2.35,1.4,2.35);
  // звонница у переднего правого угла
  // v89: звонница сдвинута на 0.2 м влево — козырёк входа больше не входит в её стену
  const tx=cx-5.0,tz=cz+d/2-3.2,tw=6.6,td=6.6;
  mPlinth(B,tx,tz,tw,td,-0.03);   // v85: внешний край звонницы свисал с цоколя
  mBox(B,B.solid,0xcfc3a2,tx,1.6+22,tz,tw,44,td);
  // v89: окна в поясе розы не ставим — подоконники прорезали её барабан
  mFacade(B,tx,tz,tw,td,1.6,12,rng,{lit:0xffd9a8,lw:1.0,lh:2.8,skipFrontY:[30.5,37.5]});
  mCornice(B,tx,tz,tw,td,45.6);
  mRoofRail(B,tx,tz,tw,td,45.6);
  mGarlandRing(B,tx,tz,tw,td,44.6,rng,0.55);
  // v90: на звоннице храма — настоящие часы (вместо розы): тот же круглый проём, но с циферблатом.
  // Барабан развёрнут наружу: раньше он лежал горизонтальной плитой и торчал из стены «платформой».
  clockDrum(B,tx,33.5,tz+td/2+0.25,0,3.0,0.60);
  addClock(B,tx,33.5,tz+td/2+0.56,0,2.6);
  // шпиль
  push(B.solid,CYL6,0xcfc3a2,tx,48.4,tz,0,2.9,5.6,2.9);
  push(B.solid,CONE6,0x8a8478,tx,53.9,tz,0,2.7,5.6,2.7);   // v83: низ конуса 51.1 (было 51.3 — щель 0.1 над фонарём)
  push(B.solid,CONE6,SNOW_TOP,tx,54.5,tz,0,1.9,2.8,1.9);
  mBox(B,B.solid,GCUR,tx,57.6,tz,0.14,2.2,0.14);
  mBox(B,B.solid,GCUR,tx,58.3,tz,0.9,0.13,0.13);
  pt(B,tx,58.3,tz,GCUR,0.5);
  // v87: аркада из четырёх колонн по бокам убрана — она читалась как лишние столбики у стены
  mEntry(B,cx,cz,cz+d/2+0.02,cz+d/2+0.18,2.4,1.6,rng,3.2);   // v89: козырёк 3.2 м — между дверью и звонницей
  anchor(B,cx,5.0,cz+d/2+3.0);
  aabb(B,cx,cz,w/2+1.35,d/2+1.35);
  aabb(B,tx,tz,tw/2+1.35,td/2+1.35);
  aabb(B,cx,cz-d/2-0.7,3.1,3.1);
  mFrontSpots(B,cx,cz,w,d);
}

// ── 4. ВОКЗАЛ: стеклянный свод, три арки и часовая башня ──
// ── 4. ВОКЗАЛ: длинный низкий корпус, стеклянный свод и приземистая часовая башня ──
function mStation(B,cx,cz,rng){
  const w=24,d=13,y0=1.6,floors=5,H=y0+floors*M_FH;   // v91: 7 этажей -> 5, ширина 20 -> 24
  mPlinth(B,cx,cz,w,d);
  mWalls(B,cx,cz,w,d,y0,H,0xd2c4a0);
  // v93: на первом этаже лицевого фасада окон нет — они стояли в створах трёх входных арок
  mFacade(B,cx,cz,w,d,y0,floors,rng,{door:true,noFront0:true,lit:0xffe2ae});
  mCornice(B,cx,cz,w,d,H);
  mRoofRail(B,cx,cz,w,d,H);
  mCornerVases(B,cx,cz,w,d,H+0.7);
  mGarlandRing(B,cx,cz,w,d,H-1.0,rng,0.55);
  // v91: свод из двух ярусов вместо четырёх — крыша больше не перерастает корпус
  for(let i=0;i<2;i++){
    mBox(B,B.emi,0xbfe4ff,cx,H+0.9+i*1.15,cz,w-4.0-i*4.6,1.3,d-1.6-i*1.8);
    mBox(B,B.solid,SNOW_TOP,cx,H+1.50+i*1.15,cz,w-4.2-i*4.6,0.18,d-1.4-i*1.8);
  }
  // три входные арки
  for(const fx of[-8.2,0,8.2]){
    mBox(B,B.solid,0xbfb294,cx+fx-1.7,3.6,cz+d/2+0.55,1.4,4.0,1.1);
    mBox(B,B.solid,0xbfb294,cx+fx+1.7,3.6,cz+d/2+0.55,1.4,4.0,1.1);
    mBox(B,B.solid,0xbfb294,cx+fx,5.9,cz+d/2+0.55,4.8,1.0,1.1);
    mBox(B,B.emi,0xffe2ae,cx+fx,3.5,cz+d/2+1.12,2.0,3.0,0.08);
  }
  // v93: башня поднята (низ 1.6 -> верх 29.2). Раньше циферблат на 20.6 м нижним краем
  // (18.15) уходил внутрь стеклянного свода корпуса (верх 20.59) — часы «не влезали».
  // Теперь низ часов 22.65: 2.06 м над сводом и 1.3 м под карнизом башни.
  const tx=cx,tz=cz-d/2-0.1,tw=6.4,td=6.4;
  mPlinth(B,tx,tz,tw,td,-0.03);
  mBox(B,B.solid,0xcabf9e,tx,1.6+13.8,tz,tw,27.6,td);
  // лицевая грань башни — глухая: она стоит внутри корпуса, и любые окна там попадали
  // в свод/крышу; сбоку окна остаются, сзади — кроме пояса циферблата
  mFacade(B,tx,tz,tw,td,1.6,8,rng,{lit:0xffe2ae,lw:1.0,lh:2.2,frontClear:[tx-3.3,tx+3.3],skipBackY:[22.3,27.7]});
  mCornice(B,tx,tz,tw,td,29.2);
  mRoofRail(B,tx,tz,tw,td,29.2);
  mGarlandRing(B,tx,tz,tw,td,28.1,rng,0.55);
  clockDrum(B,tx,25.1,tz+td/2+0.25,0,2.45,0.60);
  clockDrum(B,tx,25.1,tz-td/2-0.25,Math.PI,2.45,0.60);
  addClock(B,tx,25.1,tz+td/2+0.56,0,2.35);
  addClock(B,tx,25.1,tz-td/2-0.56,Math.PI,2.35);
  mDomeBig(B,tx,29.5,tz,2.6,GCUR);
  mEntry(B,cx,cz,cz+d/2+0.02,cz+d/2+0.18,3.2,1.6,rng);
  anchor(B,cx,5.0,cz+d/2+3.5);
  aabb(B,cx,cz,w/2+1.35,d/2+1.35);
  aabb(B,tx,tz,tw/2+1.35,td/2+1.35);
  for(const sx of[-1,1]) regSpot(B,cx+sx*(w/2-1.2),cz+d/2+2.2,'yard',1.0,1.0);
}

// ── 5. РАТУША: П-образный корпус, башня с часами, внутренний двор ──
function mTownhall(B,cx,cz,rng){
  const y0=1.6,floors=8,H=y0+floors*M_FH;
  mPlinth(B,cx,cz-5.5,20,6.0);   // v85: цоколь под задним корпусом, а не посреди двора
  mWalls(B,cx,cz-5.5,20,6.0,y0,H,0xd2c4a0);
  mFacade(B,cx,cz-5.5,20,6.0,y0,floors,rng,{lit:0xffe2ae,lw:1.1,lh:1.9});
  mCornice(B,cx,cz-5.5,20,6.0,H);
  mGarlandRing(B,cx,cz-5.5,20,6.0,H-0.9,rng,0.55);
  for(const sx of[-1,1]){
    const wx=cx+sx*7.2,wz=cz+1.0,ww=6.0,wd=12.0;
    mPlinth(B,wx,wz,ww,wd,-0.03);
    mWalls(B,wx,wz,ww,wd,y0,H,0xd2c4a0);
    mFacade(B,wx,wz,ww,wd,y0,floors,rng,{door:sx>0,lit:0xffd9a8,lw:1.1,lh:1.9});
    mCornice(B,wx,wz,ww,wd,H);
    mGarlandRing(B,wx,wz,ww,wd,H-0.9,rng,0.55);
  }
  // башня
  const tx=cx,tz=cz-5.5,tw=7.2,td=7.2;
  // v89: у башни не было своей платформы — она вырастала из общей плиты корпуса,
  // её передняя и задняя грани висели над землёй, и башня казалась «утопленной».
  mBox(B,B.solid,0x938773,tx,0.60,tz,tw+0.9,1.20,td+0.9);
  mBox(B,B.solid,0xb5a98f,tx,1.47,tz,tw+0.4,0.50,td+0.4);
  mBox(B,B.solid,0xcabf9e,tx,1.6+23.0,tz,tw,46,td);
  // v89: окна в поясе циферблата не ставим — они торчали из-за часов
  mFacade(B,tx,tz,tw,td,1.6,13,rng,{lit:0xffe2ae,lw:1.0,lh:2.2,skipFrontY:[33.9,41.1]});
  mCornice(B,tx,tz,tw,td,47.6);
  mRoofRail(B,tx,tz,tw,td,47.6);
  mGarlandRing(B,tx,tz,tw,td,46.5,rng,0.6);
  // v89: вместо пустого круга — часовой барабан с настоящим циферблатом (см. вокзал)
  clockDrum(B,tx,37.0,tz+td/2+0.25,0,3.15,0.60);
  addClock(B,tx,37.0,tz+td/2+0.56,0,3.00);
  mDomeBig(B,tx,49.0,tz,4.4,GCUR);
  // двор: фонтан и фонарики
  fountain(B,cx,cz+1.0,rng);
  for(let i=0;i<6;i++){const a=i/6*TAU;pt(B,cx+Math.cos(a)*2.8,3.4,cz+1.0+Math.sin(a)*3.2,pick(FEST,rng),0.3);}
  mEntry(B,cx+7.2,cz+1.0,cz+6.95,cz+7.12,2.5,1.6,rng);
  anchor(B,cx,5.0,cz+5.0);
  aabb(B,cx,cz-5.5,11.35,4.35);
  aabb(B,cx-7.2,cz+1.0,4.35,7.35); aabb(B,cx+7.2,cz+1.0,4.35,7.35);
  aabb(B,tx,tz,tw/2+1.35,td/2+1.35);
  regSpot(B,cx-2.4,cz+3.6,'yard',1.0,1.0); regSpot(B,cx+2.4,cz+3.6,'yard',1.0,1.0);
}

// ── 6. УНИВЕРСИТЕТ: главный корпус, ротонда и башня ──
// ── 6. УНИВЕРСИТЕТ: длинный низкий корпус во всю ширину квартала, портик и два павильона ──
function mUniversity(B,cx,cz,rng){
  const y0=1.6,floors=4,H=y0+floors*M_FH;    // v91: 9 этажей -> 4; корпус вытянут на 24 м
  // v92: корпус 20 м, павильоны шире корпуса и вынесены за его торцы.
  // Было: корпус 24 м (±12), павильон 4.8 м на ±9.5 (7.1…11.9) — его наружная стена проходила
  // в 0.1 м ВНУТРИ торцевой стены корпуса, и стена корпуса с наличниками окон торчала наружу
  // из павильона: по бокам читалось наложение двух стен. Теперь торцы корпуса (±10) целиком
  // уходят внутрь павильонов (8…12), снаружи остаётся один чистый торец.
  const bz=cz-1.0,w=20,d=9;
  mPlinth(B,cx,bz,w,d);
  mWalls(B,cx,bz,w,d,y0,H,0xd2c4a0);
  mFacade(B,cx,bz,w,d,y0,floors,rng,{door:true,lit:0xffe2ae,lw:1.15,lh:2.0});
  mCornice(B,cx,bz,w,d,H);
  mRoofRail(B,cx,bz,w,d,H);
  mGarlandRing(B,cx,bz,w,d,H-0.9,rng,0.55);
  // два павильона на концах: здание читается одним длинным фасадом
  for(const sx of[-1,1]){
    const px=cx+sx*10.0,pz=bz+0.6,pw=4.0,pd=9.8,ph=y0+5*M_FH;
    mPlinth(B,px,pz,pw,pd,-0.04);
    mWalls(B,px,pz,pw,pd,y0,ph,0xd2c4a0);
    mFacade(B,px,pz,pw,pd,y0,5,rng,{lit:0xffd9a8,lw:1.05,lh:2.0});
    mCornice(B,px,pz,pw,pd,ph);
    mRoofRail(B,px,pz,pw,pd,ph);
    mCornerVases(B,px,pz,pw,pd,ph+0.7);
    mGarlandRing(B,px,pz,pw,pd,ph-0.9,rng,0.55);
    mBox(B,B.solid,0xd2c4a0,px,ph+1.55,pz,pw-1.2,2.4,pd-1.2);
    mBox(B,B.solid,SNOW_TOP,px,ph+2.80,pz,pw-1.0,0.12,pd-1.0);
    aabb(B,px,pz,pw/2+1.35,pd/2+1.35);
  }
  // портик: шесть колонн, антаблемент и ступенчатый аттик; центральный пролёт 4.4 м раскрыт
  const pz=cz+5.0;
  mPorticoSteps(B,cx,pz,11.8,4.0,1.6);
  for(const xc of[-5.2,-3.7,-2.2,2.2,3.7,5.2]){
    const x=cx+xc,cz2=cz+5.6;
    push(B.solid,CYL6,0xe4d8b8,x,1.6+5.6,cz2,0,0.46,11.2,0.46);
    mBox(B,B.solid,0xd8ccaa,x,1.68,cz2,1.14,0.16,1.14);
    mBox(B,B.solid,0xd8ccaa,x,1.90,cz2,0.96,0.28,0.96);
    mBox(B,B.solid,0xd8ccaa,x,12.70,cz2,1.06,0.36,1.06);
  }
  mBox(B,B.solid,0xcabf9e,cx,13.35,pz,12.4,1.0,3.4);
  mBox(B,B.solid,SNOW_TOP,cx,13.92,pz,12.6,0.12,3.6);
  for(let i=0;i<3;i++) mBox(B,B.solid,0xd2c4a0,cx,14.45+i*0.75,pz,11.8-i*2.6,0.8,2.2);
  mBox(B,B.solid,SNOW_TOP,cx,16.60,pz,9.0,0.12,2.0);
  mEntry(B,cx,cz,bz+d/2+0.02,bz+d/2+0.18,3.2,1.6,rng,4.2);
  anchor(B,cx,5.0,cz+10.5);
  aabb(B,cx,bz,w/2+1.35,d/2+1.35);
  aabb(B,cx,pz,6.0,2.1);       // терраса портика
  // точки интереса — перед торцами павильонов, вне их зон столкновения
  regSpot(B,cx-8.5,cz+7.6,'yard',1.0,1.0);
  regSpot(B,cx+8.5,cz+7.6,'yard',1.0,1.0);
}

// ── 7. ДВОРЕЦ: U-образный корпус, центральный купол, парадный двор ──
// ── 7. ДВОРЕЦ: широкий низкий П-корпус, три башни — центральная выше боковых ──
function mPalace(B,cx,cz,rng){
  const y0=1.6,floors=6,H=y0+floors*M_FH;   // v91: 9 -> 6 этажей, корпус шире
  const bz=cz-5.5;
  mPlinth(B,cx,bz,24,6.0);
  mWalls(B,cx,bz,24,6.0,y0,H,0xd2c4a0);
  mFacade(B,cx,bz,24,6.0,y0,floors,rng,{lit:0xffe2ae,lw:1.15,lh:2.1,frontClear:[cx-4.2,cx+4.2]});
  mCornice(B,cx,bz,24,6.0,H);
  mGarlandRing(B,cx,bz,24,6.0,H-0.9,rng,0.55);
  // крылья
  for(const sx of[-1,1]){
    const wx=cx+sx*9.3,wz=cz+1.4,ww=5.0,wd=14.0;
    mPlinth(B,wx,wz,ww,wd,-0.03);
    mWalls(B,wx,wz,ww,wd,y0,H,0xd2c4a0);
    mFacade(B,wx,wz,ww,wd,y0,floors,rng,{lit:0xffd9a8,lw:1.1,lh:2.1,frontClear:[wx-2.4,wx+2.4]});
    mCornice(B,wx,wz,ww,wd,H);
    mGarlandRing(B,wx,wz,ww,wd,H-0.9,rng,0.55);
    // v91: боковые башни — на передних концах крыльев, ниже центральной, с золотым шатром
    const stx=cx+sx*9.3,stz=cz+8.0,stw=4.4,std=4.4;
    mBox(B,B.solid,0x938773,stx,0.60,stz,stw+0.7,1.20,std+0.7);
    mBox(B,B.solid,0xb5a98f,stx,1.47,stz,stw+0.3,0.50,std+0.3);
    mBox(B,B.solid,0xcabf9e,stx,1.6+10.0,stz,stw,20.0,std);
    mFacade(B,stx,stz,stw,std,1.6,6,rng,{lit:0xffd9a8,lw:0.95,lh:2.0});
    mCornice(B,stx,stz,stw,std,21.6);
    mRoofRail(B,stx,stz,stw,std,21.6);
    mGarlandRing(B,stx,stz,stw,std,20.5,rng,0.5);
    push(B.solid,CONE6,GCUR,stx,23.3,stz,0,3.2,3.4,3.2);
    push(B.solid,SPH,0xffd86a,stx,25.2,stz,0,0.22,0.24,0.22);
    gFlag(B,stx,25.0,stz,rng);
    aabb(B,stx,stz,stw/2+1.35,std/2+1.35);
  }
  // центральная башня и купол
  const tw=8.0,td=7.0,tx=cx,tz=bz;
  mBox(B,B.solid,0x938773,tx,0.60,tz,tw+0.9,1.20,td+0.9);
  mBox(B,B.solid,0xb5a98f,tx,1.47,tz,tw+0.4,0.50,td+0.4);
  mBox(B,B.solid,0xcabf9e,tx,1.6+13.0,tz,tw,26.0,td);
  mFacade(B,tx,tz,tw,td,1.6,8,rng,{door:true,lit:0xffe2ae,lw:1.0,lh:2.2});
  mCornice(B,tx,tz,tw,td,27.6);
  mRoofRail(B,tx,tz,tw,td,27.6);
  mGarlandRing(B,tx,tz,tw,td,26.5,rng,0.6);
  mDomeBig(B,tx,28.0,tz,4.0,GCUR);
  // двор: статуи, гирлянды между крыльями
  for(const sx of[-1,1]){
    mStatue(B,cx+sx*4.2,0.15,cz+9.6,rng);
    aabb(B,cx+sx*4.2,cz+9.6,0.62,0.62);
  }
  garland(B,cx-11.8,10.2,cz+3.0,cx-11.8,10.2,cz+7.0,0.25,0.9,rng,FEST,0.55);
  garland(B,cx+11.8,10.2,cz+3.0,cx+11.8,10.2,cz+7.0,0.25,0.9,rng,FEST,0.55);
  mEntry(B,cx,cz,cz-2.02,cz-1.84,3.0,1.6,rng,4.4);   // дверь на передней грани башни
  anchor(B,cx,5.0,cz+5.0);
  aabb(B,cx,bz,13.35,4.35);
  aabb(B,cx-9.3,cz+1.4,3.85,8.35); aabb(B,cx+9.3,cz+1.4,3.85,8.35);
  aabb(B,tx,tz,tw/2+1.35,td/2+1.35);
  regSpot(B,cx-2.6,cz+5.6,'yard',1.0,1.0); regSpot(B,cx+2.6,cz+5.6,'yard',1.0,1.0);
}

// ── 8. БИБЛИОТЕКА: куб с колоннадой и высоким куполом ──
function mLibrary(B,cx,cz,rng){
  const w=17,d=17,y0=1.6,floors=9,H=y0+floors*M_FH;
  mPlinth(B,cx,cz,w,d);
  mWalls(B,cx,cz,w,d,y0,H,0xd2c4a0);
  mFacade(B,cx,cz,w,d,y0,floors,rng,{door:true,lit:0xffe2ae,lw:1.2,lh:2.2});
  mCornice(B,cx,cz,w,d,H);
  mRoofRail(B,cx,cz,w,d,H);
  mGarlandRing(B,cx,cz,w,d,H-0.9,rng,0.55);
  mCornerVases(B,cx,cz,w,d,H+0.7);
  // колоннада переднего фасада
  // v83: lz был cz+d/2+2.0 — плита террасы доходила до z=+13.5 (15.5 от центра квартала,
  // то есть 1.5 м на проезжей части). Колоннада сдвинута к стене, терраса 4.6 м.
  // v84: колонны стояли ровно перед дверью (x = cx-0.08 и cx+1.48) и вместе с козырьком
  // перекрывали вход. Колоннада раздвинута симметрично: центральный пролёт 4.2 м раскрыт,
  // шаг 1.40 м, крайние колонны на 7.7 м — внутри террасы (8.3 м).
  const lz=cz+d/2+1.2;
  mPorticoSteps(B,cx,lz-0.5,16.6,4.6,1.6);   // терраса под колоннадой
  for(let i=0;i<5;i++) for(const s of[-1,1]){
    const x=cx+s*(2.20+i*1.375);
    push(B.solid,CYL6,0xe4d8b8,x,1.6+7.8,lz,0,0.42,15.6,0.42);
    mBox(B,B.solid,0xd8ccaa,x,1.68,lz,1.12,0.16,1.12);   // база
    mBox(B,B.solid,0xd8ccaa,x,1.90,lz,0.94,0.28,0.94);
    mBox(B,B.solid,0xd8ccaa,x,17.08,lz,1.02,0.44,1.02);  // капитель
  }
  mBox(B,B.solid,0xcabf9e,cx,17.8,lz,16.6,1.0,2.4);
  mBox(B,B.solid,SNOW_TOP,cx,18.40,lz,16.8,0.12,2.6);
  for(let i=0;i<3;i++) mBox(B,B.solid,0xd2c4a0,cx,18.35+i*0.8,lz,15.8-i*3.4,0.95,2.0);
  // барабан и купол
  mBox(B,B.solid,0xd8ccaa,cx,H+0.4,cz,11.4,0.8,11.4);
  push(B.solid,CYL20,0xd8ccaa,cx,H+3.8,cz,0,5.2,6.0,5.2);
  for(let i=0;i<12;i++){const a=i/12*TAU;mBox(B,B.solid,0xcfc2a0,cx+Math.sin(a)*5.0,H+3.8,cz+Math.cos(a)*5.0,0.45,5.8,0.45);}
  mDomeBig(B,cx,H+6.8,cz,5.2,GCUR);
  for(const sx of[-1,1]) gFlag(B,cx+sx*(w/2-0.8),H+1.0,cz-d/2+0.8,rng);
  mEntry(B,cx,cz,cz+d/2+0.02,cz+d/2+0.18,2.6,1.6,rng,3.6);   // v84: козырёк уже, чтобы пройти между колоннами
  anchor(B,cx,5.0,cz+d/2+3.0);
  aabb(B,cx,cz,w/2+1.35,d/2+1.35);
  aabb(B,cx,cz+d/2+0.7,8.3,2.3);   // v84: терраса колоннады
  mFrontSpots(B,cx,cz,w,d);
}

// ── 9. ЦИРК: высокий круглый корпус, купол-шатёр, фонарь и шпиль ──
// ── 9. ЦИРК: низкий широкий овал в два этажа, пологий купол и колонный портал ──
function mCircus(B,cx,cz,rng){
  // v92: КРУГ вместо овала. Радиус 11.9 м — предел квартала (цоколь 13.0, зона 13.35, дорога с 14).
  // По площади в плане: было π·11.6·8.6 = 313 м², стало π·11.9² = 445 м² (+42 %), по высоте +32 %
  // (два этажа по 5.0 м вместо 3.9, купол, фонарь и шпиль выше) — по объёму почти вдвое.
  const R=11.9, FH=5.0, y0=1.6, top=y0+2*FH;
  // v93: 20-гранник повёрнут на полграни — к входу обращена плоская грань, а не ребро
  const H20=Math.PI/20;
  // цоколь: два кольца, верх 1.6 — вровень с полом корпуса
  push(B.solid,CYL20,0x938773,cx,0.70,cz,H20,R+1.00,1.40,R+1.00);
  push(B.solid,CYL20,0xb5a98f,cx,1.35,cz,H20,R+0.55,0.50,R+0.55);
  // корпус-цилиндр (вид сверху — круг)
  // v93: у 20-гранника вершина приходилась ровно на ось входа — вертикальное ребро выступало
  // на 0.15 м из стены (z=11.90) и прорезало дверное полотно (передняя плоскость 11.84).
  // Поворот на полграни ставит к входу плоскую грань (z=11.75); рёбра уходят на ±1.86 м, за двери 3.0 м.
  push(B.solid,CYL20,0xd2b98a,cx,(y0+top)/2,cz,H20,R,top-y0,R);
  push(B.solid,CYL20,0xcabf9e,cx,top+0.25,cz,H20,R+0.45,0.50,R+0.45);
  push(B.solid,CYL20,SNOW_TOP,cx,top+0.56,cz,H20,R+0.50,0.12,R+0.50);
  // окна: два яруса по кругу, нормаль по радиусу
  for(let row=0;row<2;row++){
    // v93: 20 окон на ярус — ровно по центрам граней 20-гранника (иначе окна садились на ребро)
    const y=row===0?y0+3.05:y0+7.35, wh=row===0?3.2:2.2, n=20;
    for(let i=0;i<n;i++){
      const a=i/n*TAU;
      const ux=Math.sin(a), uz=Math.cos(a), ry=Math.atan2(ux,uz);
      if(row===0&&uz>0&&Math.abs(ux)*R<5.8) continue;   // створ портала свободен
      const px=cx+ux*R*0.985, pz=cz+uz*R*0.985;
      push(B.solid,BOX,0x8c8272,px,y,pz,ry,1.7,wh+0.4,0.42);
      const lit=rng()<0.16;
      push(lit?B.emi:B.solid,BOX,lit?0xffe2ae:0x243040,px+ux*0.12,y,pz+uz*0.12,ry,1.2,wh,0.16);
      push(B.solid,BOX,0xd8ccaa,px+ux*0.16,y-wh/2-0.24,pz+uz*0.16,ry,1.8,0.18,0.30);
    }
  }
  // портал: прямая колоннада перед изогнутой стеной, центральный пролёт 3.6 м раскрыт —
  // колонны стоят только по сторонам от двери 3.0 м и вход не перекрывают
  for(const xc of[-4.2,-3.2,-2.2,2.2,3.2,4.2]){
    push(B.solid,CYL6,0xe4d8b8,cx+xc,1.6+4.8,cz+11.4,0,0.40,9.6,0.40);
    mBox(B,B.solid,0xd8ccaa,cx+xc,1.68,cz+11.4,0.98,0.16,0.98);
    mBox(B,B.solid,0xd8ccaa,cx+xc,11.25,cz+11.4,0.92,0.30,0.92);
  }
  mBox(B,B.solid,0xcabf9e,cx,11.55,cz+11.0,9.8,1.0,2.6);
  mBox(B,B.solid,SNOW_TOP,cx,12.10,cz+11.0,10.0,0.12,2.8);
  // пологий купол, фонарь и шпиль
  push(B.solid,SPH,GCUR,cx,top+0.45,cz,0,R*0.93,5.2,R*0.93);
  push(B.solid,CYL20,SNOW_TOP,cx,top+0.67,cz,0,R*0.95,0.12,R*0.95);
  push(B.solid,CYL6,0xd8ccaa,cx,top+6.0,cz,0,1.0,2.2,1.0);
  push(B.solid,CONE6,GCUR,cx,top+7.9,cz,0,1.2,1.7,1.2);
  push(B.solid,SPH,GCUR,cx,top+8.9,cz,0,0.36,0.36,0.36);
  pt(B,cx,top+8.9,cz,GCUR,0.5);
  // гирлянда по карнизу круга
  const n=44;
  for(let i=0;i<n;i++){
    const a=i/n*TAU;
    pt(B,cx+Math.sin(a)*(R+0.55),top+0.5,cz+Math.cos(a)*(R+0.55),pick(FEST,rng),0.3);
    if(rng()<0.16) pt(B,cx+Math.sin(a)*(R+0.55),top+0.55,cz+Math.cos(a)*(R+0.55),WARM,0.4);
  }
  gEntrance(B,cx,cz+R-1.5,cz+R-0.16,1.6,3.0,0,2,rng);   // портал без козырька: над входом антаблемент
  anchor(B,cx,5.0,cz+R+0.6);
  // зона столкновения: полосы по хордам круга — один прямоугольник запирал бы углы площади,
  // где здания нет
  const ZR=R+1.00;
  for(let i=0;i<7;i++){
    const x1=-ZR+2*ZR*i/7, x2=-ZR+2*ZR*(i+1)/7;
    const xmIn=Math.min(Math.abs(x1),Math.abs(x2));
    const hz=Math.sqrt(Math.max(1,ZR*ZR-xmIn*xmIn))+0.20;
    aabb(B,cx+(x1+x2)/2,cz,(x2-x1)/2,hz);
  }
  for(const sx of[-1,1]) regSpot(B,cx+sx*9.6,cz+11.0,'yard',1.0,1.0);
}

// ── 10. ПАССАЖ: длинная галерея, стеклянные своды, две башни ──
function mGallery(B,cx,cz,rng){
  const w=20,d=10,y0=1.6,floors=6,H=y0+floors*M_FH;
  mPlinth(B,cx,cz,w,d);
  mWalls(B,cx,cz,w,d,y0,H,0xd2c4a0);
  mFacade(B,cx,cz,w,d,y0,floors,rng,{door:true,lit:0xffd9a8,lw:1.3,lh:2.3,noFront0:true});   // v89: на первом этаже витрины, окна фасада с ними пересекались
  mCornice(B,cx,cz,w,d,H);
  mGarlandRing(B,cx,cz,w,d,H-0.9,rng,0.55);
  // стеклянные своды
  for(let i=0;i<3;i++){
    // v83: ярус высотой 0.7 при шаге 1.0 висел на 0.3 м над предыдущим
    mBox(B,B.emi,0xbfe4ff,cx,H+0.9+i*1.0,cz,w-2.2-i*4.4,1.15,d-1.0-i*1.4);
    mBox(B,B.solid,SNOW_TOP,cx,H+1.44+i*1.0,cz,w-2.4-i*4.4,0.16,d-0.8-i*1.4);
  }
  // витрины первого этажа
  for(let i=0;i<7;i++){
    const x=cx-8.1+i*2.7;
    if(Math.abs(x-cx)<2.4) continue;
    mBox(B,B.emi,0xffd9a8,x,3.1,cz+d/2+0.10,2.0,3.0,0.08);
    mBox(B,B.solid,0x8c8272,x,3.1,cz+d/2+0.02,2.3,3.3,0.10);
  }
  // две башни по краям
  for(const sx of[-1,1]){
    const tx=cx+sx*8.2,tz=cz-1.0,tw=5.2,td=7.0;
    mBox(B,B.solid,0xcabf9e,tx,1.6+22.0,tz,tw,44,td);
    mFacade(B,tx,tz,tw,td,1.6,12,rng,{lit:0xffe2ae,lw:1.0,lh:2.0});
    mCornice(B,tx,tz,tw,td,45.6);
    mRoofRail(B,tx,tz,tw,td,45.6);
    mGarlandRing(B,tx,tz,tw,td,44.5,rng,0.55);
    push(B.solid,CYL6,0xd8ccaa,tx,49.0,tz,0,1.9,6.8,1.9);
    push(B.solid,CONE6,GCUR,tx,54.0,tz,0,1.7,4.0,1.7);
    pt(B,tx,56.1,tz,GCUR,0.5);
    gFlag(B,tx+sx*1.2,H+1.0,cz+d/2-1.0,rng);
    aabb(B,tx,tz,tw/2+0.80,td/2+0.80);
  }
  mEntry(B,cx,cz,cz+d/2+0.02,cz+d/2+0.18,3.0,1.6,rng);
  anchor(B,cx,5.0,cz+d/2+3.0);
  aabb(B,cx,cz,w/2+1.35,d/2+1.35);
  mFrontSpots(B,cx,cz,w,d);
}

// ── реестр: обращение по id/name, выбор по сиду ячейки ──
const GRAND_TYPES=[
  {id:'museum',    name:'Музей',       build:mMuseum,    top:59.5,bc:0x9adcff},
  {id:'theater',   name:'Театр',       build:mTheater,   top:56.0,bc:0xff85c2},
  {id:'church',    name:'Храм',        build:mChurch,    top:60.0,bc:0xb8ff5a}, // v87: был 0xffe066 — почти тот же жёлтый, что у дворца
  {id:'station',   name:'Вокзал',      build:mStation,   top:36.1,bc:0x8fff9e},
  {id:'townhall',  name:'Ратуша',      build:mTownhall,  top:62.0,bc:0xffb066},
  {id:'university',name:'Университет', build:mUniversity,top:20.8,bc:0xb99cff},
  {id:'palace',    name:'Дворец',      build:mPalace,    top:38.4,bc:0xffd86a},
  {id:'library',   name:'Библиотека',  build:mLibrary,      top:53.0,bc:0x7effe0},
  {id:'circus',    name:'Цирк',        build:mCircus,    top:21.0,bc:0xff6a6a},
  {id:'gallery',   name:'Пассаж',      build:mGallery,   top:58.0,bc:0xf0f0ff},
];
// v69: габариты корпуса для деталей: [ширина, глубина, смещение центра по z, высота карниза]
const GRAND_DRESS={
  museum:[15,9.5,0,9.9], theater:[19,10,-1,7.7], church:[9,15,-1,8.15],
  station:[16,11,-2,8.3], townhall:[19,5,-5.5,7.6], university:[15,5,-5,7.9],
  palace:[21,4.5,-5.5,9.1], library:[12,12,-2,9.5], gallery:[21,7,-2,6.9]
};
let GCUR=0xffd86a; // v65: цвет текущего здания — им красятся верхние элементы (купола, шпили)
// slot 0 — главный квартал региона (qx1qz0), slot 1 — второй квартал (qx0qz1, 50%)
function grandBuilding(B,ox,oz,ix,iz,rng,slot){
  let gi=Math.floor(rng2(ix,iz,slot===0?5858:5859)()*GRAND_TYPES.length);
  if(SHOW_IDS.length&&SHOW_IDS[0]!=='all'){
    const id=SHOW_IDS[Math.floor(rng2(ix,iz,7717)()*SHOW_IDS.length)];
    const fi=GRAND_TYPES.findIndex(t=>t.id===id);
    if(fi>=0)gi=fi;
  } else if(SHOW_IDS[0]==='all'){
    const rx=Math.floor(ix/2);
    gi=((rx%10)+10)%10;
    if(slot===1)gi=(gi+5)%10;
  }
  GCUR=GRAND_TYPES[gi].bc||0xffd86a;
  // v74: здания строятся сразу в натуральную величину, без растяжения:
  // корпус ~50–60 м, окна и двери остаются человеческого масштаба.
  const cz=oz-2.0;
  const TB=newB(); TB.facVar=B.facVar;
  GRAND_TYPES[gi].build(TB,ox,cz,rng);
  mergeBuilder(B,TB);
  { // фундамент-терраса до нижней точки рельефа
    let lo=1e9;
    for(const q of[[-1,-1],[1,-1],[1,1],[-1,1]]) lo=Math.min(lo,terrainH(ox+q[0]*10.5,cz+q[1]*9.5));
    const dep=Math.max(1.2,GY-lo+1.2);
    // v85: плита под зданием была 0.6 м высотой — пешеходы «входили» в её край по колено.
    push(B.solid,BOX,0x94897a,ox,0.14-(dep+0.8)/2,cz,0,25.0,dep+0.8,23.0);
  }
  beacon(B,ox,GRAND_TYPES[gi].top,cz,GCUR);
}
// Сцена для выступлений
function stage(B,cx,cz,rng){
  push(B.solid,BOX,0x6a4a34,cx,0.5,cz,0,10,1.0,7);
  push(B.solid,BOX,0x8a6a4a,cx,1.05,cz,0,10,0.1,7);
  push(B.solid,BOX,0x4a3a30,cx-4.6,2.6,cz,0,0.6,3.4,7);
  push(B.emi,BOX,0xffd9a0,cx-4.75,2.8,cz,0,0.15,2.6,5.5);
  push(B.solid,BOX,0x2a2a34,cx-2.4,1.9,cz-3.4,0,1.1,1.9,1.1);
  push(B.solid,BOX,0x2a2a34,cx-2.4,1.9,cz+3.4,0,1.1,1.9,1.1);
  for(const dz of[-3.4,3.4]) push(B.solid,CYL5,0x7a6a5a,cx+4.4,3.1,cz+dz,0,0.16,4.4,0.16);
  push(B.solid,BOX,0x5a4a3a,cx+4.4,5.4,cz,0,0.5,0.5,7.4);
  garland(B,cx+4.4,5.1,cz-3.4,cx+4.4,5.1,cz+3.4,0.25,0.5,rng,FEST);
  garland(B,cx-4.4,3.6,cz-3.4,cx+4.4,3.6,cz-3.4,0.2,0.5,rng,FEST);
  garland(B,cx-4.4,3.6,cz+3.4,cx+4.4,3.6,cz+3.4,0.2,0.5,rng,FEST);
  pt(B,cx+4.4,5.8,cz,0xffe08a,2.2);
  push(B.solid,BOX,0x9a9a94,cx+5.4,0.25,cz,0,2.4,0.5,3);
  anchor(B,cx+4.4,4.6,cz);
  aabb(B,cx-4.6,cz,0.6,3.8);
  aabb(B,cx,cz,5.2,3.6);
}

// ═══════════════ v70: ВСЁ СТОИТ НА РЕЛЬЕФЕ ═══════════════
// Обёртка поднимает объект на высоту земли в его точке: сам объект строится как раньше
// (y=0 — его основание), а push/pushFlat/pt/anchor добавляют GY.
(function groundWrappers(){
  function gr(f){
    return function(B,x,z){
      const a=arguments;
      return withGround(x,z,function(){return f.apply(null,a);});
    };
  }
  building=gr(building); grandBuilding=gr(grandBuilding);
  lampPost=gr(lampPost); smallLamp=gr(smallLamp);
  firTree=gr(firTree); decidTree=gr(decidTree); bench=gr(bench); snowman=gr(snowman);
  monument=gr(monument); gazebo=gr(gazebo); tent=gr(tent); candyCane=gr(candyCane);
  binBox=gr(binBox); archway=gr(archway); parkedCar=gr(parkedCar);
  iceRink=gr(iceRink); slideHill=gr(slideHill); artObject=gr(artObject);
  fountain=gr(fountain); nutcracker=gr(nutcracker); stage=gr(stage);
})();

// Масштабирование построенного объекта (для крупных монументальных зданий):
// геометрия, свечения, якоря, препятствия и точки масштабируются вокруг (cx,y0,cz).
function scaleBuilder(TB,cx,cz,y0,kxz,ky){
  const sc=new THREE.Matrix4().makeScale(kxz,ky,kxz);
  const M=new THREE.Matrix4().makeTranslation(cx*(1-kxz),y0*(1-ky),cz*(1-kxz)).multiply(sc);
  const tr=(arr)=>{for(let i=0;i<arr.length;i+=3){
    arr[i]=cx+kxz*(arr[i]-cx); arr[i+1]=y0+ky*(arr[i+1]-y0); arr[i+2]=cz+kxz*(arr[i+2]-cz);
  }};
  for(const g of TB.solid)g.applyMatrix4(M);
  for(const g of TB.emi)g.applyMatrix4(M);
  for(const g of TB.pool)g.applyMatrix4(M);
  for(const k in TB.fac)for(const g of TB.fac[k])g.applyMatrix4(M);
  for(const k in TB.wtex)for(const g of TB.wtex[k])g.applyMatrix4(M);
  for(const k in TB.gtex)for(const g of TB.gtex[k])g.applyMatrix4(M);
  tr(TB.pp); tr(TB.bk);
  for(let i=0;i<TB.pp.length;i+=3){ /* pp/bk уже сдвинуты */ }
  for(const m of TB.meshes){m.position.applyMatrix4(M);m.scale.set(kxz,ky,1);}
  for(let i=0;i<TB.anchors.length;i+=3){
    TB.anchors[i]=cx+kxz*(TB.anchors[i]-cx);
    TB.anchors[i+1]*=ky;
    TB.anchors[i+2]=cz+kxz*(TB.anchors[i+2]-cz);
  }
  for(const a of TB.aabbs){
    a.x1=cx+kxz*(a.x1-cx); a.x2=cx+kxz*(a.x2-cx);
    a.z1=cz+kxz*(a.z1-cz); a.z2=cz+kxz*(a.z2-cz);
  }
  if(TB.lamps)for(let i=0;i<TB.lamps.length;i+=4){
    TB.lamps[i]=cx+kxz*(TB.lamps[i]-cx);
    TB.lamps[i+1]*=ky;
    TB.lamps[i+2]=cz+kxz*(TB.lamps[i+2]-cz);
  }
  for(const sp of TB.spots){
    sp.x=cx+kxz*(sp.x-cx); sp.z=cz+kxz*(sp.z-cz); sp.r*=kxz;
  }
  for(const t of TB.trees){t[0]=cx+kxz*(t[0]-cx);t[2]=cz+kxz*(t[2]-cz);t[1]*=kxz;}
}
// Перенос геометрии временного конструктора в чанк
function mergeBuilder(B,TB){
  for(const g of TB.solid)B.solid.push(g);
  for(const g of TB.emi)B.emi.push(g);
  for(const g of TB.pool)B.pool.push(g);
  for(const k in TB.fac){if(!B.fac[k])B.fac[k]=[];for(const g of TB.fac[k])B.fac[k].push(g);}
  for(const k in TB.wtex){if(!B.wtex[k])B.wtex[k]=[];for(const g of TB.wtex[k])B.wtex[k].push(g);}
  for(const k in TB.gtex){if(!B.gtex[k])B.gtex[k]=[];for(const g of TB.gtex[k])B.gtex[k].push(g);}
  // v80: pp/bk — по 3 числа на точку, ps/bks — по одному. Здесь оба цикла шли до TB.pp.length
  // с шагом 1, поэтому размеры дописывались втрое длиннее и уезжали относительно вершин:
  // у каждого огня, добавленного в чанк ПОСЛЕ этого слияния, size становился NaN.
  for(let i=0;i<TB.pp.length;i+=3){B.pp.push(TB.pp[i],TB.pp[i+1],TB.pp[i+2]);}
  for(let i=0;i<TB.pc.length;i++)B.pc.push(TB.pc[i]);
  for(let i=0;i<TB.ps.length;i++)B.ps.push(TB.ps[i]);
  for(let i=0;i<TB.bk.length;i+=3){B.bk.push(TB.bk[i],TB.bk[i+1],TB.bk[i+2]);}
  for(let i=0;i<TB.bkc.length;i++)B.bkc.push(TB.bkc[i]);
  for(let i=0;i<TB.bks.length;i++)B.bks.push(TB.bks[i]);
  for(const m of TB.meshes)B.meshes.push(m);
  for(const a of TB.anchors)B.anchors.push(a);
  if(TB.lamps)for(const a of TB.lamps)B.lamps.push(a);
  for(const a of TB.aabbs)B.aabbs.push(a);
  for(const sp of TB.spots)B.spots.push(sp);
  for(const t of TB.trees)B.trees.push(t);
}

// v80: страховка перед созданием атрибутов. Массивы огней обязаны совпадать по числу точек:
// если size короче позиций, длиннее или содержит нечисло/ноль, точка получает size=NaN,
// и GPU рисует спрайт неопределённого (обычно максимального) размера — «раздувающееся пятно».
const PT_SIZE_DEF=0.6;
function fixPointArrays(pos,col,siz){
  const n=pos.length/3; let fixed=0;
  if(siz.length>n)siz.length=n;
  while(col.length<n*3)col.push(1,1,1);
  for(let i=0;i<n;i++){
    if(siz.length<=i)siz.push(PT_SIZE_DEF);
    const v=siz[i];
    if(!(v>0)||v>1e4||v!==v){siz[i]=PT_SIZE_DEF;fixed++;}
  }
  if(fixed)console.warn('v80: point sizes repaired —',fixed);
  return fixed;
}

// ═══════════════════ BANNERS (текстуры с текстом) ═══════════════════
// ═══════════ v89: ЧАСЫ НА БАШНЯХ — время устройства (смартфона) ═══════════
// Раньше на башнях вокзала и ратуши висели пустые светящиеся диски, утопленные в каменную
// плиту, — они читались как непонятные окружности. Теперь это циферблат: стрелки рисуются
// на canvas по локальному времени телефона и обновляются раз в секунду.
const clockTex=(function(){
  const cv=document.createElement('canvas'); cv.width=256; cv.height=256;
  const tex=new THREE.CanvasTexture(cv);
  if(THREE.SRGBColorSpace!==undefined) tex.colorSpace=THREE.SRGBColorSpace;
  const g=cv.getContext('2d');
  function draw(){
    const now=new Date(), R=126;
    g.clearRect(0,0,256,256);
    g.fillStyle='#1b2230'; g.beginPath(); g.arc(128,128,R,0,Math.PI*2); g.fill();
    g.lineWidth=9; g.strokeStyle='#d8ccaa'; g.beginPath(); g.arc(128,128,R-5,0,Math.PI*2); g.stroke();
    for(let i=0;i<60;i++){
      const a=i/60*Math.PI*2, big=i%5===0;
      const r1=R-(big?30:18), r2=R-10;
      g.strokeStyle=big?'#ffe2ae':'#8c8272'; g.lineWidth=big?6:3;
      g.beginPath(); g.moveTo(128+Math.sin(a)*r1,128-Math.cos(a)*r1);
      g.lineTo(128+Math.sin(a)*r2,128-Math.cos(a)*r2); g.stroke();
    }
    const hh=now.getHours()%12, mm=now.getMinutes(), ss=now.getSeconds();
    const hand=(a,len,w,col)=>{g.strokeStyle=col;g.lineWidth=w;g.lineCap='round';
      g.beginPath();g.moveTo(128,128);g.lineTo(128+Math.sin(a)*len,128-Math.cos(a)*len);g.stroke();};
    hand((hh+mm/60)/12*Math.PI*2,60,11,'#ffe2ae');
    hand(mm/60*Math.PI*2,90,6,'#ffe2ae');
    hand(ss/60*Math.PI*2,98,3,'#ff6a5a');
    g.fillStyle='#ffe2ae'; g.beginPath(); g.arc(128,128,6,0,Math.PI*2); g.fill();
    tex.needsUpdate=true;
  }
  draw(); setInterval(draw,1000);
  return tex;
})();
// v90: каменный барабан под циферблатом. Раньше он строился как push(CYL20,...,0,r,0.60,r):
// ось цилиндра шла вертикально, поэтому из стены торчала ГОРИЗОНТАЛЬНАЯ круглая плита
// (диаметр 6.1 м, толщина 0.6) — именно её видно как «платформу из часов». Теперь ось
// барабана смотрит наружу: это вертикальный круглый медальон глубиной 0.6 м.
function clockDrum(B,x,y,z,ry,r,thick){
  push(B.solid,CYL20Z,0xd8ccaa,x,y,z,ry||0,r,r,thick===undefined?0.60:thick);
}
function addClock(B,x,y,z,ry,r){
  if(farMode)return;
  const m=new THREE.Mesh(new THREE.CircleGeometry(r,32),new THREE.MeshBasicMaterial({map:clockTex}));
  m.position.set(x,y+GY,z); m.rotation.y=ry; B.meshes.push(m);
}

const bannerCache=new Map();
function bannerMat(text,bg,fg){
  const key=text+bg+fg;
  if(bannerCache.has(key)) return bannerCache.get(key);
  const c=document.createElement('canvas'); c.width=256; c.height=64;
  const x=c.getContext('2d');
  x.fillStyle=bg; x.fillRect(0,0,256,64);
  x.strokeStyle='rgba(255,230,170,0.8)'; x.lineWidth=4; x.strokeRect(3,3,250,58);
  x.fillStyle=fg; x.font='bold 30px sans-serif'; x.textAlign='center'; x.textBaseline='middle';
  x.fillText(text,128,34);
  const tex=new THREE.CanvasTexture(c);
  const m=new THREE.MeshBasicMaterial({map:tex});
  bannerCache.set(key,m);
  return m;
}
function addBanner(B,x,y,z,ry,w,h,text,bg,fg){
  if(!farMode){
    const m=new THREE.Mesh(new THREE.PlaneGeometry(w,h),bannerMat(text,bg,fg));
    m.position.set(x,y+GY,z); m.rotation.y=ry;
    B.meshes.push(m);
  }
  pt(B,x,y+1.0,z,0xffd86a,0.22);
}

// ═══════════════════ BLOCK BUILDERS ═══════════════════
function buildCity(B,ox,oz,rng){
  GFOLLOW=1;
  const p=rng(),pa=rng();
  if(pa<0.26){ buildAlley(B,ox,oz,rng); return; }
  if(p<0.30){
    building(B,ox,oz,rand2(rng,16,19),rand2(rng,16,19),3+Math.floor(rng()*6),rng,true);
  } else if(p<0.58){
    const gap=3.2, half=(CORE-gap)/2;   // v94: было 2.4 — навесы двух домов не помещались
    const d1=rand2(rng,16,19), d2=rand2(rng,16,19);
    building(B,ox-half/2-gap/2,oz,half,d1,3+Math.floor(rng()*5),rng,true);
    building(B,ox+half/2+gap/2,oz,half,d2,3+Math.floor(rng()*6),rng,true);
    // узкий переулок с гирляндами: v48 — на стенах ОБЕИХ зданий (раньше только левая,
    // и на 0.4м ВНУТРИ стены — точки были спрятаны в геометрии)
    for(let i=0;i<3;i++){
      garland(B,ox-(gap/2-0.15),4.3+i*0.7,oz-d1/2+2,ox-(gap/2-0.15),4.3+i*0.7,oz+d1/2-2,0.12,0.7,rng,FEST);
      garland(B,ox+(gap/2-0.15),4.3+i*0.7,oz-d2/2+2,ox+(gap/2-0.15),4.3+i*0.7,oz+d2/2-2,0.12,0.7,rng,FEST);
    }
    // v94: мусорные вёдра из переулка убраны — они стояли в створе и мешали пройти
  } else if(p<0.82){
    const s=5.7;   // v94: было 5.2 — дома стояли вплотную, навесы пересекались
    for(const qx of[-1,1])for(const qz of[-1,1]){
      if(rng()<0.88)
        building(B,ox+qx*s,oz+qz*s,rand2(rng,7.4,8.6),rand2(rng,7.4,8.6),2+Math.floor(rng()*4),rng,true);
      else firTree(B,ox+qx*s,oz+qz*s,1.2,rng,true);
    }
    // v94: ведро убрано — стояло на перекрестье проходов и мешало пройти
  } else {
    building(B,ox-3.5,oz,12,rand2(rng,16,19),3+Math.floor(rng()*5),rng,true);
    building(B,ox+6.2,oz-5.8,6.6,7.6,2+Math.floor(rng()*3),rng,true);
    building(B,ox+6.2,oz+5.8,6.6,7.6,2+Math.floor(rng()*3),rng,true);
  }
}
function rand2(rng,a,b){return a+rng()*(b-a);}
function buildRes(B,ox,oz,rng){
  GFOLLOW=1;
  // забор по периметру
  const fenceP=(x,z)=>withGround(x,z,()=>{
    push(B.solid,BOX,0x7a6a52,x,0.5,z,0,0.14,1.0,0.14);
  });
  for(let i=-9;i<=9;i+=2.5){
    if(Math.abs(i)<1.6) continue;
    fenceP(ox+i,oz-9.7); fenceP(ox+i,oz+9.7);
    fenceP(ox-9.7,oz+i); fenceP(ox+9.7,oz+i);
  }
  withGround(ox,oz-9.7,()=>push(B.solid,BOX,0x6a5a44,ox,0.8,oz-9.7,0,19.4,0.1,0.08));
  withGround(ox,oz+9.7,()=>push(B.solid,BOX,0x6a5a44,ox,0.8,oz+9.7,0,19.4,0.1,0.08));
  const spots=[[-6,-6],[6,-6],[-6,6],[6,6],[0,-6],[0,6]];
  for(const [sx,sz] of spots){
    if(rng()<0.16) continue;
    const _gy=GY; GY=terrainH(ox+sx,oz+sz); // v70: дом стоит на своём уровне
    const fl=rng()<0.45?2:1, h=fl===2?6.6:3.5;
    const w=rand2(rng,5,7), d=rand2(rng,4.5,6.5);
    const col=pick([0xc4a07a,0xb8785a,0x9ab0a0,0xc4b08a,0x8a9ab4,0xb49a9a],rng);
    push(B.solid,BOX,col,ox+sx,h/2,oz+sz,0,w,h,d);
    const rc=pick(ROOF_COLORS,rng);
    push(B.solid,CONE4R,rc,ox+sx,h+0.85,oz+sz,0,w*0.82,1.7,d*0.82);
    push(B.solid,CONE4R,SNOW_TOP,ox+sx,h+1.45,oz+sz,0,w*0.6,0.8,d*0.6);
    push(B.solid,BOX,0x8a7a6a,ox+sx+w*0.25,h+1.6,oz+sz-d*0.2,0,0.6,1.2,0.6);
    // окна и дверь; v41: окна на ВСЕХ 4 сторонах — раньше были только на фасаде (+z),
    // с боков и сзади дом выглядел «без окон».
    // v44: фасадные окна — на основном rng (2 вызова/этаж, как до v41 — поток НЕ сдвинут,
    // расстановка дворовых елок/снеговиков/лавочек вернулась к прежней); 6 новых окон
    // (зад+бока) — на отдельном position-seeded rng, основной поток не трогают
    const wr=mulberry32(hash2i(Math.round(ox+sx),Math.round(oz+sz),4242));
    const wy=fl===2?[1.9,5.0]:[1.9];
    for(const yy of wy){
      for(const o of[-w*0.28,w*0.28]){
        push(B.emi,BOX,rng()<0.7?WARM:0x151b28,ox+sx+o,yy,oz+sz+d/2+0.04,0,0.9,1.1,0.06);
        push(B.emi,BOX,wr()<0.7?WARM:0x151b28,ox+sx+o,yy,oz+sz-d/2-0.04,0,0.9,1.1,0.06);
      }
      for(const o of[-d*0.28,d*0.28]){
        push(B.emi,BOX,wr()<0.7?WARM:0x151b28,ox+sx+w/2+0.04,yy,oz+sz+o,0,0.06,1.1,0.9);
        push(B.emi,BOX,wr()<0.7?WARM:0x151b28,ox+sx-w/2-0.04,yy,oz+sz+o,0,0.06,1.1,0.9);
      }
    }
    push(B.solid,BOX,0x4a3222,ox+sx,1.1,oz+sz-d/2-0.04,0,0.9,2.2,0.08);
    // ёлочная гирлянда по карнизу
    garland(B,ox+sx-w/2,h+0.35,oz+sz-d/2,ox+sx+w/2,h+0.35,oz+sz-d/2,0.1,0.6,rng,FEST);
    garland(B,ox+sx-w/2,h+0.35,oz+sz+d/2,ox+sx+w/2,h+0.35,oz+sz+d/2,0.1,0.6,rng,FEST);
    aabb(B,ox+sx,oz+sz,w/2+0.2,d/2+0.2);
    // двор: аксессуары со стороны центра квартала, с дистанцией между собой
    const fy=sz>=0?-1:1;
    const py=oz+sz+fy*rand2(rng,d/2+1.6,d/2+2.8);
    const yard=[];
    const slot=dx=>{
      const p=[ox+sx+dx,py];
      if(yard.some(q=>Math.hypot(q[0]-p[0],q[1]-p[1])<2.2)) return false;
      yard.push(p); return true;
    };
    if(rng()<0.5) for(const dx of[-2,0,2]) if(slot(dx)){ firTree(B,ox+sx+dx,py,rand2(rng,0.7,1.1),rng,rng()<0.7); break; }
    if(rng()<0.3) for(const dx of[-2,0,2]) if(slot(dx)){ snowman(B,ox+sx+dx,py,rng); break; }
    if(rng()<0.3) for(const dx of[-2,0,2]) if(slot(dx)){ candyCane(B,ox+sx+dx,py,rng); break; }
    GY=_gy;
  }
  lampPost(B,ox+rand2(rng,-8,8),oz+13.5,rng);
}
function buildPark(B,ox,oz,rng){
  GFOLLOW=1; // газон — часть общего горного рельефа
  // дорожки крестом + круг
  gFlat(B,0x9a98a8,ox,0.14,oz,20,3);
  gFlat(B,0x9a98a8,ox,0.14,oz,3,20);
  gFlat(B,0xa8a4b4,ox,0.15,oz,7.5,7.5);
  for(let i=0;i<8;i++){
    const a=i/8*TAU;
    gFlat(B,0x9a98a8,ox+Math.cos(a)*5.5,0.14,oz+Math.sin(a)*5.5,1.6,1.6);
  }
  // v69: арт-объекты на свободных площадках вокруг центра
  for(let i=0;i<8;i++){
    if(rng()<0.45)continue;
    const a=i/8*TAU, ax=ox+Math.cos(a)*5.5, az=oz+Math.sin(a)*5.5;
    if(spotFree(B,ax,az,1.5)) artObject(B,ax,az,rng);
  }
  const placed=[];
  const n=6+Math.floor(rng()*4);
  for(let i=0;i<n;i++){
    const a=rng()*TAU, rr=4+rng()*4;
    const tx=ox+Math.cos(a)*rr, tz=oz+Math.sin(a)*rr;
    if(Math.abs(tx-ox)<2.6&&Math.abs(tz-oz)>2.6) continue;
    if(Math.abs(tz-oz)<2.6&&Math.abs(tx-ox)>2.6) continue;
    if(placed.some(p=>Math.hypot(p[0]-tx,p[1]-tz)<3.4)) continue;
    placed.push([tx,tz]);
    if(rng()<0.55) firTree(B,tx,tz,rand2(rng,0.9,1.5),rng,rng()<0.5);
    else decidTree(B,tx,tz,rand2(rng,0.9,1.4),rng);
  }
  for(let i=0;i<3+Math.floor(rng()*3);i++){
    const a=rng()*TAU, rr=3.5+rng()*2.5;
    const bx=ox+Math.cos(a)*rr, bz=oz+Math.sin(a)*rr;
    if(placed.some(p=>Math.hypot(p[0]-bx,p[1]-bz)<3)) continue;
    bench(B,bx,bz,Math.round(rng()*4)*Math.PI/2,rng);
    placed.push([bx,bz]);
  }
  const c=rng();
  if(c<0.3) monument(B,ox,oz,rng);
  else if(c<0.5) gazebo(B,ox,oz,rng);
  else if(c<0.72){ firTree(B,ox,oz,1.9,rng,true); }
  else fountain(B,ox,oz,rng);
  for(let i=0;i<4;i++){
    const a=i/4*TAU+0.4;
    smallLamp(B,ox+Math.cos(a)*3.4,oz+Math.sin(a)*3.4);
  }
  // v48: гирлянды больше не висят в воздухе: периметр — между 4 фонарями (r=3.4, высота столбика 2.9),
  // лучи от центра — только когда в центре высокий объект (монумент/беседка/ель); у фонтана лучей нет
  const pl=[];for(let i=0;i<4;i++){const a=i/4*TAU+0.4;pl.push([ox+Math.cos(a)*3.4,oz+Math.sin(a)*3.4]);}
  for(let i=0;i<4;i++)garland(B,pl[i][0],2.9,pl[i][1],pl[(i+1)%4][0],2.9,pl[(i+1)%4][1],0.25,0.5,rng,FEST);
  if(c<0.72)for(let i=0;i<4;i++)garland(B,ox,4.0,oz,pl[i][0],2.95,pl[i][1],0.4,0.5,rng,FEST);
}
function buildBazaar(B,ox,oz,rng){
  GFOLLOW=1;
  const grid=[];
  // шаг сетки ≥ двух радиусов шатра (2×2.6×s) — иначе конусы перекрываются и мерцают
  for(const gx of[-6.8,0,6.8]) for(const gz of[-7.2,0,7.2]){
    const tx=ox+gx+rand2(rng,-0.35,0.35), tz=oz+gz+rand2(rng,-0.35,0.35);
    if(rng()<0.85){ tent(B,tx,tz,rng,rand2(rng,1.0,1.15),true); grid.push([tx,tz]); }
  }
  const free=(x,z,r)=>!grid.some(g=>Math.hypot(g[0]-x,g[1]-z)<r);
  // ряды огней над проходами
  garland(B,ox-9.5,4.6,oz-3.5,ox+9.5,4.6,oz-3.5,0.6,0.7,rng,FEST);
  garland(B,ox-9.5,4.6,oz+3.5,ox+9.5,4.6,oz+3.5,0.6,0.7,rng,FEST);
  garland(B,ox-3.5,4.6,oz-9.5,ox-3.5,4.6,oz+9.5,0.6,0.7,rng,FEST);
  garland(B,ox+3.5,4.6,oz-9.5,ox+3.5,4.6,oz+9.5,0.6,0.7,rng,FEST);
  for(let i=0;i<4;i++){
    const cx2=ox+rand2(rng,-8.5,8.5), cz2=oz+rand2(rng,-8.5,8.5);
    if(!free(cx2,cz2,4.2)) continue;
    withGround(cx2,cz2,()=>{
      push(B.solid,BOX,0x8a6a44,cx2,0.35,cz2,0,1.1,0.7,1.1);
      push(B.solid,BOX,0x9a7a54,cx2,0.9,cz2,0,0.9,0.35,0.9);
    });
  }
  if(rng()<0.6){
    const fx=ox+rand2(rng,-8.5,8.5), fz=oz+rand2(rng,-8.5,8.5);
    if(free(fx,fz,4.6)) firTree(B,fx,fz,1.2,rng,true);
  }
  // гирлянда по периметру между угловыми столбами (фонари ±13.5 из buildGroundRoads) в 2 яруса
  garland(B,ox-13.5,3.6,oz-13.5,ox+13.5,3.6,oz-13.5,0.8,0.7,rng,FEST);
  garland(B,ox-13.5,3.6,oz+13.5,ox+13.5,3.6,oz+13.5,0.8,0.7,rng,FEST);
  garland(B,ox-13.5,3.6,oz-13.5,ox-13.5,3.6,oz+13.5,0.8,0.7,rng,FEST);
  garland(B,ox+13.5,3.6,oz-13.5,ox+13.5,3.6,oz+13.5,0.8,0.7,rng,FEST);
  // v48: второй ярус — больше огней над базаром
  garland(B,ox-13.5,4.7,oz-13.5,ox+13.5,4.7,oz-13.5,0.9,0.8,rng,FEST);
  garland(B,ox-13.5,4.7,oz+13.5,ox+13.5,4.7,oz+13.5,0.9,0.8,rng,FEST);
  garland(B,ox-13.5,4.7,oz-13.5,ox-13.5,4.7,oz+13.5,0.9,0.8,rng,FEST);
  garland(B,ox+13.5,4.7,oz-13.5,ox+13.5,4.7,oz+13.5,0.9,0.8,rng,FEST);
}
function buildPlaza(B,ox,oz,rng){
  GFOLLOW=1;
  for(let gx=0;gx<4;gx++)for(let gz=0;gz<4;gz++){
    gFlat(B,(gx+gz)%2?0x84869a:0x74768c,ox-6.9+gx*4.6,0.14,oz-6.9+gz*4.6,4.6,4.6);
  }
  // v69: на площади — каток, ледяная горка, монумент или фонтан
  const cpi=rng2(Math.round(ox/CELL),Math.round(oz/CELL),6969)();
  if(cpi<0.24) iceRink(B,ox,oz-0.4,9.4,13.0,rng);
  else if(cpi<0.46) slideHill(B,ox,oz+0.6,Math.PI,rng);
  else if(cpi<0.72) monument(B,ox,oz,rng);
  else fountain(B,ox,oz,rng);
  for(const [qx,qz] of[[-8,-8],[8,-8],[-8,8],[8,8]]){
    firTree(B,ox+qx,oz+qz,rand2(rng,1.1,1.6),rng,true);
    bench(B,ox+qx*0.8,oz+qz*0.8,Math.atan2(-qx,-qz),rng);
  }
  // v48: периметр площади — гирлянда от фонарей к ёлкам и между ёлками (концы на реальных объектах,
  // раньше диагонали висели в воздухе)
  garland(B,ox,3.9,oz-9,ox+8,3.2,oz-8,0.2,0.6,rng,FEST);
  garland(B,ox+8,3.2,oz-8,ox+8,3.2,oz+8,0.2,0.6,rng,FEST);
  garland(B,ox+8,3.2,oz+8,ox,3.9,oz+9,0.2,0.6,rng,FEST);
  garland(B,ox,3.9,oz+9,ox-8,3.2,oz+8,0.2,0.6,rng,FEST);
  garland(B,ox-8,3.2,oz+8,ox-8,3.2,oz-8,0.2,0.6,rng,FEST);
  garland(B,ox-8,3.2,oz-8,ox,3.9,oz-9,0.2,0.6,rng,FEST);
  lampPost(B,ox,oz-9,rng); lampPost(B,ox,oz+9,rng);
}
// ГРАНД-ПЛОЩАДЬ: монументальное здание, сцена, огромная ёлка, палаточный базар
function buildGrand(B,ox,oz,ix,iz,rng){
  GFOLLOW=1;
  for(let gx=0;gx<4;gx++)for(let gz=0;gz<4;gz++){
    gFlat(B,(gx+gz)%2?0x8a8ca0:0x76788e,ox-6.9+gx*4.6,0.14,oz-6.9+gz*4.6,4.6,4.6);
    if(rng()<0.3) gFlat(B,0xe2e8f6,ox-6.9+gx*4.6+rand2(rng,-1.5,1.5),0.16,oz-6.9+gz*4.6+rand2(rng,-1.5,1.5),rand2(rng,1,3),rand2(rng,1,3));
  }
  const qx=ix&1, qz=iz&1;
  const freeQ=(qx===0&&qz===1&&!(SHOW_IDS.length||rng2(ix,iz,5859)()<0.5));
  const gq2=freeQ?rng2(ix,iz,6861)():1;
  if(qx===1&&qz===1){
    // огромная ёлка
    const tx=ox, tz=oz;
    const _gyT=GY; GY=terrainH(tx,tz);
    push(B.solid,CYL5,0x4a3020,tx,1.6,tz,0,0.75,3.2,0.75);
    aabb(B,tx,tz,1.0,1.0);   // v66: ствол огромной ёлки (нижние ярусы начинаются выше головы)
    let y=2.4;
    const radii=[4.6,3.8,3.0,2.2,1.4];
    for(let i=0;i<5;i++){
      const h=2.8;
      push(B.solid,CONE6,i%2?0x1c4a2a:0x19422a,tx,y+h*0.4,tz,i*0.4,radii[i],h,radii[i]);
      push(B.solid,CONE6,SNOW_TOP,tx,y+h*0.85,tz,i*0.4,radii[i]*0.8,0.6,radii[i]*0.8);
      y+=h*0.62;
    }
    // v67: верхушка огромной ёлки — фонарь той же техники, что и голова уличного фонаря:
    // самосветящаяся колба в MAT_EMISSIVE (не зависит от освещения сцены) + тёмный колпак + два слоя ореола.
    pushNC(B.solid,CYL5,0x2a3a30,tx,y+1.72,tz,0,0.78,0.30,0.78); // колпак фонаря
    pushNC(B.emi,SPH,WARM,tx,y+1.10,tz,0,0.66,0.66,0.66);        // колба: тот же материал и цвет, что у фонаря
    pt(B,tx,y+1.18,tz,WARM,3.6);                                 // v75: ореол в масштабе фонаря, а не диск на пол экрана
    pt(B,tx,y+1.18,tz,WARM2,1.6);                                // горячее ядро
    helixLights(B,tx,tz,2.6,y+0.4,4.2,0.5,6,rng);
    for(let i=0;i<10;i++){
      const a=rng()*TAU, rr=5+rng()*1.3;
      const px2=tx+Math.cos(a)*rr, pz2=tz+Math.sin(a)*rr;
      const s2=rand2(rng,0.7,1.4);
      const pc=pick([0xc43a3a,0x2e6ac4,0xd4c04a,0x2e7a4a,0x8a3ac4],rng);
      push(B.solid,BOX,pc,px2,s2*0.55,pz2,rng(),s2,s2,s2);
      push(B.solid,BOX,0xffe9b0,px2,s2*1.05,pz2,rng()*0.3,s2*1.02,s2*0.12,s2*0.2);
      push(B.solid,BOX,0xffe9b0,px2,s2*1.05,pz2,rng()*0.3+Math.PI/2,s2*0.2,s2*0.12,s2*1.02);
    }
    for(let i=0;i<4;i++){
      const a=i/4*TAU+0.8;
      nutcracker(B,tx+Math.cos(a)*8.0,tz+Math.sin(a)*8.0,rng);
      candyCane(B,tx+Math.cos(a+0.5)*9.0,tz+Math.sin(a+0.5)*9.0,rng);
    }
    anchor(B,tx,10,tz);
    GY=_gyT;
  } else if(qx===1&&qz===0){
    // v59: монументальные здания — 10 типов (реестр GRAND_TYPES), каждый со своим именем
    grandBuilding(B,ox,oz,ix,iz,rng,0);
  } else if(qx===0&&qz===0){
    stage(B,ox-3.5,oz,rng);
  } else {
    // v59: во втором «городском» квадранте — 50% ещё одно большое здание, иначе беседка
    if(SHOW_IDS.length||rng2(ix,iz,5859)()<0.5) grandBuilding(B,ox,oz,ix,iz,rng,1); // v65: в тестовом режиме здание всегда
    else if(gq2<0.34) iceRink(B,ox,oz,12,17,rng);          // v69: каток на площади
    else if(gq2<0.68) slideHill(B,ox,oz,Math.PI,rng);      // v69: ледяная горка
    else gazebo(B,ox,oz,rng);
  }
  // палаточные ряды по свободным местам
  const treeQ=(ix&1)===1&&(iz&1)===1;
  const monQ=(ix&1)===1&&(iz&1)===0;
  const stageQ=(ix&1)===0&&(iz&1)===0;
  // v59: квадрант (0,1) теперь может быть зданием (слот 1) — палатки там не ставим
  const bldQ=(ix&1)===0&&(iz&1)===1&&(SHOW_IDS.length||rng2(ix,iz,5859)()<0.5); // v65: согласовано с dispatch
  let spots;
  if(treeQ||monQ||bldQ) spots=[];
  else if(freeQ&&gq2<0.68) spots=[]; // v69: на катке/горке палатки не ставим
  else if(stageQ) spots=[[0,7],[6.5,7],[-6.5,7],[6.5,-7],[-6.5,-7]];
  else spots=[[6.5,0],[-6.5,6.5],[0,6.5],[0,-6.5],[-6.5,0],[6.5,6.5],[6.5,-6.5],[-6.5,-6.5]];
  let placed=0;
  for(const [sx,sz] of spots){
    if(placed>=5) break;
    if(rng()<0.75){
      tent(B,ox+sx,oz+sz,rng,stageQ?rand2(rng,1.15,1.25):rand2(rng,1.2,1.35),true);
      placed++;
    }
  }
  // v83: ворота по краям городского квартала убраны совсем (по просьбе: они стояли
  // у каждого монументального здания и были видны как отдельные арки в воздухе).
  // Арки-столбы на входах в переулки (buildAlley) остались.
  // v48: гирлянды на реальных опорах. Кольцо по 4 фонарям площади (±13.5 из buildGroundRoads);
  // в квартале гигантской ёлки (treeQ) — лучи от вершины ёлки к фонарям. Диагонали «в воздухе»
  // и линии, клиппующие монументальное здание/беседку, убраны.
  // v75: если в центре стоит монументальное здание, кольцо на ±13.5 м идёт вплотную к его стенам
  // (терраса 25×23 м) и читается как «светящееся кольцо вокруг здания», сквозь которое не видно стен.
  // В этом квартале кольцо не вешаем — остаются только фонари по углам площади.
  const gq=[[13.5,13.5],[-13.5,13.5],[-13.5,-13.5],[13.5,-13.5]];
  const bldHere=(qx===1&&qz===0)||(qx===0&&qz===1&&(SHOW_IDS.length||rng2(ix,iz,5859)()<0.5));
  const ringOK=!bldHere;
  if(ringOK)for(let i=0;i<4;i++)garland(B,ox+gq[i][0],5.0,oz+gq[i][1],ox+gq[(i+1)%4][0],5.0,oz+gq[(i+1)%4][1],0.7,0.9,rng,FEST);
  if(treeQ)for(let i=0;i<4;i++)garland(B,ox,10.5,oz,ox+gq[i][0],4.8,oz+gq[i][1],1.2,0.9,rng,FEST);
  if(qx===0&&qz===0){
    garland(B,ox-15,5.5,oz,ox,5.5,oz-15,1.0,0.8,rng,FEST);
  }
}
// БОЛЬШОЙ ПАРК (2x2 квартала)
function buildBigPark(B,ox,oz,ix,iz,rng){
  GFOLLOW=1;
  gFlat(B,0x9a98a8,ox,0.14,oz,20,3);
  gFlat(B,0x9a98a8,ox,0.14,oz,3,20);
  const qx=ix&1, qz=iz&1;
  if(qx===1&&qz===1) gazebo(B,ox,oz,rng);
  else if(qx===0&&qz===0) monument(B,ox,oz,rng);
  else if(qx===1&&qz===0){
    iceRink(B,ox+2.5,oz+1.5,11.5,8.6,rng); // v69: настоящий каток вместо нарисованного пятна льда
  } else {
    for(let i=0;i<3;i++) tent(B,ox-7+i*7,oz-4,rng,1.15,true);
    garland(B,ox-8,4.4,oz+2,ox+8,4.4,oz+2,0.7,0.7,rng,FEST);
  }
  const tentSpots=[-7,0,7];
  const placed=[];
  const n=8+Math.floor(rng()*4);
  for(let i=0;i<n;i++){
    const a=rng()*TAU, rr=3+rng()*4.5;
    const tx=ox+Math.cos(a)*rr, tz=oz+Math.sin(a)*rr;
    if(qx===1&&qz===0&&Math.hypot(tx-ox-3,tz-oz-2)<6) continue;
    if((qx===1&&qz===1)||(qx===0&&qz===0)){
      if(Math.hypot(tx-ox,tz-oz)<5.5) continue;
    } else if(qx===0&&qz===1){
      if(tentSpots.some(t=>Math.hypot(tx-(ox+t),tz-(oz-4))<4.6)) continue;
    }
    if(placed.some(p=>Math.hypot(p[0]-tx,p[1]-tz)<3.4)) continue;
    placed.push([tx,tz]);
    if(rng()<0.5) firTree(B,tx,tz,rand2(rng,1.0,1.6),rng,rng()<0.6);
    else decidTree(B,tx,tz,rand2(rng,1.0,1.5),rng);
  }
  for(let i=0;i<4;i++){
    const a=rng()*TAU, rr=3.5+rng()*3;
    const bx=ox+Math.cos(a)*rr, bz=oz+Math.sin(a)*rr;
    if(placed.some(p=>Math.hypot(p[0]-bx,p[1]-bz)<3)) continue;
    bench(B,bx,bz,Math.round(rng()*4)*Math.PI/2,rng);
    placed.push([bx,bz]);
  }
  // v48: угловые столбики + кольцо гирлянд между ними (концы на реальных столбах; раньше 3 гирлянды
  // натягивались между случайными точками и висели в воздухе)
  for(const [pxx,pzz] of[[-9,-9],[9,-9],[-9,9],[9,9]]){
    withGround(ox+pxx,oz+pzz,()=>{
      push(B.solid,CYL5,0x6a5a44,ox+pxx,1.6,oz+pzz,0,0.09,3.2,0.09);
    });
    aabb(B,ox+pxx,oz+pzz,0.30,0.30);   // v66: столбик гирлянды — препятствие
  }
  garland(B,ox-9,3.1,oz-9,ox+9,3.1,oz-9,0.6,0.8,rng,FEST);
  garland(B,ox-9,3.1,oz+9,ox+9,3.1,oz+9,0.6,0.8,rng,FEST);
  garland(B,ox-9,3.1,oz-9,ox-9,3.1,oz+9,0.6,0.8,rng,FEST);
  garland(B,ox+9,3.1,oz-9,ox+9,3.1,oz+9,0.6,0.8,rng,FEST);
  for(let i=0;i<3;i++){
    smallLamp(B,ox+rand2(rng,-9,9),oz+rand2(rng,-9,9));
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// v113: ПЕРЕУЛКИ — ОДНА СИСТЕМА ВМЕСТО «ЗАПЛАТОК»
// ---------------------------------------------------------------------------
// Всё, что ниже, строится по одной модели — и геометрия, и навигация, и машины:
//
//  1) ПЕРЕУЛОК — ПРОХОД СКВОЗЬ КВАРТАЛ. Закрытый отрезок улицы перестаёт быть
//     дорогой: на его месте дома, между ними мостовая. Две полосы по сторонам
//     переулка СЛИВАЮТСЯ в один квартал — дома занимают всё от фасада до кромки
//     квартала (12 м от оси), поэтому бывший тротуар улицы не «висит» за домами,
//     а сам переулок получает нормальные тротуары у фасадов.
//
//  2) СЕЧЕНИЕ ПЕРЕУЛКА одно на всей длине: мостовая 3.4 м · бордюр 0.16 ·
//     тротуар 1.2 м · фасад. Дома больше не стоят «прямо в брусчатке».
//
//  3) ПЕРЕКРЁСТОК. Если переулок продолжается на другую сторону, перекрёсток
//     ЗАСТРАИВАЕТСЯ вокруг мостовой, а поперечная улица упирается в него тупиком.
//     Поэтому нет ни брусчатки «через дорогу», ни «переулок — дорога — переулок»:
//     переулок непрерывен, а улицы его обрывают.
//     Если переулок кончается у живой улицы — мостовая кончается у ЕЁ ТРОТУАРА:
//     бордюр и тротуар улицы проходят через створ переулка непрерывно.
//
//  4) БРУСЧАТКА — одна текстура в мировых координатах (uv = метры), поэтому
//     мостовая, пятно перекрёстка и устье стыкуются без шва и сдвига рисунка.
//
//  5) Ось переулка — общая кривая линии, но к перекрёсткам она выпрямляется в ось,
//     поэтому мостовая входит в перекрёсток ровно (без излома и «сдвинутых» стен).
// ═══════════════════════════════════════════════════════════════════════════
const AL_BLOCK=6;           // отрезков в квартале переулка (6 × 44 = 264 м)
const AL_P=0.17;            // доля кварталов линии, отданных переулку
const AL_CONT=0.42;         // шанс продолжить цепочку в следующий квартал
const AL_MAXBLK=10;         // предохранитель длины цепочки
const AL_LANE=1.70;         // полуширина мостовой (3.4 м)
const AL_KERB=0.16;         // бордюрный камень вдоль мостовой
const AL_WALK=1.20;         // тротуар перед домами
const AL_FACE=AL_LANE+AL_KERB+AL_WALK;   // 3.06 — линия фасада от оси
const AL_DEPTH=12.0;        // дом до кромки квартала (бывший тротуар улицы: 9..12)
const AL_JDEPTH=8.0;        // дом в створе перекрёстка — до кромки бывшей проезжей части
const AL_MOUTH=4.05;        // отступ фасада от торца у живой улицы (её тротуар 9..12)
const ALLEY_PAV_T=1.0;      // тайл брусчатки, м
const ALLEY_KERB=0x9a8a6a;  // бордюрный камень мостовой
const ALLEY_GARLAND=0x5a6cb4;
const ALLEY_PT=0xcfe0ff;
const AL_SW_COL=0x93a0b4;   // бордюр улицы (как в buildGroundRoads)
const stripCache=new Map();
const alleyCache=new Map();

// v100: пологий уклон — по нему идёт ровная «полка»-дорога, на ней можно застраивать.
// крутой уклон (>0.09) — дорога сама идёт в гору/вниз, застраивать её нельзя.
function stripGradeOk(axis,k,seg){
  const u0=seg*CELL-14, u1=seg*CELL+14;
  const rc=k*CELL+22;
  let maxg=0;
  for(let t=0;t<=4;t++){
    const u=u0+(u1-u0)*t/4;
    const x=axis==='z'?rc:u, z=axis==='z'?u:rc;
    const e=0.9;
    const gx=(terrainH(x+e,z)-terrainH(x-e,z))/(2*e);
    const gz=(terrainH(x,z+e)-terrainH(x,z-e))/(2*e);
    const gl=Math.hypot(gx,gz);
    if(gl>maxg)maxg=gl;
  }
  return maxg<=0.09;
}
function alHash(axis,k,blk){ return hash2i(axis==='x'?917:913,k*7919+blk*131,5151); }
// квартал линии входит в переулок, если он «стартовый» (AL_P) или продолжает предыдущий (AL_CONT)
function alPlan(axis,k,seg){
  const blk=Math.floor(seg/AL_BLOCK);
  const key=(axis==='x'?'x':'z')+k+','+blk;
  const cv=alleyCache.get(key);
  if(cv!==undefined)return cv;
  let out=false,b=blk;
  for(let i=0;i<AL_MAXBLK;i++){
    const h=alHash(axis,k,b);
    if((h&1023)<AL_P*1024){out=true;break;}
    const hp=alHash(axis,k,b-1);
    if(((hp>>>20)&1023)>=AL_CONT*1024)break;
    b--;
  }
  if(alleyCache.size>40000)alleyCache.clear();
  alleyCache.set(key,out);
  return out;
}
// Ось переулка: три волны разной длины, фаза — от номера линии (кривая одна на всю
// улицу). v113: у перекрёстков ось выпрямляется к 0, чтобы мостовая входила в
// перекрёсток ровно и стыковалась с его прямым пятном без излома.
function alleyBy(axis,k,u){
  const ph=(hash2i(axis==='x'?661:997,k,3141)%4096)/4096*TAU;
  const raw=1.72*Math.sin(u*0.043+ph)+0.60*Math.sin(u*0.117+ph*1.7)+0.20*Math.sin(u*0.283+ph*2.3);
  const d=Math.abs(u-Math.round(u/CELL)*CELL);
  let w=clamp((14-d)/4.5,0,1); w=w*w*(3-2*w);
  return raw*w;
}
function alleyC(axis,u,k){ return alleyBy(axis,k,u); }
// поперёк оси переулка (0 = на оси)
function alleyLat(axis,x,z,k){
  const rc=k*CELL+22;
  return axis==='z'?x-(rc+alleyC('z',z,k)):z-(rc+alleyC('x',x,k));
}
function stripBuildable(axis,k,seg){
  if(Math.abs(k)<=1&&Math.abs(seg)<=1)return false;       // у старта мира — обычная сетка
  if(axis==='z'?isPedZ(k,seg):isPedX(k,seg))return false; // пешеходную улицу не застраиваем
  for(let d2=0;d2<2;d2++){
    const cx2=axis==='z'?k+d2:seg, cz2=axis==='z'?seg:k+d2;
    if(cellType(cx2,cz2)==='grand')return false;          // площадь с монументом
    if(cellGrade(cx2,cz2)>0.14)return false;              // эскарп
  }
  return stripGradeOk(axis,k,seg);
}
// отрезок застроен (дома вместо проезжей части)
function roadClosed(axis,k,seg){
  const key=(axis==='x'?'x':'z')+k+','+seg;
  const cv=stripCache.get(key);
  if(cv!==undefined)return cv;
  const out=alPlan(axis,k,seg)&&stripBuildable(axis,k,seg);
  if(stripCache.size>40000)stripCache.clear();
  stripCache.set(key,out);
  return out;
}
// ── перекрёстки ────────────────────────────────────────────────────────────
// (kz,jx) — точка пересечения линии Z (x=kz*CELL+22) и линии X (z=jx*CELL+22).
// Переулок ПРОХОДИТ перекрёсток насквозь, если застроены отрезки с обеих сторон.
function alCrossZ(kz,jx){ return roadClosed('z',kz,jx)&&roadClosed('z',kz,jx+1); }
function alCrossX(jx,kz){ return roadClosed('x',jx,kz)&&roadClosed('x',jx,kz+1); }
function alTouchZ(kz,jx){ return roadClosed('z',kz,jx)||roadClosed('z',kz,jx+1); }
function alTouchX(jx,kz){ return roadClosed('x',jx,kz)||roadClosed('x',jx,kz+1); }
// перекрёсток занят переулком: на нём нет проезжей части, поперечная улица — тупик
function juncFilled(kz,jx){ return alCrossZ(kz,jx)||alCrossX(jx,kz); }
// тип торца отрезка: 'junc' — застроенный перекрёсток, 'ped' — пешеходная зона,
// 'road' — живая улица (нужен её тротуар поперёк створа)
function stripEndKind(axis,k,seg,dir){
  const s=seg+(dir>0?0:-1);
  const kz=axis==='z'?k:s, jx=axis==='z'?s:k;
  if(juncFilled(kz,jx))return 'junc';
  const ped=axis==='z'?(isPedX(jx,kz)||isPedX(jx,kz+1)):(isPedZ(jx,kz)||isPedZ(jx,kz+1));
  return ped?'ped':'road';
}
// v115: у торца отрезка в этом углу открывается УСТЬЕ переулка на живую улицу
// (stripEndKind==='road' + сам отрезок застроен). Именно перед таким устьем зебра не нужна.
function alMouthZ(kz,jx){ return roadClosed('z',kz,jx)&&stripEndKind('z',kz,jx,1)==='road'; }
function alMouthX(jx,kz){ return roadClosed('x',jx,kz)&&stripEndKind('x',jx,kz,1)==='road'; }
// что в точке: 0 — не переулок, 1 — проход (мостовая/тротуар/устье/перекрёсток),
// 3 — дом переулка (стена). Одна функция и для геометрии, и для навигации.
function alleySurf(x,z){
  {
    const k=Math.round((x-22)/CELL), rc=k*CELL+22, av=Math.abs(x-rc);
    if(av<=AL_DEPTH+3){
      // v113: расстояние считаем ОТ ОСИ ПЕРЕУЛКА (кривой), а не от прямой линии:
      // иначе у изгиба тротуар у фасада попадал в «стену», а угол мостовой — наружу.
      const lat=Math.abs(x-(rc+alleyC('z',z,k)));
      const s=Math.round(z/CELL), d=Math.abs(z-s*CELL);
      const j=Math.round((z-22)/CELL), jd=Math.abs(z-(j*CELL+22));
      if(d<=14&&roadClosed('z',k,s)){
        if(jd<=AL_JDEPTH+AL_MOUTH)return lat<=AL_DEPTH?1:0;   // устье: весь створ проходим
        return lat<=AL_FACE?1:3;
      }
      if(jd<=AL_JDEPTH&&juncFilled(k,j))return (lat<=AL_FACE||jd<=AL_FACE)?1:3;
    }
  }
  {
    const k=Math.round((z-22)/CELL), rc=k*CELL+22, av=Math.abs(z-rc);
    if(av<=AL_DEPTH+3){
      const lat=Math.abs(z-(rc+alleyC('x',x,k)));
      const s=Math.round(x/CELL), d=Math.abs(x-s*CELL);
      const j=Math.round((x-22)/CELL), jd=Math.abs(x-(j*CELL+22));
      if(d<=14&&roadClosed('x',k,s)){
        if(jd<=AL_JDEPTH+AL_MOUTH)return lat<=AL_DEPTH?1:0;
        return lat<=AL_FACE?1:3;
      }
      if(jd<=AL_JDEPTH&&juncFilled(j,k))return (lat<=AL_FACE||jd<=AL_FACE)?1:3;
    }
  }
  return 0;
}
function stripWalk(x,z){ return alleySurf(x,z)===1; }
function roadStripAt(x,z){ return alleySurf(x,z)===3; }

// ── мелкие помощники геометрии (в мировых координатах, без поворота) ────────
function gFlatRect(B,color,x0,z0,x1,z1,y){
  const sx=Math.abs(x1-x0), sz=Math.abs(z1-z0);
  if(sx<0.02||sz<0.02)return;
  gFlat(B,color,(x0+x1)/2,y,(z0+z1)/2,sx,sz,0);
}
function gTexRect(B,id,x0,z0,x1,z1,y,wuv,tile){
  const sx=Math.abs(x1-x0), sz=Math.abs(z1-z0);
  if(sx<0.02||sz<0.02)return;
  const t=tile||2.5;
  gTex(B,id,(x0+x1)/2,y,(z0+z1)/2,sx,sz,0,wuv?0:sx/t,wuv?0:sz/t,wuv,t);
}

// ═══════════ РЯД ДОМОВ ПОЛОСЫ + МОСТОВАЯ ═══════════
// Дома ставит каждая ячейка на своей половине полосы; мостовую и убранство —
// только «владелец» (восточная/северная ячейка пары), чтобы не было дублей.
function buildStrip(B,ox,oz,axis,k,seg,rng,ownTread){
  const rc=k*CELL+22;
  const u0=seg*CELL-14, u1=seg*CELL+14;
  const side=((axis==='z'?ox:oz)-rc)<0?-1:1;
  const W=(v,u)=>axis==='z'?[rc+v,u]:[u,rc+v];
  const eB=stripEndKind(axis,k,seg,-1), eE=stripEndKind(axis,k,seg,1);
  const uA=u0+(eB==='junc'?0:AL_MOUTH), uB=u1-(eE==='junc'?0:AL_MOUTH);
  const row=[];
  if(uB-uA>3.2){
    const nb=Math.max(1,Math.round((uB-uA)/8.4));
    const st=(uB-uA)/nb;
    for(let i=0;i<nb;i++){
      const ua=uA+i*st+0.15, ub=uA+(i+1)*st-0.15;
      if(ub-ua<2.6)continue;
      let cMin=1e9,cMax=-1e9;
      for(let t=0;t<=4;t++){
        const c=alleyC(axis,ua+(ub-ua)*t/4,k);
        if(c<cMin)cMin=c; if(c>cMax)cMax=c;
      }
      const wallV=side<0?cMin-AL_FACE:cMax+AL_FACE;
      const dep=side<0?(wallV+AL_DEPTH):(AL_DEPTH-wallV);
      if(dep<3.0)continue;
      const vMid=side<0?(-AL_DEPTH+wallV)/2:(AL_DEPTH+wallV)/2;
      const p=W(vMid,(ua+ub)/2);
      const fl=2+Math.floor(rng()*4);
      // shops=true — витрины в переулок, noAwn=true — без навесов (переулок узкий)
      withGround(p[0],p[1],()=>{
        if(axis==='z')building(B,p[0],p[1],dep,ub-ua,fl,rng,true,true);
        else building(B,p[0],p[1],ub-ua,dep,fl,rng,true,true);
      });
      row.push([ua,ub,wallV]);
    }
  }
  if(ownTread){
    const tA=u0+(eB==='road'?AL_MOUTH:0), tB=u1-(eE==='road'?AL_MOUTH:0);
    buildAlleyTread(B,axis,k,tA,tB,rng);
    if(eB==='road')buildAlleyApron(B,axis,k,u0,1,1,rng);
    if(eE==='road')buildAlleyApron(B,axis,k,u1,-1,1,rng);
    if(eB==='ped')buildAlleyApron(B,axis,k,u0,1,2,rng);
    if(eE==='ped')buildAlleyApron(B,axis,k,u1,-1,2,rng);
    // точка интереса — переулок должен быть живым
    const um=(tA+tB)/2, c=alleyC(axis,um,k), q=W(c,um);
    regSpot(B,q[0],q[1],'alley',1.5,1.5);
  }
  // бра на стенах переулка — только если точечные света вообще включены
  if((CFG.lightN|0)>0&&row.length){
    for(const uu of[u0+8.5,u1-8.5]){
      let rr=null;
      for(const r of row)if(uu>=r[0]&&uu<=r[1]){rr=r;break;}
      if(!rr)continue;
      const c=alleyC(axis,uu,k);
      const sgn=rr[2]>c?1:-1;
      const l=W(c+sgn*(AL_FACE+0.06),uu);
      push(B.solid,BOX,0x2a2a33,l[0],3.34,l[1],0,0.14,0.26,0.14);
      pushNC(B.emi,SPH,ALLEY_PT,l[0],3.2,l[1],0,0.12,0.12,0.12);
      pt(B,l[0],3.2,l[1],ALLEY_PT,1.5);
      lap(B,l[0],3.2,l[1],2);
    }
  }
}
// Мостовая переулка: брусчатка в мировых координатах (без шва), бордюр и тротуар
// вдоль фасадов. Плиты идут по кривой оси; к перекрёсткам ось уже прямая (см. alleyBy).
function buildAlleyTread(B,axis,k,tA,tB,rng){
  const rc=k*CELL+22;
  const W=(v,u)=>axis==='z'?[rc+v,u]:[u,rc+v];
  // v114: ОДНА текстура мостовой на ВЕСЬ застроенный отрезок (от фасада до фасада,
  // 2*AL_FACE поперёк, tA..tB вдоль), а не набор продольных плит — никаких стыков/косяков
  // на поворотах и границах сегментов. Поворот по оси переулка.
  if(tB-tA>0.6){
    const u0=Math.min(tA,tB), u1=Math.max(tA,tB);
    const c0=alleyC(axis,u0,k), c1=alleyC(axis,u1,k);
    const ang=axis==='z'?Math.atan2(c1-c0,u1-u0):Math.PI/2-Math.atan2(c1-c0,u1-u0);
    const p0=W(c0,u0), p1=W(c1,u1);
    const dx=p1[0]-p0[0], dz=p1[1]-p0[1], len=Math.hypot(dx,dz);
    gTexRect(B,GT_PAVC,p0[0],p0[1],p0[0]+dx,p0[1]+dz,0.107,true,ALLEY_PAV_T);
    for(const sg of[-1,1]){
      const q0=W(c0+sg*AL_FACE,u0), q1=W(c1+sg*AL_FACE,u1);
      gFlatRect(B,ALLEY_KERB,q0[0],q0[1],q1[0],q1[1],0.109);
    }
  }
  // гирлянды поперёк переулка
  let acc=1e9;
  for(let s=1;s<=Math.max(2,Math.ceil((tB-tA)/2.0));s++){
    const um=tA+(tB-tA)*(s-0.4)/Math.max(2,Math.ceil((tB-tA)/2.0)), c=alleyC(axis,um,k);
    acc+=(tB-tA)/Math.max(2,Math.ceil((tB-tA)/2.0));
    if(acc<3.4)continue;
    acc=0;
    const a=W(c-AL_FACE,um), b=W(c+AL_FACE,um);
    const y=4.5+0.42*Math.sin(um*0.17+k*2.1);
    garland(B,a[0],y,a[1],b[0],y,b[1],0.38,0.40,rng,ALLEY_GARLAND);
  }
  // арка-перемычка между домами (примерно раз на отрезок)
  if(tB-tA>12&&(hash2i(axis==='x'?31:37,k*13+seg2i(axis,k,tA),808)&1)===0){
    const um=tA+6.5+rng()*Math.max(1,(tB-tA-13));
    const c=alleyC(axis,um,k), a=W(c,um);
    const ry=axis==='z'?0:Math.PI/2;
    const wdt=2*AL_FACE;
    push(B.solid,BOX,0x6a6152,a[0],4.66,a[1],ry,wdt,0.52,0.62);
    push(B.solid,BOX,SNOW_TOP,a[0],4.96,a[1],ry,wdt+0.12,0.08,0.68);
    push(B.solid,BOX,0x3a3540,a[0],4.34,a[1],ry,wdt-0.35,0.10,0.44);
    const o1=axis==='z'?[-1.05,0]:[0,-1.05], o2=axis==='z'?[1.05,0]:[0,1.05];
    pt(B,a[0]+o1[0],4.18,a[1]+o1[1],0xffd9a0,1.9);
    pt(B,a[0]+o2[0],4.18,a[1]+o2[1],0xffd9a0,1.9);
  }
}
function seg2i(axis,k,u0){ return Math.round(u0/CELL)+(axis==='x'?1:0); }
// Устье переулка. kind=1 — живая улица: через створ идут ЕЁ бордюр и тротуар, и
// мостовая кончается у тротуара (а не у асфальта). kind=2 — пешеходная зона:
// мостовая доходит до кромки, дальше пешеходное покрытие площади/бульвара.
function buildAlleyApron(B,axis,k,uEnd,dir,kind,rng){
  const rc=k*CELL+22;
  const lo=Math.min(uEnd,uEnd+dir*AL_MOUTH), hi=Math.max(uEnd,uEnd+dir*AL_MOUTH);
  const sgn=Math.sign(dir);
  // прямоугольник в координатах полосы: [u0..u1] вдоль, [v0..v1] поперёк
  const R=(u0,u1,v0,v1)=>axis==='z'
    ?{x0:rc+v0,z0:u0,x1:rc+v1,z1:u1}
    :{x0:u0,z0:rc+v0,x1:u1,z1:rc+v1};
  if(kind===1){
    // бордюр улицы (1 м) и её тротуар (3 м) — непрерывно поперёк створа
    const kA=uEnd, kB=uEnd+sgn*1.0, kC=uEnd+sgn*AL_MOUTH;
    let r=R(kA,kB,-8,8);   gFlatRect(B,AL_SW_COL,r.x0,r.z0,r.x1,r.z1,0.185);
    r=R(kA,kB,-8,8);       gFlatRect(B,0xe8eef9,r.x0,r.z0,r.x1,r.z1,0.192);
    r=R(kB,kC,-8,8);       gTexRect(B,GT_SW0,r.x0,r.z0,r.x1,r.z1,0.19,true,2.5);
  } else {
    // v107: пешеходная зона — брусчатка по всей ширине переулка (до фасадов, 2*AL_FACE),
    // отдельного тротуара вдоль фасадов нет (он и есть мостовая).
    let r=R(lo,hi,-AL_FACE,AL_FACE); gTexRect(B,GT_PAVC,r.x0,r.z0,r.x1,r.z1,0.107,true,ALLEY_PAV_T);
    for(const sg of[-1,1]){
      let q=R(lo,hi,sg*(AL_FACE+AL_KERB),sg*AL_FACE); gFlatRect(B,ALLEY_KERB,q.x0,q.z0,q.x1,q.z1,0.109);
      // за бордюром до кромки — пешеходное покрытие площади
      q=R(lo,hi,sg*8,sg*(AL_FACE+AL_KERB)); gFlatRect(B,0x82849a,q.x0,q.z0,q.x1,q.z1,0.10);
    }
  }
}
// Перекрёсток, занятый переулком: прямое пятно мостовой (обе ветви), тротуары,
// четыре угловых дома. Поперечная улица упирается в эти дома — сквозного проезда нет.
function buildAlleyJunction(B,cx,cz,rng){
  const kz=Math.round((cx-22)/CELL), jx=Math.round((cz-22)/CELL);
  if(!juncFilled(kz,jx))return;
  const swV=GT_SW0+(hash2i(31,kz*13+jx,77)%3);
  const S=8;
  // v107: мостовая по всей ширине переулка (до фасадов, ±AL_FACE), тротуар вдоль фасада убран
  gTexRect(B,GT_PAVC,cx-AL_FACE,cz-S,cx+AL_FACE,cz+S,0.108,true,ALLEY_PAV_T);
  for(const sg of[-1,1]){
    gFlatRect(B,ALLEY_KERB,cx+sg*AL_FACE,cz-S,cx+sg*(AL_FACE+AL_KERB),cz+S,0.110);
  }
  // мостовая вдоль X (без центрального квадрата — он уже выложен)
  for(const sg of[-1,1]){
    gTexRect(B,GT_PAVC,cx+sg*AL_FACE,cz-AL_FACE,cx+sg*S,cz+AL_FACE,0.108,true,ALLEY_PAV_T);
    gFlatRect(B,ALLEY_KERB,cx+sg*AL_FACE,cz+sg*AL_FACE,cx+sg*(AL_FACE+AL_KERB),cz+sg*(AL_FACE+AL_KERB),0.11);
  }
  for(const sx of[-1,1])for(const sz of[-1,1]){
    gFlatRect(B,ALLEY_KERB,cx+sx*AL_FACE,cz+sz*AL_FACE,cx+sx*(AL_FACE+AL_KERB),cz+sz*(AL_FACE+AL_KERB),0.110);
    // угловой дом: от фасада до кромки перекрёстка (8 м)
    const w=(S-AL_FACE), d=(S-AL_FACE);
    const hx=cx+sx*(AL_FACE+w/2), hz=cz+sz*(AL_FACE+d/2);
    const fl=2+Math.floor(rng()*3);
    withGround(hx,hz,()=>building(B,hx,hz,w,d,fl,rng,true,true));
  }
  // фонарик на углу — ориентир на перекрёстке переулков
  if((CFG.lightN|0)>0){
    const lx=cx+AL_FACE+0.1, lz=cz+AL_FACE+0.1;
    push(B.solid,BOX,0x2a2a33,lx,3.34,lz,0,0.14,0.26,0.14);
    pushNC(B.emi,SPH,ALLEY_PT,lx,3.2,lz,0,0.12,0.12,0.12);
    pt(B,lx,3.2,lz,ALLEY_PT,1.5);
    lap(B,lx,3.2,lz,2);
  }
}

// ═══════════════════ GROUND & ROADS ═══════════════════
// Тротуар: плитка с заснеженным орнаментом
function buildGroundRoads(B,ox,oz,ix,iz,rng,type){
  GFOLLOW=1; // v70: длинные гирлянды между объектами идут по рельефу
  buildTerrainMesh(B,ox,oz); // земля квартала — сетка по горам (под дорогами и тротуарами)
  for(let i=0;i<5;i++)
    gFlat(B,0xe6edfa,ox+rand2(rng,-8,8),0.03,oz+rand2(rng,-8,8),rand2(rng,1,4),rand2(rng,1,4));
  const swV=GT_SW0+Math.floor(rng()*3); // вариант тротуарной плитки
  gTex(B,swV,ox,0.19,oz-SW_MID,CORE,SW_W,0,CORE/2.5,SW_W/2.5);
  gTex(B,swV,ox,0.19,oz+SW_MID,CORE,SW_W,0,CORE/2.5,SW_W/2.5);
  gTex(B,swV,ox-SW_MID,0.19,oz,SW_W,CORE+2*SW_W,0,SW_W/2.5,(CORE+2*SW_W)/2.5);
  gTex(B,swV,ox+SW_MID,0.19,oz,SW_W,CORE+2*SW_W,0,SW_W/2.5,(CORE+2*SW_W)/2.5);
  const curbCol=0x93a0b4;
  gFlat(B,curbCol,ox,0.185,oz-CURB_MID,CORE+2*SW_W,CURB_W);
  gFlat(B,curbCol,ox,0.185,oz+CURB_MID,CORE+2*SW_W,CURB_W);
  gFlat(B,curbCol,ox-CURB_MID,0.19,oz,CURB_W,CORE+2*SW_W);
  gFlat(B,curbCol,ox+CURB_MID,0.19,oz,CURB_W,CORE+2*SW_W);
  for(const sx of[-1,1])for(const sz of[-1,1])
    gFlat(B,curbCol,ox+sx*CURB_MID,0.19,oz+sz*CURB_MID,CURB_W,CURB_W);
  gFlat(B,0xe8eef9,ox,0.192,oz-CURB_MID,CORE+2*SW_W,0.4);
  gFlat(B,0xe8eef9,ox,0.192,oz+CURB_MID,CORE+2*SW_W,0.4);
  gFlat(B,0xe8eef9,ox-CURB_MID,0.192,oz,CURB_W,CORE+2*SW_W);
  gFlat(B,0xe8eef9,ox+CURB_MID,0.192,oz,CURB_W,CORE+2*SW_W);
  for(const sx of[-1,1])for(const sz of[-1,1])
    gFlat(B,0xe8eef9,ox+sx*CURB_MID,0.192,oz+sz*CURB_MID,0.4,0.4);
  // v113: флаги пешеходных улиц — по тем же линиям и семействам, что и roadClosed.
  // Раньше E/W-полосы смотрели в isPedX, а roadClosed('x') — в isPedX(другая линия):
  // из-за рассинхрона улица считалась «застроенной» и «пешеходной» одновременно,
  // и переулок на ней молча превращался в серое пятно.
  const pedXp=isPedZ(ix,iz), pedXm=isPedZ(ix-1,iz);
  const pedZp=isPedX(iz,ix), pedZm=isPedX(iz-1,ix);
  for(const [dx,dz] of[[1,0],[-1,0],[0,1],[0,-1]]){
    const rx=ox+dx*18, rz=oz+dz*18;
    const horiz=dx!==0;
    const ped=horiz?(dx>0?pedXp:pedXm):(dz>0?pedZp:pedZm);
    // v95: отрезок улицы застроен — здесь не проезжая часть, а ряд домов с переулком
    // horiz — улица вдоль X (ось на z=oz±22, значит ось 'x'); иначе вдоль Z
    const axc=horiz?'z':'x';
    const kkc=horiz?(dx>0?ix:ix-1):(dz>0?iz:iz-1);
    const sgc=horiz?iz:ix;
    const cls=!ped&&roadClosed(axc,kkc,sgc);
    // v100: ровный участок внутри склона — застраиваем как обычную полосу, но дома
    // ставятся на рельеф (withGround), поэтому ряд не «висит» и не «тонет».
    // Крутой отрезок (stripGradeOk=false) закрывается roadClosed целиком — здесь асфальт.
    if(cls&&stripGradeOk(axc,kkc,sgc)){
      buildStrip(B,ox,oz,axc,kkc,sgc,rng,horiz?(dx>0):(dz>0));
    } else if(cls){
      // v100: застроить нельзя (крутой уклон) — оставляем проезжую часть, но без
      // пешеходного перехода (устья переулка нет — переход через крутой склон опасен)
      if(horiz) gTex(B,GT_ROADA,rx,0.06,rz,8,28,dx>0?0:Math.PI,1,1);
      else gTex(B,GT_ROADB,rx,0.06,rz,8,28,dz>0?-Math.PI/2:Math.PI/2,1,1);
    } else if(ped){
      gFlat(B,0x82849a,rx,0.10,rz,horiz?8:28,horiz?28:8);
      for(const p2 of(horiz?[[0,-7],[0,7]]:[[-7,0],[7,0]])){
        withGround(rx+p2[0],rz+p2[1],()=>{
          push(B.solid,BOX,0x6a5a44,rx+p2[0],0.35,rz+p2[1],0,1.4,0.7,1.4);
          firTree(B,rx+p2[0],rz+p2[1],0.7,rng,true);
        });
        aabb(B,rx+p2[0],rz+p2[1],0.75,0.75);
      }
      if(horiz){const bx=rx+dx*3,bz=rz+rand2(rng,-6,6);withGround(bx,bz,()=>bench(B,bx,bz,Math.PI/2,rng));}
      else {const bx=rx+rand2(rng,-6,6),bz=rz+dz*3;withGround(bx,bz,()=>bench(B,bx,bz,0,rng));}
    } else if(cls){
      // v95/v100: асфальта нет — на своей половине полосы ряд домов, между рядами переулок.
      // (Крутой отрезок сюда не попадает — он обработан выше как асфальт.)
      // Покрытие и убранство переулка ставит «нижняя» ячейка пары, чтобы не было дублей.
      buildStrip(B,ox,oz,axc,kkc,sgc,rng,horiz?(dx>0):(dz>0));
    } else {
      // дорога — текстурная полоса 8×28 м с запечённым пунктиром осевой у внешнего края
      // (ось дороги на границе ячеек: у E/W край +x/-x, у N/S — поворот плоскости ±90°)
      if(horiz) gTex(B,GT_ROADA,rx,0.06,rz,8,28,dx>0?0:Math.PI,1,1);
      else gTex(B,GT_ROADB,rx,0.06,rz,8,28,dz>0?-Math.PI/2:Math.PI/2,1,1);
    }
  }
  for(const sx of[-1,1])for(const sz of[-1,1]){
    const cx=ox+sx*18, cz=oz+sz*18;
    const px=sx>0?pedXp:pedXm, pz=sz>0?pedZp:pedZm;
    // v113: перекрёсток, занятый переулком, асфальтом не покрываем — его пятно
    // (мостовая + угловые дома) строит buildAlleyJunction, иначе под домами
    // оставалась бы проезжая часть.
    const lx=sx>0?ix:ix-1, lz=sz>0?iz:iz-1;
    if(juncFilled(lx,lz))continue;   // v113: пятно занято переулком (мостовая + дома)
    if(px&&pz){ gFlat(B,0x82849a,cx,0.10,cz,8,8); continue; }
    // v115: двор между переулками — если обе полосы у этого угла застроены (устья сходятся),
    // угол это часть мощёного двора, а не асфальт перекрёстка. Замащиваем брусчаткой.
    if(alTouchZ(iz,ix)&&alTouchX(ix,iz)){ gTexRect(B,GT_PAVC,cx-4,0.062,cz-4,cx+4,cz+4,0.107,true,ALLEY_PAV_T); continue; }
    gTex(B,GT_ASPHC,cx,0.062,cz,8,8,0,1,1);
  }
  // v110: перекрёсток двух переулков — мощёный «пятак» с фонарём
  // (рисует ровно одна ячейка — та, для которой это +x/+z угол)
  buildAlleyJunction(B,ox+22,oz+22,rng);
  // Пешеходные переходы (зебры) — по линиям тротуаров через дорожные полосы, у перекрёстков:
  // именно здесь авторежим и пешеходы пересекают дороги (линии x/z=44k±11.5).
  // Каждую полосу обслуживает одна ячейка (N и E), соседние достраивают S и W — без дублей.
  // v114: зебра не нужна на оси, в которую упирается устье переулка. alTouchZ/alTouchX
  // проверяют застроенную СЕРИЮ у торца (откуда открывается устье), а не центр перекрёстка —
  // раньше guard roadClosed('z',ix,iz) смотрел полосу в центре перекрёстка и устье kind=1
  // (живая улица) не закрывал: зебра оставалась «перед брусчаткой».
  if(!pedZp&&!roadClosed('x',iz,ix)&&!alTouchZ(iz,ix)&&!alMouthZ(iz,ix)){
    gTex(B,GT_ZEB,ox-11.5,0.095,oz+22,3,16,0,1,1);
    gTex(B,GT_ZEB,ox+11.5,0.095,oz+22,3,16,0,1,1);
  }
  if(!pedXp&&!roadClosed('z',ix,iz)&&!alTouchX(ix,iz)&&!alMouthX(ix,iz)){
    gTex(B,GT_ZEB,ox+22,0.095,oz-11.5,3,16,Math.PI/2,1,1);
    gTex(B,GT_ZEB,ox+22,0.095,oz+11.5,3,16,Math.PI/2,1,1);
  }
  for(const [lx,lz] of[[-13.5,-13.5],[13.5,-13.5],[-13.5,13.5],[13.5,13.5]])
    // v114: фонарь не ставить на угол, занятый угловым ДОМОМ переулка (buildAlleyJunction
    // уже ставит дом в этот же угол — фонарь впечатывался в стену). Перекрёсток занят
    // переулком ⇒ углы отданы домам, фонарь там не нужен.
    if(!juncFilled(Math.round((ox+lx-22)/CELL),Math.round((oz+lz-22)/CELL)))
      withGround(ox+lx,oz+lz,()=>lampPost(B,ox+lx,oz+lz,rng));
  // v48: симметричные гирлянды. Кольцо из 4 сторон вокруг ОДНОГО перекрёстка на ячейку
  // (СВ-угол; каждое пересечение принадлежит ровно одной ячейке — дублей нет): у каждого
  // перекрёстка ровно по одной гирлянде на каждую из 4 сторон (раньше 2 с одной, 0 с противоположной).
  // Все концы — на фонарных столбах (±13.5 есть в каждой ячейке) — ничего не висит в воздухе.
  garland(B,ox+13.5,4.9,oz+13.5,ox+30.5,4.9,oz+13.5,0.7,0.8,rng,FEST);
  garland(B,ox+13.5,4.9,oz+30.5,ox+30.5,4.9,oz+30.5,0.7,0.8,rng,FEST);
  garland(B,ox+13.5,4.9,oz+13.5,ox+13.5,4.9,oz+30.5,0.7,0.8,rng,FEST);
  garland(B,ox+30.5,4.9,oz+13.5,ox+30.5,4.9,oz+30.5,0.7,0.8,rng,FEST);
  // v95: линии вдоль улиц между перекрёстками (тоже от столба к столбу) — по всем четырём
  // бордюрам ячейки. Раньше ставились только +x и +z, поэтому вторую сторону каждой улицы
  // никто не рисовал: у соседней ячейки это был её «дальний» бордюр. Отсюда и пропуски
  // гирлянд с одной стороны, когда идёшь по дороге.
  garland(B,ox+13.5,4.9,oz-13.5,ox+13.5,4.9,oz+13.5,0.5,0.8,rng,FEST);
  garland(B,ox-13.5,4.9,oz-13.5,ox-13.5,4.9,oz+13.5,0.5,0.8,rng,FEST);
  garland(B,ox-13.5,4.9,oz+13.5,ox+13.5,4.9,oz+13.5,0.5,0.8,rng,FEST);
  garland(B,ox-13.5,4.9,oz-13.5,ox+13.5,4.9,oz-13.5,0.5,0.8,rng,FEST);
}


// ═══════════════ v72: НА СКЛОНАХ — ТОЛЬКО ГОРНЫЕ ОБЪЕКТЫ ═══════════════
// Там, где квартал стоит на склоне, прежних построек нет: ни домов, ни парков,
// ни площадей. Вместо них — пустое снежное поле с сугробами, лыжня с буксиром,
// санный жёлоб или смотровая площадка на верхней точке.
function slopeDown(cx,cz){                 // направление вниз по склону + крутизна
  const e=4.0;
  const gx=(terrainH(cx+e,cz)-terrainH(cx-e,cz))/(2*e);
  const gz=(terrainH(cx,cz+e)-terrainH(cx,cz-e))/(2*e);
  const l=Math.hypot(gx,gz);
  if(l<0.02)return null;
  return [-gx/l,-gz/l,l];
}
// v73: направление склона по узлам сетки. Центр квартала стоит на «полке» и ровный,
// поэтому уклон надо брать по узлам, иначе вниз по склону не определить.
function cellSlopeDir(ix,iz){
  const h00=nodeH(ix-1,iz-1),h10=nodeH(ix,iz-1),h01=nodeH(ix-1,iz),h11=nodeH(ix,iz);
  const gx=((h10+h11)-(h00+h01))/(2*CELL), gz=((h01+h11)-(h00+h10))/(2*CELL);
  const l=Math.hypot(gx,gz);
  if(l<0.004)return null;
  return [-gx/l,-gz/l,l];
}
function snowDrift(B,x,z,r){
  withGround(x,z,()=>{
    push(B.solid,SPH,SNOW_TOP,x,0.18*r,z,0,r*1.35,r*0.7,r);
    push(B.solid,SPH,0xeef4ff,x+0.08*r,0.3*r,z-0.06*r,0,r*0.85,r*0.5,r*0.75);
    aabb(B,x,z,r*1.05,r*0.8);          // v73: сугроб — препятствие для пешеходов
  });
}
function slopeLamp(B,x,z){
  withGround(x,z,()=>{
    push(B.solid,CYL5,0x2a3a30,x,1.15,z,0,0.07,2.3,0.07);
    pushNC(B.emi,SPH,WARM,x,2.35,z,0,0.13,0.13,0.13);
    pt(B,x,2.5,z,WARM,2.3); pt(B,x,2.5,z,WARM2,0.9);
    aabb(B,x,z,0.18,0.18);
  });
}
// перила вдоль линии на земле
function slopeRail(B,x1,z1,x2,z2){
  const d=Math.hypot(x2-x1,z2-z1), n=Math.max(2,Math.round(d/2.2));
  for(let i=0;i<=n;i++){
    const t=i/n,x=lerp(x1,x2,t),z=lerp(z1,z2,t);
    withGround(x,z,()=>{push(B.solid,CYL5,0x7a5a3c,x,0.55,z,0,0.06,1.1,0.06);aabb(B,x,z,0.12,0.12);});
  }
  for(let i=0;i<n;i++){
    const t0=i/n,t1=(i+1)/n;
    const ax=lerp(x1,x2,t0),az=lerp(z1,z2,t0),bx=lerp(x1,x2,t1),bz=lerp(z1,z2,t1);
    const ay=terrainH(ax,az)+1.06,by=terrainH(bx,bz)+1.06;
    const len=Math.hypot(bx-ax,bz-az);
    pushRT(B.solid,BOX,0x8a6a4a,(ax+bx)/2,(ay+by)/2,(az+bz)/2,
      -Math.atan2(by-ay,len),Math.atan2(bx-ax,bz-az),0,0.07,0.07,len+0.06);
  }
}
// ── вариант 0: пустое снежное поле ──
function slopeField(B,ox,oz,rng){
  for(let i=0;i<9;i++){
    const a=rand2(rng,-9.5,9.5),b=rand2(rng,-9.5,9.5);
    snowDrift(B,ox+a,oz+b,rand2(rng,0.9,2.1));
  }
  for(let i=0;i<3;i++){
    const x=ox+rand2(rng,-8,8),z=oz+rand2(rng,-8,8);
    withGround(x,z,()=>firTree(B,x,z,rand2(rng,1.0,1.5),rng,true));
  }
}
// ── вариант 1: лыжня с буксиром ──
function slopeSki(B,ox,oz,rng,dn){
  const [dx,dz]=dn, ry=Math.atan2(dx,dz);
  const W=(a,b)=>[ox+dx*a-dz*b, oz+dz*a+dx*b];
  // накатанная трасса вдоль склона (следует за рельефом)
  gFlat(B,0xd9e5f4,ox,0.045,oz,6.4,19,ry);
  gFlat(B,0xe8f1fd,ox,0.05,oz,4.0,18.4,ry);
  // снежные бровки по краям
  for(let a=-9;a<=9;a+=2.6)for(const b of[-3.6,3.6]){
    const p=W(a,b);snowDrift(B,p[0],p[1],rand2(rng,0.7,1.2));
  }
  // буксир: столбы с огнями и трос
  let prev=null;
  for(let a=-8.5;a<=8.5;a+=4.25){
    const p=W(a,4.6);
    withGround(p[0],p[1],()=>{
      push(B.solid,CYL5,0x5a4a3a,p[0],2.35,p[1],0,0.09,4.7,0.09);
      push(B.solid,BOX,0x5a4a3a,p[0],4.7,p[1],ry,1.0,0.1,0.1);
      pushNC(B.emi,SPH,WARM,p[0],4.95,p[1],0,0.12,0.12,0.12);
      pt(B,p[0],5.1,p[1],WARM,2.0);
      aabb(B,p[0],p[1],0.22,0.22);
    });
    if(prev){
      const len=Math.hypot(p[0]-prev[0],p[1]-prev[1]);
      const y1=terrainH(prev[0],prev[1])+4.6, y2=terrainH(p[0],p[1])+4.6;
      pushRT(B.solid,BOX,0x3a3a42,(p[0]+prev[0])/2,(y1+y2)/2,(p[1]+prev[1])/2,
        -Math.atan2(y2-y1,len),Math.atan2(p[0]-prev[0],p[1]-prev[1]),0,0.06,0.06,len+0.05);
    }
    prev=p;
  }
  // нижняя станция: деревянные ворота с гирляндой
  {const p=W(9.6,0);
   for(const b of[-2.6,2.6]){
     const q=W(9.6,b);
     withGround(q[0],q[1],()=>push(B.solid,CYL5,0x6a4a30,q[0],1.5,q[1],0,0.13,3.0,0.13));
     aabb(B,q[0],q[1],0.24,0.24);
   }
   const q1=W(9.6,-2.6),q2=W(9.6,2.6);
   const gy=Math.max(terrainH(q1[0],q1[1]),terrainH(q2[0],q2[1]))+3.0;
   pushRT(B.solid,BOX,0x6a4a30,(q1[0]+q2[0])/2,gy,(q1[1]+q2[1])/2,0,ry,0,5.2,0.24,0.3);
   garland(B,q1[0],gy-terrainH(q1[0],q1[1])-0.15,q1[1],q2[0],gy-terrainH(q2[0],q2[1])-0.15,q2[1],0.25,0.7,rng,FEST);
  }
  // предупреждающий столбик наверху
  {const p=W(-9.2,-2.6);slopeLamp(B,p[0],p[1]);}
}
// ── вариант 2: санный жёлоб ──
function slopeSled(B,ox,oz,rng,dn){
  const [dx,dz]=dn, ry=Math.atan2(dx,dz);
  const W=(a,b)=>[ox+dx*a-dz*b, oz+dz*a+dx*b];
  gFlat(B,0xdfeafa,ox,0.05,oz,3.4,18,ry);       // накатанный жёлоб
  gFlat(B,0xcfe0f6,ox,0.052,oz,2.0,17.4,ry);    // ледник по центру
  for(let a=-9;a<=9;a+=2.4)for(const b of[-2.3,2.3]){
    const p=W(a,b);snowDrift(B,p[0],p[1],rand2(rng,0.55,0.95));
  }
  // лестница подъёма сбоку
  for(let i=0;i<=8;i++){
    const a=-8+i*2.0,p=W(a,4.4);
    withGround(p[0],p[1],()=>{
      push(B.solid,BOX,0x9a9aa6,p[0],0.09,p[1],ry,1.3,0.18,0.55);
      aabb(B,p[0],p[1],0.7,0.5);   // v73: ступени жёлоба — препятствие
    });
  }
  {const p=W(-8.5,4.4),q=W(8.5,4.4);slopeRail(B,p[0],p[1],q[0],q[1]);}
  // финишная арка с огнями
  {const q1=W(9.4,-2.0),q2=W(9.4,2.0);
   for(const q of[q1,q2]){
     withGround(q[0],q[1],()=>push(B.solid,CYL5,0x6a4a30,q[0],1.3,q[1],0,0.11,2.6,0.11));
     aabb(B,q[0],q[1],0.2,0.2);
   }
   const top=Math.max(terrainH(q1[0],q1[1]),terrainH(q2[0],q2[1]))+2.6;
   garland(B,q1[0],top-terrainH(q1[0],q1[1]),q1[1],q2[0],top-terrainH(q2[0],q2[1]),q2[1],0.3,0.6,rng,FEST);
  }
}
// ── вариант 3: смотровая площадка на верхней точке квартала ──
function slopeView(B,ox,oz,rng,dn){
  let bx=ox,bz=oz,by=-1e9;
  for(let a=-9;a<=9;a+=2)for(let b=-9;b<=9;b+=2){
    const h=terrainH(ox+a,oz+b);
    if(h>by){by=h;bx=ox+a;bz=oz+b;}
  }
  const [dx,dz]=dn, ry=Math.atan2(dx,dz);
  // деревянный настил по земле
  gFlat(B,0x9a7a52,bx,0.06,bz,6.4,6.4,ry);
  gFlat(B,0x8a6a46,bx,0.065,bz,5.8,5.8,ry);
  // ограждение по трём сторонам, открыта сторона вниз по склону
  const P=(a,b)=>[bx+dx*a-dz*b,bz+dz*a+dx*b];
  for(const [a1,b1,a2,b2] of [[-3,-3.1,-3,3.1],[3.1,-3,3.1,3.1],[-3,3.1,3.1,3.1]]){
    const p=P(a1,b1),q=P(a2,b2);slopeRail(B,p[0],p[1],q[0],q[1]);
  }
  for(const [a,b] of[[-3.1,-3.1],[3.1,-3.1]]){
    const p=P(a,b);slopeLamp(B,p[0],p[1]);
  }
  // флагшток с флагом
  {const p=P(0,-2.6);
   withGround(p[0],p[1],()=>{
     push(B.solid,CYL5,0x8a8a96,p[0],2.4,p[1],0,0.06,4.8,0.06);
     push(B.solid,BOX,0xc43a3a,p[0]+0.7,4.3,p[1],0,1.4,0.8,0.06);
     aabb(B,p[0],p[1],0.12,0.12);
   });
  }
}

// ── v73: дом на пологом склоне ──
// Два нижних этажа глухие (без окон), вход и витрины смотрят на поперечную улицу:
// она идёт поперёк склона и поэтому ровнее. На крутых склонах такие дома не ставятся.
function slopeHouse(B,ox,oz,rng,ix,iz){
  const d=cellSlopeDir(ix,iz)||[1,0,0.01];
  const faceX=Math.abs(d[0])>=Math.abs(d[1]);  // склон вдоль x -> ровная улица идёт вдоль z
  // дом ставим вниз по склону, вход — на ровную поперечную улицу
  const side=faceX?(d[0]>0?-1:1):(d[1]>0?-1:1);
  let wx,wz,cx,cz;
  if(faceX){
    wx=rand2(rng,8,10.5); wz=rand2(rng,11,15);
    cx=ox+side*(HC-wx/2-0.45); cz=oz;
  }else{
    wx=rand2(rng,11,15); wz=rand2(rng,8,10.5);
    cx=ox; cz=oz+side*(HC-wz/2-0.45);
  }
  const FH=3.0, fl=3+Math.floor(rng()*3), H=(2+fl)*FH;   // 2 глухих + 3..5 жилых этажей
  const col=pick(WALL_COLORS,rng);
  const fv=B.facVar[Math.floor(rng()*B.facVar.length)];
  withGround(cx,cz,()=>{
    if(farMode){
      push(B.solid,BOX,col,cx,H/2,cz,0,wx,H,wz);
    }else{
      pushFacadeBox(B,fv,B.wtex,cx,3,cz,wx,6,wz,3.0);              // глухие два этажа
      pushFacadeBox(B,fv,B.fac,cx,6+(H-6)/2,cz,wx,H-6,wz,FACADE_TILE_H); // окна выше
    }
    push(B.solid,BOX,col,cx,H+0.18,cz,0,wx+0.4,0.5,wz+0.4);
    push(B.solid,BOX,SNOW_TOP,cx,H+0.5,cz,0,wx+0.25,0.14,wz+0.25);
    const nx=faceX?side:0, nz=faceX?0:side;
    const px=faceX?cx+nx*(wx/2+0.03):cx;         // плоскость фасада, обращённого к улице
    const pz=faceX?cz:cz+nz*(wz/2+0.03);
    const span=Math.min(wx,wz), sgn=faceX?1:1;
    const sc=pick(SHOP_LIT,rng);
    // дверь по центру фасада
    if(faceX) push(B.solid,BOX,0x4a3222,px,1.35,pz,0,0.08,2.7,1.5);
    else      push(B.solid,BOX,0x4a3222,px,1.35,pz,0,1.5,2.7,0.08);
    push(B.solid,BOX,0x9a8a72,px+nx*0.3,0.12,pz+nz*0.3,0,faceX?0.9:2.0,0.24,faceX?2.0:0.9);
    // витрины по сторонам от двери
    for(const t of[-1,1]){
      const o=t*span*0.30;
      if(faceX) push(B.emi,BOX,sc,px,1.7,pz+o,0,0.07,2.2,2.4);
      else      push(B.emi,BOX,sc,px+o,1.7,pz,0,2.4,2.2,0.07);
      if(faceX) push(B.emi,BOX,0xfff3d6,px+nx*0.02,1.7,pz+o-0.55,0,0.03,2.1,0.16);
      else      push(B.emi,BOX,0xfff3d6,px+o-0.55,1.7,pz+nz*0.02,0,0.16,2.1,0.03);
    }
    // козырёк и вывеска
    if(faceX){
      pushE(B.solid,BOX,pick(AWNING,rng),px+nx*0.55,2.95,pz,0,0,0,1.2,0.1,span*0.8);
      push(B.emi,BOX,0xffd25a,px+nx*0.05,3.35,pz,0,0.1,0.55,2.4);
    }else{
      pushE(B.solid,BOX,pick(AWNING,rng),px,2.95,pz+nz*0.55,0,0,0,span*0.8,0.1,1.2);
      push(B.emi,BOX,0xffd25a,px,3.35,pz+nz*0.05,0,2.4,0.55,0.1);
    }
    pt(B,px+nx*0.2,2.6,pz+nz*0.2,WARM,0.85);
    // гирлянда по краю крыши
    const hy=H+0.75;
    garland(B,cx-wx/2,hy,cz-wz/2,cx+wx/2,hy,cz-wz/2,0.15,1.0,rng,FEST,0.8);
    garland(B,cx-wx/2,hy,cz+wz/2,cx+wx/2,hy,cz+wz/2,0.15,1.0,rng,FEST,0.8);
    garland(B,cx-wx/2,hy,cz-wz/2,cx-wx/2,hy,cz+wz/2,0.15,1.0,rng,FEST,0.8);
    garland(B,cx+wx/2,hy,cz-wz/2,cx+wx/2,hy,cz+wz/2,0.15,1.0,rng,FEST,0.8);
    { // фундамент до самой низкой точки — на склоне под домом нет щели
      let lo=1e9;
      for(const q of[[-1,-1],[1,-1],[1,1],[-1,1]]) lo=Math.min(lo,terrainH(cx+q[0]*wx/2,cz+q[1]*wz/2));
      const dep=Math.max(0.6,GY-lo+0.8);
      push(B.solid,BOX,0x8a8072,cx,0.35-dep/2,cz,0,wx+0.4,dep+0.7,wz+0.4);
    }
    aabb(B,cx,cz,wx/2+0.1,wz/2+0.1);
  });
}
function buildSlope(B,ox,oz,ix,iz,rng){
  const dn=cellSlopeDir(ix,iz);
  const v=hash2i(ix,iz,1313)%100;
  const gr=cellGrade(ix,iz);
  // v73: на пологих склонах иногда стоит дом; на крутых (gr>=0.12) зданий нет вообще
  if(dn&&gr<0.12&&v<26){ slopeHouse(B,ox,oz,rng,ix,iz); return; }
  if(!dn||gr<0.05||v<55)slopeField(B,ox,oz,rng);
  else if(v<72)slopeSki(B,ox,oz,rng,dn);
  else if(v<88)slopeSled(B,ox,oz,rng,dn);
  else slopeView(B,ox,oz,rng,dn);
}

// ═══════════════════ CHUNK SYSTEM (бесконечный город) ═══════════════════
const chunks=new Map();
const chunkGroup=new THREE.Group();
// ═════════ ДАЛЬНИЙ СЛОЙ ОГНЕЙ (гирлянды и фонари до горизонта) ═════════
// те же детерминированные генераторы, но в режиме farMode: крупные боксы зданий + glow-точки, без мелких деталей
let FAR_R=6;
const GLOW_VERT_FAR=`
attribute float size; attribute vec3 pcolor;
varying vec3 vColor; varying float vFog; varying float vFade;
uniform float uFogDensity; uniform float uFogK; uniform float uFar; uniform float uGlowK;
void main(){
  vColor=pcolor;
  vec4 mv=modelViewMatrix*vec4(position,1.0);
  float d=length(mv.xyz);
  vFog=(1.0-exp(-pow(d*uFogDensity,2.0)))*uFogK;
  // дальние огни гаснут вместе с геометрией — не светят там, где зданий уже нет
  // v76: дальние огни живут ровно там, где ещё что-то видно; размер — по истинному расстоянию
  vFade=1.0-smoothstep(uFar*0.55,uFar-8.0,d);
  // v77: тот же закон, что и в ближнем слое, — размер строго ~1/d, без «полки» в пикселях
  gl_PointSize=clamp(size*(210.0/max(1.0,d))*uGlowK,1.0,12.0*uGlowK);
  gl_Position=projectionMatrix*mv;
}`;
const GLOW_FRAG_FAR=`
varying vec3 vColor; varying float vFog; varying float vFade;
uniform vec3 uFogColor; uniform float uOpacity; uniform float uGlowFade;
void main(){
  vec2 p=gl_PointCoord-0.5; float d=length(p)*2.0;
  float a=clamp(1.0-d,0.0,1.0); a*=a;
  vec3 col=mix(vColor,uFogColor,vFog);
  gl_FragColor=vec4(col,a*uOpacity*(1.0-vFog*0.8)*vFade*uGlowFade);
}`;
const MAT_FAR_PTS=new THREE.ShaderMaterial({
  vertexShader:GLOW_VERT_FAR,fragmentShader:GLOW_FRAG_FAR,
  transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,
  uniforms:{
    uFogDensity:{value:FOG_DENSITY},
    uFogColor:{value:new THREE.Color(FOG_COLOR)},
    uFogK:{value:0.45}, uOpacity:{value:0.9}, uGlowK:{value:glowKVal()}, uGlowFade:{value:1.0}, // v77: было 0.08 — дальние огни не гасли вместе со стенами
    uFar:{value:(DIST_PRESETS[clamp(nnz(CFG.distIdx,0),0,2)]||DIST_PRESETS[0]).far-24}
  }
});
GLOW_K_MATS.push(MAT_FAR_PTS);
const farGroup=new THREE.Group();
scene.add(farGroup);
// материал дальней геометрии: монотонный туман, как у ближних чанков — вдали объекты едва видны
// (растворены в тумане), по мере приближения плавно приобретают цвет, у линии видимости исчезают
const MAT_SOLID_FAR=new THREE.MeshLambertMaterial({vertexColors:true,transparent:true});
MAT_SOLID_FAR.onBeforeCompile=s=>{
  const dp0=DIST_PRESETS[clamp(nnz(CFG.distIdx,0),0,2)]||DIST_PRESETS[0];
  s.uniforms.uOuter={value:dp0.far-24};
  s.fragmentShader='uniform float uOuter;\n'+s.fragmentShader.replace('#include <fog_fragment>',
`#ifdef USE_FOG
  float fd=vFogDepth;
  gl_FragColor.rgb=mix(gl_FragColor.rgb,fogColor,clamp(1.0-exp(-fogDensity*fogDensity*fd*fd),0.0,1.0));
  gl_FragColor.a*=(1.0-smoothstep(uOuter,uOuter+21.0,fd));
#endif`);
  MAT_SOLID_FAR.userData.shader=s;
};
const farLights=new Map();
function buildFarLights(ix,iz){
  const key=ix+','+iz;
  if(farLights.has(key)||chunks.has(key))return;
  const rng=rng2(ix,iz,101);
  const type=cellType(ix,iz);
  const ox=ix*CELL, oz=iz*CELL;
  const B=newB();
  B.facVar=facVarsFor(ix,iz); // v45: обязательно до строителей — building() читает facVar и в far-режиме
  farMode=1;farB=B;
  try{ // v45: finally гарантирует сброс farMode даже при исключении в строителях
    buildGroundRoads(B,ox,oz,ix,iz,rng,type);
    if(cellSloped(ix,iz))buildSlope(B,ox,oz,ix,iz,rng);
    else if(type==='city')buildCity(B,ox,oz,rng);
    else if(type==='res')buildRes(B,ox,oz,rng);
    else if(type==='park')buildPark(B,ox,oz,rng);
    else if(type==='bazaar')buildBazaar(B,ox,oz,rng);
    else if(type==='plaza')buildPlaza(B,ox,oz,rng);
    else if(type==='grand')buildGrand(B,ox,oz,ix,iz,rng);
    else if(type==='bigpark')buildBigPark(B,ox,oz,ix,iz,rng);
  }finally{farMode=0;farB=null;}
  const entry=[];
  // Дальняя геометрия отключена — рисуем только glow-точки огней (она всё равно растворена в тумане)
  if(CFG.farGeo&&B.solid.length){
    const m=new THREE.Mesh(mergeGeos(B.solid),MAT_SOLID_FAR);
    m.matrixAutoUpdate=false;m.updateMatrix();
    farGroup.add(m);entry.push(m);
  }
  // Дальних огней нет без дальней геометрии: огни только там, где прорисованы здания
  if(CFG.farGeo&&B.pp.length){
    fixPointArrays(B.pp,B.pc,B.ps);
    const g=new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.Float32BufferAttribute(B.pp,3));
    g.setAttribute('pcolor',new THREE.Float32BufferAttribute(B.pc,3));
    g.setAttribute('size',new THREE.Float32BufferAttribute(B.ps,1));
    const m=new THREE.Points(g,MAT_FAR_PTS);
    m.matrixAutoUpdate=false;m.updateMatrix();
    farGroup.add(m);entry.push(m);
  }
  if(B.bk.length){ // v61: маяки видны и в дальнем слое
    fixPointArrays(B.bk,B.bkc,B.bks);
    const g=new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.Float32BufferAttribute(B.bk,3));
    g.setAttribute('pcolor',new THREE.Float32BufferAttribute(B.bkc,3));
    g.setAttribute('size',new THREE.Float32BufferAttribute(B.bks,1));
    const m=new THREE.Points(g,MAT_BEACON);
    m.matrixAutoUpdate=false;m.updateMatrix();m.renderOrder=5;
    farGroup.add(m);entry.push(m);
  }
  // записываем чанк даже пустым — иначе он будет перестраиваться каждый кадр
  farLights.set(key,entry);
}
function dropFarLights(key){
  const e=farLights.get(key);
  if(!e)return;
  for(const m of e){farGroup.remove(m);m.geometry.dispose();}
  farLights.delete(key);
}
function updateFarLights(px,pz,budget){
  if(!CFG.farGeo)return; // v51: раньше дальний слой строился ВСЕГДА, даже при выключенном переключателе — самый дорогой CPU-мусор
  const pcx=Math.floor(px/CELL),pcz=Math.floor(pz/CELL);
  for(const key of [...farLights.keys()]){
    const c=key.split(',');
    const cd=Math.max(Math.abs(+c[0]-pcx),Math.abs(+c[1]-pcz));
    if(cd>FAR_R+1||chunks.has(key))dropFarLights(key);
  }
  const q=[];
  for(let dx=-FAR_R;dx<=FAR_R;dx++)for(let dz=-FAR_R;dz<=FAR_R;dz++){
    if(Math.max(Math.abs(dx),Math.abs(dz))<=R)continue;
    const ix=pcx+dx,iz=pcz+dz;
    if(!farLights.has(ix+','+iz)&&!chunks.has(ix+','+iz))q.push([ix,iz,dx*dx+dz*dz]);
  }
  q.sort((a,b)=>a[2]-b[2]);
  const t0=performance.now();
  for(let i=0;i<Math.min(budget,q.length);i++){
    const fk=q[i][0]+','+q[i][1];
    try{buildFarLights(q[i][0],q[i][1]);} // v45: один плохой чанк не убивает кадр и не залипает farMode
    catch(e){
      const n=(farFail.get(fk)||0)+1;farFail.set(fk,n);
      if(n>=3){farLights.set(fk,[]);console.warn('far chunk skipped after',n,'failures:',fk,e&&e.message);}
    }
    if(performance.now()-t0>6)break;
  }
  GFOLLOW=0; GY=0;
}
const farFail=new Map();
scene.add(chunkGroup);
// v45: варианты фасада чанка — единый helper, нужен и ближнему buildChunk, и дальнему buildFarLights.
// v40-v44: buildFarLights не задавал B.facVar -> building() падал с TypeError в far-режиме;
// исключение оставляло farMode=1, а push() в этом режиме отсекает всю мелкую геометрию (<2.2):
// стволы елок, снеговиков, подарки, леденцы, фигуры памятников, верхушки деревьев.
// Оставались только столбы и палки. Плюс дальние city-чанки вечно падали и не строились.
function facVarsFor(ix,iz){const rv=rng2(ix,iz,909);return[Math.floor(rv()*8),Math.floor(rv()*8)];}
function buildChunk(ix,iz){
  const key=ix+','+iz;
  if(chunks.has(key)) return;
  const rng=rng2(ix,iz,101);
  const type=cellType(ix,iz);
  const B=newB();
  // v40/v45: не более 2 вариантов фасада на чанк (тот же seed, что и в buildFarLights)
  B.facVar=facVarsFor(ix,iz);
  const ox=ix*CELL, oz=iz*CELL;
  buildGroundRoads(B,ox,oz,ix,iz,rng,type);
  const sloped=cellSloped(ix,iz); // v72: на склоне — только горные объекты или пустое поле
  if(sloped)buildSlope(B,ox,oz,ix,iz,rng);
  else if(type==='city')buildCity(B,ox,oz,rng);
  else if(type==='res')buildRes(B,ox,oz,rng);
  else if(type==='park')buildPark(B,ox,oz,rng);
  else if(type==='bazaar')buildBazaar(B,ox,oz,rng);
  else if(type==='plaza')buildPlaza(B,ox,oz,rng);
  else if(type==='grand')buildGrand(B,ox,oz,ix,iz,rng);
  else if(type==='bigpark')buildBigPark(B,ox,oz,ix,iz,rng);
  GFOLLOW=0; GY=0;
  pruneAwnings(B);   // v94: убираем навесы, которые врезаются в соседние дома или друг в друга
  const entry={meshes:[],anchors:B.anchors,aabbs:B.aabbs,spots:B.spots,lamps:B.lamps};
  for(const a of B.aabbs)obstAdd(a);
  navInvalidateRect(ox-24,oz-24,ox+24,oz+24);
  const addStatic=(g,mat)=>{const m=new THREE.Mesh(g,mat);m.matrixAutoUpdate=false;m.updateMatrix();chunkGroup.add(m);entry.meshes.push(m);return m;};
  if(B.solid.length)addStatic(mergeGeos(B.solid),MAT_SOLID);
  for(const fv in B.fac){if(B.fac[fv].length)addStatic(mergeGeos(B.fac[fv]),FACADE_MATS[+fv]);}
  for(const fv in B.wtex){if(B.wtex[fv].length)addStatic(mergeGeos(B.wtex[fv]),FACADE_WALL_MATS[+fv]);}
  for(const gid in B.gtex){if(B.gtex[gid].length)addStatic(mergeGeos(B.gtex[gid]),GT_MATS[+gid]);}
  if(B.emi.length)addStatic(mergeGeos(B.emi),MAT_EMISSIVE);
  if(B.pool.length)addStatic(mergeGeos(B.pool),MAT_POOL);
  if(B.pp.length){
    fixPointArrays(B.pp,B.pc,B.ps);
    const g=new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.Float32BufferAttribute(B.pp,3));
    g.setAttribute('pcolor',new THREE.Float32BufferAttribute(B.pc,3));
    g.setAttribute('size',new THREE.Float32BufferAttribute(B.ps,1));
    const m=new THREE.Points(g,MAT_GLOW_PTS);
    m.matrixAutoUpdate=false;m.updateMatrix();
    chunkGroup.add(m);entry.meshes.push(m);
  }
  if(B.bk.length){ // v61: маяки-указатели поверх всего (depthTest=false)
    fixPointArrays(B.bk,B.bkc,B.bks);
    const g=new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.Float32BufferAttribute(B.bk,3));
    g.setAttribute('pcolor',new THREE.Float32BufferAttribute(B.bkc,3));
    g.setAttribute('size',new THREE.Float32BufferAttribute(B.bks,1));
    const m=new THREE.Points(g,MAT_BEACON);
    m.matrixAutoUpdate=false;m.updateMatrix();m.renderOrder=5;
    chunkGroup.add(m);entry.meshes.push(m);
  }
  for(const m of B.meshes){chunkGroup.add(m);entry.meshes.push(m);}
  chunks.set(key,entry);
  dropFarLights(key);
}
function disposeChunk(key){
  const e=chunks.get(key); if(!e)return;
  for(const m of e.meshes){chunkGroup.remove(m);m.geometry.dispose();}
  for(const a of e.aabbs)obstRemove(a);
  {const kk=key.split(',');const cx=+kk[0]*CELL,cz=+kk[1]*CELL;navInvalidateRect(cx-24,cz-24,cx+24,cz+24);}
  chunks.delete(key);
}
function updateChunks(px,pz,budget){
  const pcx=Math.floor(px/CELL),pcz=Math.floor(pz/CELL);
  for(const key of [...chunks.keys()]){
    const c=key.split(',');
    if(Math.max(Math.abs(+c[0]-pcx),Math.abs(+c[1]-pcz))>R+1) disposeChunk(key);
  }
  const q=[];
  for(let dx=-R;dx<=R;dx++)for(let dz=-R;dz<=R;dz++){
    const ix=pcx+dx,iz=pcz+dz;
    if(!chunks.has(ix+','+iz)) q.push([ix,iz,dx*dx+dz*dz]);
  }
  q.sort((a,b)=>a[2]-b[2]);
  const t0=performance.now();
  for(let i=0;i<Math.min(budget,q.length);i++){
    const ck=q[i][0]+','+q[i][1];
    try{buildChunk(q[i][0],q[i][1]);} // v45: защита кадра от падения строителя
    catch(e){
      const n=(chunkFail.get(ck)||0)+1;chunkFail.set(ck,n);
      if(n>=3){chunks.set(ck,{meshes:[],anchors:[],aabbs:[],spots:[],lamps:[]});console.warn('chunk skipped after',n,'failures:',ck,e&&e.message);}
    }
    if(performance.now()-t0>8)break;
  }
}
const chunkFail=new Map();
const obstGrid=new Map();
const navCache=new Map();
function obstAdd(a){
  const gx1=Math.floor(a.x1/5),gx2=Math.floor(a.x2/5),gz1=Math.floor(a.z1/5),gz2=Math.floor(a.z2/5);
  for(let gx=gx1;gx<=gx2;gx++)for(let gz=gz1;gz<=gz2;gz++){
    const k=gx+'_'+gz;let s=obstGrid.get(k);
    if(!s){s=[];obstGrid.set(k,s);}
    s.push(a);
  }
}
function obstRemove(a){
  const gx1=Math.floor(a.x1/5),gx2=Math.floor(a.x2/5),gz1=Math.floor(a.z1/5),gz2=Math.floor(a.z2/5);
  for(let gx=gx1;gx<=gx2;gx++)for(let gz=gz1;gz<=gz2;gz++){
    const s=obstGrid.get(gx+'_'+gz);
    if(s){const i2=s.indexOf(a);if(i2>=0)s.splice(i2,1);}
  }
}
function nearbyAABBs(px,pz){
  const pcx=Math.floor(px/CELL),pcz=Math.floor(pz/CELL),out=[];
  for(let dx=-1;dx<=1;dx++)for(let dz=-1;dz<=1;dz++){
    const e=chunks.get((pcx+dx)+','+(pcz+dz));
    if(e) for(const a of e.aabbs) out.push(a);
  }
  return out;
}
function nearbyLamps(px,pz,R){
  R=R||1;
  const pcx=Math.floor(px/CELL),pcz=Math.floor(pz/CELL),out=[];
  for(let dx=-R;dx<=R;dx++)for(let dz=-R;dz<=R;dz++){
    const e=chunks.get((pcx+dx)+','+(pcz+dz));
    if(!e||!e.lamps)continue;
    const a=e.lamps;
    for(let i=0;i<a.length;i+=4)out.push([a[i],a[i+1],a[i+2],a[i+3]]);
  }
  return out;
}
function nearbyAnchors(px,pz,R){
  R=R||1;
  const pcx=Math.floor(px/CELL),pcz=Math.floor(pz/CELL),out=[];
  for(let dx=-R;dx<=R;dx++)for(let dz=-R;dz<=R;dz++){
    const e=chunks.get((pcx+dx)+','+(pcz+dz));
    if(e){const a=e.anchors;for(let i=0;i<a.length;i+=3)out.push([a[i],a[i+1],a[i+2]]);}
  }
  return out;
}

// ═══════════════════ LINE WALKER (тротуарная сеть) ═══════════════════
function nextSVal(v,dir){
  const k=Math.floor((v-11.5)/44);
  const cands=[44*(k-1)+11.5,44*(k-1)+32.5,44*k+11.5,44*k+32.5,44*(k+1)+11.5,44*(k+1)+32.5,44*(k+2)+11.5,44*(k+2)+32.5];
  let best=null;
  for(const c of cands){
    if(dir>0?c>v+0.6:c<v-0.6){
      if(best===null||Math.abs(c-v)<Math.abs(best-v))best=c;
    }
  }
  return best;
}
function snapS(v){
  const k=Math.round((v-11.5)/44);
  const a=44*k+11.5,b=44*k+32.5;
  return Math.abs(v-a)<Math.abs(v-b)?a:b;
}
function stepTo(cur,tgt,step){const d=tgt-cur;return Math.abs(d)<=step?tgt:cur+Math.sign(d)*step;}

// ═══════════════════ PEDESTRIANS ═══════════════════
const PED_GEO={
  leg:(()=>{const g=new THREE.CylinderGeometry(0.075,0.062,0.9,5);g.translate(0,-0.45,0);return g;})(),
  pelvis:new THREE.BoxGeometry(0.38,0.26,0.26),
  arm:(()=>{const g=new THREE.CylinderGeometry(0.05,0.045,0.62,5);g.translate(0,-0.31,0);return g;})(),
  torso:new THREE.BoxGeometry(0.4,0.62,0.24),
  coat:new THREE.BoxGeometry(0.46,0.55,0.3),
  skirt:(()=>{const g=new THREE.ConeGeometry(0.34,0.85,7);g.translate(0,-0.42,0);return g;})(),
  skirtShort:(()=>{const g=new THREE.ConeGeometry(0.3,0.42,7);g.translate(0,-0.21,0);return g;})(),
  head:new THREE.SphereGeometry(0.135,7,6),
  eye:new THREE.BoxGeometry(0.035,0.045,0.02),
  hairCap:(()=>{const g=new THREE.SphereGeometry(0.15,7,5,0,TAU,0,Math.PI*0.55);return g;})(),
  // v51: раньше hairBob был полным шаром r0.16 вокруг головы r0.135 — прячЬЛ ЛИЦО целиком («уродцы без лиц»);
  // теперь сдвинут назад и сплюснут по Z — лицо открыто
  hairBob:(()=>{const g=new THREE.SphereGeometry(0.16,7,6);g.scale(1,0.95,0.78);g.translate(0,-0.02,-0.05);return g;})(),
  pony:(()=>{const g=new THREE.CylinderGeometry(0.05,0.02,0.35,5);g.translate(0,-0.17,0);return g;})(),
  braid:(()=>{const g=new THREE.CylinderGeometry(0.045,0.03,0.55,5);g.translate(0,-0.27,0);return g;})(),
  hatSanta:(()=>{const g=new THREE.ConeGeometry(0.16,0.3,7);return g;})(),
  hatBrim:new THREE.CylinderGeometry(0.17,0.17,0.06,8),
  hatBeanie:(()=>{const g=new THREE.SphereGeometry(0.155,7,5,0,TAU,0,Math.PI*0.5);return g;})(),
  hatElf:(()=>{const g=new THREE.ConeGeometry(0.13,0.34,6);g.rotateZ(0.35);return g;})(),
  crown:new THREE.CylinderGeometry(0.12,0.13,0.12,6),
  scarf:new THREE.TorusGeometry(0.12,0.045,5,9),
  beard:(()=>{const g=new THREE.SphereGeometry(0.11,6,5);g.scale(1,1.3,0.6);g.translate(0,-0.08,0.05);return g;})(),
  coneBody:(()=>{const g=new THREE.ConeGeometry(0.34,1.1,8);g.translate(0,-0.55,0);return g;})(),
  giftBody:new THREE.BoxGeometry(0.55,0.7,0.45),
  antler:(()=>{const g=new THREE.CylinderGeometry(0.02,0.03,0.3,4);g.translate(0,0.15,0);return g;})(),
  halo:new THREE.TorusGeometry(0.12,0.02,4,10),
  star:(()=>{const g=new THREE.OctahedronGeometry(0.09);return g;})(),
};
const pedMatCache=new Map();
function pmat(hex){let m=pedMatCache.get(hex);if(!m){m=new THREE.MeshLambertMaterial({color:hex});pedMatCache.set(hex,m);}return m;}
function emat(hex){let m=pedMatCache.get('e'+hex);if(!m){m=new THREE.MeshBasicMaterial({color:hex});pedMatCache.set('e'+hex,m);}return m;}

function makePed(rng,kid){
  const g=new THREE.Group();
  const P={g};
  const skin=pick(SKIN,rng);
  const cloth=pick(CLOTH,rng), cloth2=pick(CLOTH,rng);
  const kind=Math.floor(rng()*13);
  let bareLegs=false, bareArms=false, dressColor=null, gc6=cloth2;
  // v35: статичные части запекаются в 1-2 меша (solid/emissive), анимируемые (ноги/руки/юбка/шарф/
  // хвост/косичка/конус/нимб) остаются отдельными Mesh — было ~13 draw calls на пешехода, стало ~6
  const solid=[],emi=[];
  const add=(geo,material,x,y,z)=>{const m=new THREE.Mesh(geo,material);m.position.set(x,y,z);g.add(m);return m;};
  const S=(geo,c,x,y,z,sx,sy,sz,rx)=>pushRT(solid,geo,c,x,y,z,rx||0,0,0,sx,sy,sz);
  const E=(geo,c,x,y,z,sx,sy,sz,rx)=>pushRT(emi,geo,c,x,y,z,rx||0,0,0,sx,sy,sz);
  // ноги
  const legMat=pmat(cloth2);
  P.legL=add(PED_GEO.leg,legMat,0.11,0.9,0);
  P.legR=add(PED_GEO.leg,legMat,-0.11,0.9,0);
  // таз статичен (цвет назначается ниже, после выбора lm) — запекается в solid
  // корпус по типу наряда
  if(kind===0){ // пальто
    S(PED_GEO.torso,cloth,0,1.1,0);
    S(PED_GEO.coat,cloth,0,0.7,0);
  } else if(kind===1){ // платье (иногда короткое и с открытыми плечами)
    dressColor=pick([0xc43a5a,0xd46a9a,0x8a3ac4,0x2e6ac4,0xc43a3a,0x2e7a4a],rng);
    const short=rng()<0.5;
    bareLegs=short; bareArms=rng()<0.6;
    S(PED_GEO.torso,dressColor,0,1.12,0);
    P.skirt=add(short?PED_GEO.skirtShort:PED_GEO.skirt,pmat(dressColor),0,1.03,0);
  } else if(kind===2){ // Санта
    S(PED_GEO.torso,0xc43030,0,1.1,0);
    S(PED_GEO.coat,0xc43030,0,0.7,0);
    E(PED_GEO.beard,0xf0f0f0,0,1.45,0.1);
    S(PED_GEO.hatSanta,0xc43030,0,1.68,0);
    E(PED_GEO.hatBrim,0xf0f0f0,0,1.6,0);
  } else if(kind===3){ // Снегурочка
    dressColor=0x5a8ad4; bareArms=rng()<0.5;
    S(PED_GEO.torso,0x5a8ad4,0,1.12,0);
    P.skirt=add(PED_GEO.skirt,pmat(0x5a8ad4),0,1.03,0);
    E(PED_GEO.crown,0xffd86a,0,1.68,0);
    S(PED_GEO.braid,0xe8e4d8,0,1.5,-0.16);
  } else if(kind===4){ // эльф
    S(PED_GEO.torso,0x2e7a4a,0,1.1,0);
    S(PED_GEO.coat,0x2e7a4a,0,0.7,0);
    S(PED_GEO.hatElf,0x2e7a4a,0,1.66,0);
    S(PED_GEO.hatBrim,0xd4c04a,0,1.58,0);
  } else if(kind===5){ // костюм ёлки
    P.cone=add(PED_GEO.coneBody,pmat(0x1e6a34),0,1.15,0);
    S(PED_GEO.torso,0x1e6a34,0,1.28,0,0.75,0.4,0.75); // v52: плечи — без них руки торчат из воздуха
    E(PED_GEO.star,0xffd86a,0,1.75,0);
    bareLegs=true;
  } else if(kind===6){ // костюм подарка
    gc6=pick([0xc43a3a,0x2e6ac4,0x2e7a4a],rng);
    S(PED_GEO.giftBody,gc6,0,1.05,0);
    E(new THREE.BoxGeometry(0.6,0.1,0.5),0xffe9b0,0,1.05,0);
    E(new THREE.BoxGeometry(0.1,0.75,0.5),0xffe9b0,0,1.05,0);
    bareLegs=true;
  } else if(kind===7){ // олень
    S(PED_GEO.torso,0x7a5230,0,1.1,0);
    S(PED_GEO.coat,0x7a5230,0,0.7,0);
    S(PED_GEO.antler,0x4a3020,0.12,1.62,0);
    S(PED_GEO.antler,0x4a3020,-0.12,1.62,0);
    S(PED_GEO.scarf,0xc43a3a,0,1.36,0);
  } else if(kind===8){ // ангел
    dressColor=0xd8d2f0; bareArms=true; // v52: чистый белый сливался со снегом — тело «исчезало»
    S(PED_GEO.torso,0xd8d2f0,0,1.12,0);
    P.skirt=add(PED_GEO.skirt,pmat(0xd8d2f0),0,1.03,0);
    P.halo=add(PED_GEO.halo,emat(0xffe9b0),0,1.72,0);
    P.halo.rotation.x=Math.PI/2;
  } else if(kind===10){ // Дед Мороз (синяя шуба)
    S(PED_GEO.torso,0x3a5ac4,0,1.1,0);
    S(PED_GEO.coat,0x3a5ac4,0,0.7,0);
    E(PED_GEO.beard,0xf0f0f0,0,1.45,0.1);
    S(PED_GEO.hatSanta,0x3a5ac4,0,1.68,0);
    E(PED_GEO.hatBrim,0xf0f0f0,0,1.6,0);
  } else if(kind===11){ // костюм снеговика
    S(PED_GEO.torso,0xf0f4fa,0,1.1,0);
    S(PED_GEO.coat,0xf0f4fa,0,0.7,0);
    S(new THREE.BoxGeometry(0.07,0.07,0.03),0x22242e,0,0.9,0.17);
    S(new THREE.BoxGeometry(0.07,0.07,0.03),0x22242e,0,0.74,0.17);
    // v51: раньше шляпа снеговика лежала НА БОКУ (конус rotateZ/PI/2) — уродство; теперь чёрный цилиндр
    S(PED_GEO.hatBrim,0x22242e,0,1.63,0);
    S(PED_GEO.hatSanta,0x22242e,0,1.78,0,1.0,1.2,1.0);
  } else if(kind===12){ // пряничный человечек
    S(PED_GEO.torso,0x8a5a2e,0,1.1,0);
    S(PED_GEO.coat,0x8a5a2e,0,0.7,0);
    E(new THREE.BoxGeometry(0.07,0.07,0.03),0xfff2cc,0,0.9,0.17);
    E(new THREE.BoxGeometry(0.07,0.07,0.03),0xfff2cc,0,0.74,0.17);
    S(PED_GEO.scarf,0xf0f0f8,0,1.36,0);
  } else { // свитер и джинсы
    S(PED_GEO.torso,cloth,0,1.1,0);
    S(PED_GEO.coat,cloth2,0,0.74,0);
    if(rng()<0.5) S(PED_GEO.scarf,pick(CLOTH,rng),0,1.36,0);
  }
  const bm={0:cloth,1:dressColor,2:0xc43030,3:0x5a8ad4,4:0x2e7a4a,5:0x1e6a34,6:gc6,7:0x7a5230,8:dressColor,9:cloth2,10:0x3a5ac4,11:0xf0f4fa,12:0x8a5a2e};
  const lm=pmat(bm[kind]||cloth2);
  P.legL.material=lm;P.legR.material=lm;
  pushRT(solid,PED_GEO.pelvis,bm[kind]||cloth2,0,0.88,0,0,0,0);
  // руки
  const armMat=pmat(bareArms&&dressColor?dressColor:(kind===1&&bareArms?skin:cloth));
  // v52: руки прижаты к корпусу (±0.26 -> ±0.22) — раньше торчали из воздуха у узких нарядов
  P.armL=add(PED_GEO.arm,armMat,0.22,1.34,0);
  P.armR=add(PED_GEO.arm,armMat,-0.22,1.34,0);
  if(kind===6){ // v57: у подарка (коробка полуширина 0.275) плечи ±0.22 были ВНУТРИ коробки — руки не видны; выносим наружу и красим в цвет костюма
    P.armL.position.x=0.35;P.armR.position.x=-0.35;
    P.armL.material=pmat(gc6);P.armR.material=pmat(gc6);
  }
  if(bareArms&&dressColor){P.armL.material=pmat(skin);P.armR.material=pmat(skin);}
  // голова и причёска
  S(PED_GEO.head,skin,0,1.52,0);
  // v51: глаза — без них головы-шары читаются как уродцы
  S(PED_GEO.eye,0x1a1a20,0.05,1.55,0.125);
  S(PED_GEO.eye,0x1a1a20,-0.05,1.55,0.125);
  const hc=pick(HAIR,rng);
  const hairKind=Math.floor(rng()*4);
  if(hairKind===0) S(PED_GEO.hairCap,hc,0,1.56,0);
  else if(hairKind===1){S(PED_GEO.hairBob,hc,0,1.52,-0.02);}
  else if(hairKind===2){S(PED_GEO.hairCap,hc,0,1.56,0);P.pony=add(PED_GEO.pony,pmat(hc),0,1.55,-0.14);}
  else {S(PED_GEO.hairCap,hc,0,1.56,0);P.braidH=add(PED_GEO.braid,pmat(hc),0,1.5,-0.16);}
  // головной убор
  if(kind!==2&&kind!==3&&kind!==4&&kind!==10&&kind!==11&&rng()<0.55){
    const hk=Math.floor(rng()*3);
    if(hk===0){S(PED_GEO.hatSanta,pick([0xc43030,0x2e7a4a,0x8a3ac4],rng),0,1.7,0);E(PED_GEO.hatBrim,0xf0f0f0,0,1.62,0);}
    else if(hk===1) S(PED_GEO.hatBeanie,pick([0xc43a3a,0x2e6ac4,0x2e7a4a,0xd4c04a],rng),0,1.6,0);
    else S(PED_GEO.hatBrim,pick(CLOTH,rng),0,1.64,0);
  }
  // шарф (анимируемый вариант — отдельный меш)
  if(kind!==7&&kind!==12&&rng()<0.45){
    P.scarfM=add(PED_GEO.scarf,pmat(pick([0xc43a3a,0x2e6ac4,0xd4c04a,0x2e7a4a],rng)),0,1.38,0);
    P.scarfM.rotation.x=Math.PI/2;
  }
  if(solid.length)g.add(new THREE.Mesh(mergeGeos(solid),MAT_SOLID));
  if(emi.length)g.add(new THREE.Mesh(mergeGeos(emi),MAT_EMISSIVE));
  const s=kid?rand2(rng,0.55,0.68):rand2(rng,0.92,1.08);
  g.scale.setScalar(s);
  return P;
}
const peds=[];
// LOD ИИ пешеходов: far — радиус заморозки (дальше тумана, невидим — ИИ и анимация отключены),
// near — внутри этого радиуса ИИ считается каждый кадр, между near и far — раз в thr кадра
const AI_PED=[{far:55,near:20,thr:4},{far:78,near:30,thr:2},{far:0,near:0,thr:0}];
// ИИ пешеходов не имеет отдельного ползунка — следует за «Пешеходы, %»: меньше пешеходов → агрессивнее LOD
const pedAiLvl=()=>CFG.pedN>66?2:CFG.pedN>33?1:0;
// LOD ИИ авто: far — радиус упрощения (за ним машина просто едет по оси без проверок препятствий)
const AI_CAR=[{far:50},{far:70},{far:0}];
let PED_CAP=WEAK_DEV?60:130,CAR_CAP=WEAK_DEV?12:25;
let PED_TARGET=PED_CAP,CAR_TARGET=CAR_CAP;
function poiPick(rng){
  const cix=Math.round(player.x/CELL),ciz=Math.round(player.z/CELL);
  const bag=[];
  for(let dx=-2;dx<=2;dx++)for(let dz=-2;dz<=2;dz++){
    const t=cellType(cix+dx,ciz+dz);
    const w=t==='bazaar'?3:(t==='park'||t==='bigpark'||t==='grand'?2:0);
    if(!w)continue;
    const px2=(cix+dx)*CELL-player.x,pz2=(ciz+dz)*CELL-player.z;
    if(px2*px2+pz2*pz2<75*75)bag.push([cix+dx,ciz+dz,w]);
  }
  if(!bag.length)return null;
  let tot=0;for(const b of bag)tot+=b[2];
  let r=rng()*tot;
  for(const b of bag){r-=b[2];if(r<=0)return b;}
  return bag[0];
}
// точка считается видимой, если близко к игроку или внутри горизонтального конуса камеры
function pedSpawnVisible(x,z){
  const dx=x-player.x,dz=z-player.z,d2=dx*dx+dz*dz;
  if(d2<26*26)return true;
  if(d2>86*86)return false;
  const d=Math.sqrt(d2);
  const fx=-Math.sin(player.yaw),fz=-Math.cos(player.yaw);
  const half=Math.atan(Math.tan(0.541)*camera.aspect)+0.15;
  return (dx*fx+dz*fz)/d>Math.cos(half);
}
// ═══════ v64: НАВИГАЦИЯ ПЕШЕХОДОВ — маршруты A*, две полосы, перестроение ═══════
// Пешеходы больше не «ездят по рельсам»: они строят маршрут по сетке проходимых мест
// (тротуары, пешеходные зоны, переходы), сглаживают его и идут по точкам. Если путь
// перекрыт — как юнит в стратегии перестраивают маршрут, а если пройти негде — ждут.
const PED_LANE=0.62;                 // полоса вправо по ходу: две полосы везде, где ходят люди
const PED_CROWD_MAX=3;               // больше трёх человек в куче — уже толпа, её обходят
const PED_ZONE_CELLS=['park','bigpark','grand','plaza','bazaar'];
const NAV_S=1.5, NAV_R=90, PED_NAV_R=NAV_R-4;   // сетка навигации: шаг и радиус окна, м
const NAV_SAMPLES=[[0.55,0],[ -0.55,0],[0,0.55],[0,-0.55]];
const NAV_DX=[1,-1,0,0,1,1,-1,-1], NAV_DZ=[0,0,1,-1,1,-1,1,-1];

// ── Проходимая поверхность: 0 — нельзя, 1 — тротуар/пешеходная зона, 2 — переход ──
function navSurface(x,z){
  // v113: переулок проверяем ДО общих правил — иначе «переход» у устья и кольцо
  // тротуара перекрывали дома переулка (навигация считала стену проходимой).
  {const a0=alleySurf(x,z);
   if(a0===3)return 3;
   if(a0===1)return 1;}
  const bx=Math.round(x/CELL)*CELL, bz=Math.round(z/CELL)*CELL;
  const dx=Math.abs(x-bx), dz=Math.abs(z-bz);
  const lat=Math.max(dx,dz);
  // кольцо тротуара вокруг квартала (включая углы и кромку бордюра)
  if(lat>=10&&lat<=13.9)return 1;
  // внутренняя пешеходная часть квартала: парк, площадь, базар, grand
  if(lat<10){
    const t=cellType(Math.round(x/CELL),Math.round(z/CELL));
    return PED_ZONE_CELLS.indexOf(t)>=0?1:0;
  }
  // переходы через дорогу — продолжение полосы тротуара
  const kx=Math.round((x-22)/CELL), kz=Math.round((z-22)/CELL);
  const rx=Math.abs(x-(kx*CELL+22)), rz=Math.abs(z-(kz*CELL+22));
  if(rx<=8.4&&dz>=9.9&&dz<=13.9)return 2;
  if(rz<=8.4&&dx>=9.9&&dx<=13.9)return 2;
  // пешеходные улицы: проезжая часть тоже пешеходная
  if(rx<=13.9&&isPedX(kx,Math.round(z/CELL)))return 1;
  if(rz<=13.9&&isPedZ(kz,Math.round(x/CELL)))return 1;
  return 1;
}
// v110: проходимость переулков и их устьев — в stripWalk (переходов через улицу нет).
// препятствие с запасом под радиус пешехода
function navBlocked(x,z,m){
  const R=m===undefined?0.34:m;
  const gx=Math.floor(x/5),gz=Math.floor(z/5);
  for(let ix=gx-1;ix<=gx+1;ix++)for(let iz=gz-1;iz<=gz+1;iz++){
    const s=obstGrid.get(ix+'_'+iz);
    if(!s)continue;
    for(let k=0;k<s.length;k++){
      const b=s[k];
      if(x>b.x1-R&&x<b.x2+R&&z>b.z1-R&&z<b.z2+R)return true;
    }
  }
  return false;
}
// клетка навигации (кэш: мир процедурный, но в пределах окна пересчитывается только новое)
function navCellType(gx,gz){
  const key=gx+'_'+gz;
  const cv=navCache.get(key);
  if(cv!==undefined)return cv;
  const x=(gx+0.5)*NAV_S,z=(gz+0.5)*NAV_S;
  let s=navSurface(x,z),px2=x,pz2=z;
  if(!s){
    for(let i=0;i<NAV_SAMPLES.length;i++){
      const xx=x+NAV_SAMPLES[i][0],zz=z+NAV_SAMPLES[i][1],ss=navSurface(xx,zz);
      if(ss){s=ss;px2=xx;pz2=zz;break;}
    }
  }
  const v=(s&&!navBlocked(px2,pz2,0.34))?s:0;
  if(v===1&&roadStripAt(x,z))return 3; // v104: застроенная полоса вне устья/мостика — стена для A*
  if(navCache.size>120000)navCache.clear();
  navCache.set(key,v);
  return v;
}
let navDirty=false;
function navInvalidateRect(x1,z1,x2,z2){
  navDirty=true;
  if(!navCache.size)return;
  const gx1=Math.floor(x1/NAV_S),gx2=Math.floor(x2/NAV_S);
  const gz1=Math.floor(z1/NAV_S),gz2=Math.floor(z2/NAV_S);
  for(let gx=gx1;gx<=gx2;gx++)for(let gz=gz1;gz<=gz2;gz++)navCache.delete(gx+'_'+gz);
}
// ── Окно навигации вокруг игрока ──
let navGX0=0,navGZ0=0,navW=0,navH=0,navGrid=null,navBX=1e9,navBZ=1e9,navAge=0;
function navCellAt(gx,gz){
  if(gx<navGX0||gz<navGZ0||gx>=navGX0+navW||gz>=navGZ0+navH)return 0;
  return navGrid[(gz-navGZ0)*navW+(gx-navGX0)];
}
function navBuild(){
  navGX0=Math.floor((player.x-NAV_R)/NAV_S);
  navGZ0=Math.floor((player.z-NAV_R)/NAV_S);
  navW=Math.round(2*NAV_R/NAV_S);navH=navW;
  const n=navW*navH;
  if(!navGrid||navGrid.length!==n)navGrid=new Uint8Array(n);
  for(let gz=0;gz<navH;gz++){
    const wz=navGZ0+gz;
    for(let gx=0;gx<navW;gx++)navGrid[gz*navW+gx]=navCellType(navGX0+gx,wz);
  }
  navBX=player.x;navBZ=player.z;navAge=0;navDirty=false;
  rsAge=1e9;      // окно сдвинулось — брони маршрутов пересчитываются на новых индексах
}
function navSnap(x,z,maxR){
  const gx=Math.floor(x/NAV_S),gz=Math.floor(z/NAV_S);
  if(navCellType(gx,gz))return[gx,gz];
  const rmax=Math.max(1,Math.ceil(maxR/NAV_S));
  for(let r=1;r<=rmax;r++){
    let best=null,bd=1e9;
    for(let dx=-r;dx<=r;dx++)for(let dz=-r;dz<=r;dz++){
      if(Math.max(Math.abs(dx),Math.abs(dz))!==r)continue;
      const cx=gx+dx,cz=gz+dz;
      if(!navCellType(cx,cz))continue;
      const wx=(cx+0.5)*NAV_S-x,wz=(cz+0.5)*NAV_S-z,d=wx*wx+wz*wz;
      if(d<bd){bd=d;best=[cx,cz];}
    }
    if(best)return best;
  }
  return null;
}
function navNearestFree(x,z,maxR){
  const gx=Math.floor(x/NAV_S),gz=Math.floor(z/NAV_S);
  if(navCellType(gx,gz))return{x:(gx+0.5)*NAV_S,z:(gz+0.5)*NAV_S};
  const rmax=Math.max(1,Math.ceil(maxR/NAV_S));
  for(let r=1;r<=rmax;r++){
    let best=null,bd=1e9;
    for(let dx=-r;dx<=r;dx++)for(let dz=-r;dz<=r;dz++){
      if(Math.max(Math.abs(dx),Math.abs(dz))!==r)continue;
      const cx=gx+dx,cz=gz+dz;
      if(!navCellType(cx,cz))continue;
      const wx=(cx+0.5)*NAV_S-x,wz=(cz+0.5)*NAV_S-z,d=wx*wx+wz*wz;
      if(d<bd){bd=d;best={x:(cx+0.5)*NAV_S,z:(cz+0.5)*NAV_S};}
    }
    if(best)return best;
  }
  return null;
}
// ── A* ──
let navG=null,navFrom=null,navState=null,navStampA=null,navCurStamp=0;
let navHeapI=null,navHeapF=null,navHeapN=0;
function navHpush(i,f){
  let k=navHeapN++;
  navHeapI[k]=i;navHeapF[k]=f;
  while(k>0){
    const par=(k-1)>>1;
    if(navHeapF[par]<=navHeapF[k])break;
    const ti=navHeapI[par],tf=navHeapF[par];
    navHeapI[par]=navHeapI[k];navHeapF[par]=navHeapF[k];navHeapI[k]=ti;navHeapF[k]=tf;k=par;
  }
}
function navHpop(){
  const top=navHeapI[0];
  const li=navHeapI[--navHeapN],lf=navHeapF[navHeapN];
  if(navHeapN>0){
    let k=0;navHeapI[0]=li;navHeapF[0]=lf;
    for(;;){
      let l=2*k+1;if(l>=navHeapN)break;
      const r=l+1;let m=l;
      if(r<navHeapN&&navHeapF[r]<navHeapF[l])m=r;
      if(navHeapF[k]<=navHeapF[m])break;
      const ti=navHeapI[m],tf=navHeapF[m];
      navHeapI[m]=navHeapI[k];navHeapF[m]=navHeapF[k];navHeapI[k]=ti;navHeapF[k]=tf;k=m;
    }
  }
  return top;
}
function navOct(a,b){
  const ax=a%navW,az=(a/navW)|0,bx=b%navW,bz=(b/navW)|0;
  const dx=Math.abs(ax-bx),dz=Math.abs(az-bz);
  return (dx+dz)+(1.41421-2)*Math.min(dx,dz);
}
function navLos(x1,z1,x2,z2){
  const dx=x2-x1,dz=z2-z1;
  const n=Math.max(1,Math.ceil(Math.hypot(dx,dz)/0.5));
  for(let i=1;i<=n;i++){
    const t=i/n,x=x1+dx*t,z=z1+dz*t;
    if(!navSurface(x,z))return false;
    if(navBlocked(x,z,0.28))return false;
  }
  return true;
}
function navSmooth(pts){
  if(pts.length<=2)return pts;
  const out=[pts[0]];
  let i=0;
  while(i<pts.length-1){
    let j=pts.length-1;
    while(j>i+1&&!navLos(pts[i].x,pts[i].z,pts[j].x,pts[j].z))j--;
    out.push(pts[j]);i=j;
  }
  return out;
}
function navFindPath(sx,sz,tx,tz,opt){
  if(!navGrid)navBuild();
  const pSpd=Math.max(0.6,(opt&&opt.speed)||1.2), pSelf=(opt&&opt.self)||null;
  const ss=navSnap(sx,sz,4),tt=navSnap(tx,tz,8);
  if(!ss||!tt)return null;
  const inGrid=function(c){return c[0]>=navGX0&&c[1]>=navGZ0&&c[0]<navGX0+navW&&c[1]<navGZ0+navH;};
  if(!inGrid(ss)||!inGrid(tt))return null;
  const si=(ss[1]-navGZ0)*navW+(ss[0]-navGX0);
  const ti=(tt[1]-navGZ0)*navW+(tt[0]-navGX0);
  const n=navW*navH;
  if(!navG||navG.length!==n){
    navG=new Float32Array(n);navFrom=new Int32Array(n);navState=new Uint8Array(n);
    navStampA=new Uint32Array(n);navHeapI=new Int32Array(n);navHeapF=new Float32Array(n);
  }
  navCurStamp++;if(navCurStamp>4000000000)navCurStamp=1;
  navHeapN=0;
  navG[si]=0;navFrom[si]=-1;navState[si]=1;navStampA[si]=navCurStamp;
  navHpush(si,navOct(si,ti));
  let best=si,bestH=navOct(si,ti),exp=0,found=false;
  while(navHeapN>0&&exp<4500){
    const cur=navHpop();
    if(navState[cur]===2)continue;
    navState[cur]=2;exp++;
    if(cur===ti){found=true;best=ti;break;}
    const cx=cur%navW+navGX0, cz=((cur/navW)|0)+navGZ0;
    for(let k=0;k<8;k++){
      const nx=cx+NAV_DX[k],nz=cz+NAV_DZ[k];
      if(nx<navGX0||nz<navGZ0||nx>=navGX0+navW||nz>=navGZ0+navH)continue;
      const ni=(nz-navGZ0)*navW+(nx-navGX0);
      const ct=navGrid[ni];
      if(!ct)continue;
      if(ct===3)continue; // v104: застроенная полоса между устьями — ни пройти, ни диагонально срезать
      if(k>=4){
        const a=navGrid[(cz-navGZ0)*navW+(nx-navGX0)];
        const b2=navGrid[(nz-navGZ0)*navW+(cx-navGX0)];
        if(!a||!b2)continue;
        if(a===3||b2===3)continue; // v104: диагональ через стену домов запрещена
      }
      let step=(k<4?1:1.41421)*(ct===2?1.7:1);
      // другие пешеходы — часть планирования: платим за клетку в момент прибытия туда.
      // Маршрут поэтому обходит и стоящих, и тех, кто будет здесь через пару секунд
      const oc=rsCostAt(ni,(navG[cur])*NAV_S/pSpd+0.3,pSelf);
      if(oc>0)step+=oc>=2?2.0:0.9;
      // v66: плотность людей. Кучу из трёх и больше маршрут старается обойти,
      // а не протолкнуться через неё (себя при этом не считаем).
      // v115: в переулке (alleySurf===1) штраф сильно снижен — иначе группа из 2-3
      // делала бы узкий переулок непроходимым и все вставали бы намертво.
      if(crowdLayer){
        let cw=crowdLayer[ni];
        if(cw>1){
          const wx2=(nx+0.5)*NAV_S,wz2=(nz+0.5)*NAV_S;
          const qx=wx2-sx,qz=wz2-sz;
          if(qx*qx+qz*qz<=CROWD_R*CROWD_R)cw--;
          if(cw>1){
            const inAlley=alleySurf(wx2,wz2)===1;
            step+=Math.min(inAlley?0.9:2.4,(cw-1)*(inAlley?0.2:0.6));
            if(cw>=PED_CROWD_MAX)step+=inAlley?0.4:2.2;
          }
        }
      }
      const ng=navG[cur]+step;
      if(navStampA[ni]!==navCurStamp||ng<navG[ni]){
        navStampA[ni]=navCurStamp;navG[ni]=ng;navFrom[ni]=cur;navState[ni]=1;
        const h=navOct(ni,ti);
        navHpush(ni,ng+h);
        if(h<bestH){bestH=h;best=ni;}
      }
    }
  }
  let cur=found?ti:best;
  if(cur===si)return null;
  const cells=[];let guard=0;
  while(cur!==-1&&guard++<n+4){
    cells.push(cur);
    if(cur===si)break;
    cur=navFrom[cur];
  }
  cells.reverse();
  const pts=[];
  for(let i=0;i<cells.length;i++){
    const c=cells[i],gx=c%navW+navGX0,gz=((c/navW)|0)+navGZ0;
    const an=navCellAnchor(gx,gz);
    pts.push(an||{x:(gx+0.5)*NAV_S,z:(gz+0.5)*NAV_S});
  }
  pts[0]={x:sx,z:sz};
  if(found)pts[pts.length-1]={x:tx,z:tz};
  const sm=navSmooth(pts);
  sm.reached=found;   // false — маршрут неполный: до цели не дойти
  return sm;
}
// ближайшая ТОЧКА (не центр клетки), где реально можно стоять
function navSurfacePoint(x,z,maxR){
  if(navSurface(x,z)>0&&!navBlocked(x,z,0.30))return{x:x,z:z};
  for(let r=0.25;r<=maxR+1e-6;r+=0.25){
    for(let a=0;a<8;a++){
      const ang=a*Math.PI/4;
      const xx=x+Math.cos(ang)*r, zz=z+Math.sin(ang)*r;
      if(navSurface(xx,zz)>0&&!navBlocked(xx,zz,0.30))return{x:xx,z:zz};
    }
  }
  return null;
}
// опорная точка клетки: именно туда можно реально встать (центр клетки у кромки может быть уже вне поверхности)
function navCellAnchor(gx,gz){
  if(!navCellType(gx,gz))return null;
  const x=(gx+0.5)*NAV_S,z=(gz+0.5)*NAV_S;
  if(navSurface(x,z)>0&&!navBlocked(x,z,0.30))return{x:x,z:z};
  for(let i=0;i<NAV_SAMPLES.length;i++){
    const xx=x+NAV_SAMPLES[i][0],zz=z+NAV_SAMPLES[i][1];
    if(navSurface(xx,zz)>0&&!navBlocked(xx,zz,0.30))return{x:xx,z:zz};
  }
  return null;
}
// ═══ v65: БРОНЬ МАРШРУТОВ — кто и когда окажется на пути ═══
// Каждый пешеход публикует свой маршрут как цепочку «клетка + время прибытия».
// A* платит за клетку в тот момент, когда пешеход там окажется, поэтому маршрут
// прокладывается в обход не только тех, кто стоит сейчас, но и тех, кто будет
// там через секунду-две. Сетка — та же, что у A*, так что всё это дешёвые чтения.
const RS_T=0.7, RS_N=40, RS_HOR=RS_T*RS_N;      // слот 0.7 с, горизонт 28 с
let rsLayer=null, rsAge=1e9;
function rsAlloc(){
  const n=(navW*navH*RS_N)|0;
  if(!rsLayer||rsLayer.length!==n)rsLayer=new Uint8Array(n);
  else rsLayer.fill(0);
}
function rsSlot(t){let s=(t/RS_T)|0;return s<0?0:(s>=RS_N?RS_N-1:s);}
function rsCellIndex(x,z){
  const gx=Math.floor(x/NAV_S),gz=Math.floor(z/NAV_S);
  if(gx<navGX0||gz<navGZ0||gx>=navGX0+navW||gz>=navGZ0+navH)return -1;
  return (gz-navGZ0)*navW+(gx-navGX0);
}
function rsPut(x,z,t0,t1){
  const c=rsCellIndex(x,z);
  if(c<0)return;
  const s0=rsSlot(t0),s1=rsSlot(t1),base=c*RS_N;
  for(let s=s0;s<=s1;s++){
    const v=rsLayer[base+s]+1;
    rsLayer[base+s]=v>7?7:v;
  }
}
// маршрут пешехода как «где буду и когда»: шаг ~1 м по остатку ломаной, с полосой вправо
function rsWalk(p,put){
  const spd=Math.max(0.7,p.speed||1.2);
  if(p.stage!=='go'||!p.path||p.pi>=p.path.length){
    put(p.px,p.pz,0.05,2.5);           // стоит — держит место ещё пару секунд
    return;
  }
  let x=p.px,z=p.pz,dist=0;
  for(let i=p.pi;i<p.path.length;i++){
    const q=p.path[i];
    const dx=q.x-x,dz=q.z-z,d=Math.hypot(dx,dz);
    if(d<1e-3)continue;
    const ux=dx/d,uz=dz/d;
    const n=Math.max(1,Math.ceil(d));
    for(let k=1;k<=n;k++){
      const f=k/n;
      const t=(dist+d*f)/spd;
      if(t>RS_HOR)return;
      const wx=x+dx*f,wz=z+dz*f;
      put(wx+uz*PED_LANE,wz-ux*PED_LANE,t,t+0.55);
    }
    dist+=d;x=q.x;z=q.z;
    if(dist/spd>RS_HOR)return;
  }
}
function rsBuild(){
  if(!navGrid)return;
  rsAlloc();
  for(const p of peds){if(!p.dead)rsWalk(p,rsPut);}
  crowdBuild();
  rsAge=0;
}
// ═══ v66: ПЛОТНОСТЬ ЛЮДЕЙ — карта «сколько человек рядом с клеткой» ═══
// Считается вместе с бронями маршрутов (5 раз в секунду). A* платит за плотные клетки,
// поэтому маршрут обходит не только тех, кто встанет ровно на его клетку, но и кучи вообще.
const CROWD_R=2.4;                  // радиус «рядом», м
let crowdLayer=null;
function crowdBuild(){
  if(!navGrid)return;
  const n=navW*navH;
  if(!crowdLayer||crowdLayer.length!==n)crowdLayer=new Uint8Array(n);
  else crowdLayer.fill(0);
  const rad2=CROWD_R*CROWD_R, rr=Math.ceil(CROWD_R/NAV_S);
  for(const p of peds){
    if(p.dead)continue;
    const gx=Math.floor(p.px/NAV_S),gz=Math.floor(p.pz/NAV_S);
    for(let dx=-rr;dx<=rr;dx++)for(let dz=-rr;dz<=rr;dz++){
      const ix=gx+dx,iz=gz+dz;
      if(ix<navGX0||iz<navGZ0||ix>=navGX0+navW||iz>=navGZ0+navH)continue;
      const wx=(ix+0.5)*NAV_S,wz=(iz+0.5)*NAV_S;
      const qx=wx-p.px,qz=wz-p.pz;
      if(qx*qx+qz*qz>rad2)continue;
      const c=(iz-navGZ0)*navW+(ix-navGX0);
      const v=crowdLayer[c]+1;
      crowdLayer[c]=v>15?15:v;
    }
  }
}
// свои брони на время планирования не считаем: иначе пешеход объезжает сам себя
function rsSelfMap(p){
  const m=new Map();
  rsWalk(p,function(x,z,t0,t1){
    const c=rsCellIndex(x,z);
    if(c<0)return;
    const s0=rsSlot(t0),s1=rsSlot(t1);
    for(let s=s0;s<=s1;s++){const k=c*64+s;m.set(k,(m.get(k)||0)+1);}
  });
  return m;
}
function rsCostAt(ci,t,self){
  if(!rsLayer)return 0;
  const base=ci*RS_N,s=rsSlot(t);
  let c=rsLayer[base+s];
  if(!c)return 0;
  if(self){
    const own=self.get(ci*64+s)||0;
    c-=own;
  }
  return c>0?c:0;
}
// человек прямо по ходу в пределах dist (и стоящие, и идущие)
function pedAhead(p,vx,vz,dist){
  const r2=dist*dist;
  for(const q of peds){
    if(q===p)continue;
    const dx=q.px-p.px,dz=q.pz-p.pz;
    if(dx*dx+dz*dz>r2)continue;
    const along=dx*vx+dz*vz,side=Math.abs(dx*vz-dz*vx);
    if(along>0.05&&side<0.66)return q;
  }
  return null;
}

// не проходим сквозь человека: шаг, который сближает ближе 0.45 м, запрещён.
// v66: плюс не вливаемся в кучу: если в новой точке рядом (1.2 м) уже трое и больше,
// а сейчас рядом меньше — стоим, пока куча не рассосётся или маршрут не перестроится
const PED_NEAR2=1.44;   // «рядом» — 1.2 м
function pedStepFree(p,nx,nz){
  let nearNew=0,nearCur=0;
  for(const q of peds){
    if(q===p||q.dead)continue;
    const dx=q.px-nx,dz=q.pz-nz,d2=dx*dx+dz*dz;
    if(d2<0.176){
      const ox=q.px-p.px,oz=q.pz-p.pz;
      if(d2<ox*ox+oz*oz)return false;
    }
    if(d2<PED_NEAR2)nearNew++;
    const cx=q.px-p.px,cz=q.pz-p.pz;
    if(cx*cx+cz*cz<PED_NEAR2)nearCur++;
  }
  if(nearNew>=PED_CROWD_MAX&&nearNew>nearCur)return false;
  return true;
}
// сколько людей рядом с точкой (без самого пешехода)
function pedCrowdAt(x,z,rad,self){
  let n=0;const r2=rad*rad;
  for(const q of peds){
    if(q===self||q.dead)continue;
    const dx=q.px-x,dz=q.pz-z;
    if(dx*dx+dz*dz<r2)n++;
  }
  return n;
}
// ── Очередь запросов маршрута (несколько за кадр, как у юнитов в стратегиях) ──
const navQueue=[];
function navRequest(p){
  if(p.reqPending)return;
  p.reqPending=true;
  p.reqId=(p.reqId||0)+1;
  if(navQueue.length<600)navQueue.push({p:p,id:p.reqId});
}
function navPump(){
  if(!navQueue.length)return;
  let done=0;
  while(navQueue.length&&done<4){
    const q=navQueue.shift();
    const p=q.p;
    if(!p||p.dead||p.reqId!==q.id)continue;
    p.reqPending=false;
    if(!p.goal||p.stage!=='go')continue;
    done++;
    const g=p.goal;
    let t=navNearestFree(g.x,g.z,Math.min(7,(g.r||1)+2.5));
    if(t){const sp=navSurfacePoint(t.x,t.z,1.2);if(sp)t=sp;}
    const self=t?rsSelfMap(p):null;
    const path=t?navFindPath(p.px,p.pz,t.x,t.z,{speed:p.speed||1.2,self:self}):null;
    let ok=false;
    if(path&&path.length>1){
      // неполный маршрут годится, только если он подводит почти к цели. Иначе пешеход
      // доходил до обрыва маршрута, не считал цель достигнутой и шёл обратно — «туда-сюда»
      const end=path[path.length-1];
      ok=path.reached||Math.hypot(end.x-t.x,end.z-t.z)<2.6;
    }
    if(ok){
      p.path=path;p.pi=0;p.repaths=0;p.noPath=0;
      p.lastX=p.px;p.lastZ=p.pz;p.stuckT=0;p.jamT=0;p.blockT=0;
    }else{
      p.path=null;p.noPath=(p.noPath||0)+1;
      p.bad={x:g.x,z:g.z,t:40,r:3};
      pedReleaseClaim(p);
      p.stage='stand';p.standLeft=2+Math.random()*3.5;p.goal=null;p.spd=0;
      p.paceT=0;p.revN=0;p.paceX0=p.px;p.paceZ0=p.pz;
    }
  }
}

// ── Цели: витрины, лавочки, прилавки ──
function nearbySpots(px,pz,r){
  const pcx=Math.round(px/CELL),pcz=Math.round(pz/CELL),out=[];
  for(let dx=-2;dx<=2;dx++)for(let dz=-2;dz<=2;dz++){
    const e=chunks.get((pcx+dx)+','+(pcz+dz));
    if(!e||!e.spots)continue;
    for(const s of e.spots){
      const d=Math.hypot(s.x-px,s.z-pz);
      if(d<r)out.push(s);
    }
  }
  return out;
}
// ── Заявки на цели: одно место — один пешеход (иначе двое сходятся в одну точку) ──
const goalClaims=new Map();
function goalKeyOf(s){return s.x.toFixed(1)+'_'+s.z.toFixed(1);}
function pedReleaseClaim(p){
  if(p.goalKey&&goalClaims.get(p.goalKey)===p)goalClaims.delete(p.goalKey);
  p.goalKey=null;
}
function pickGoalSpot(px,pz,exc,bad,self){
  const list=nearbySpots(px,pz,60);
  // три прохода: строгий → без учёта занятости → без «плохих» зон.
  // Нужно, чтобы пешеход в толпе не оставался совсем без цели и не стоял часами.
  for(let pass=0;pass<3;pass++){
    let tot=0;const ws=[];
    for(const s of list){
      if(exc&&Math.abs(s.x-exc.x)<1&&Math.abs(s.z-exc.z)<1)continue;
      if(pass<2&&bad&&(bad.t||0)>0&&Math.hypot(s.x-bad.x,s.z-bad.z)<(bad.r||2))continue;
      // место уже выбран другим пешеходом — туда не идём (иначе двое сходятся в точку)
      const k=goalKeyOf(s),owner=goalClaims.get(k);
      if(pass<2&&owner&&owner!==self)continue;
      if(pass===0){
        // на месте уже кто-то стоит — тоже не идём
        let busy=false;
        for(const q of peds){
          if(q===self||q.spd>0.12)continue;
          const qx=q.px-s.x,qz=q.pz-s.z;
          if(qx*qx+qz*qz<1.2){busy=true;break;}
        }
        if(busy)continue;
      }
      // v66: туда, где уже стоят/толпятся трое и больше, не идём
      const crowd=pedCrowdAt(s.x,s.z,2.6,self);
      if(pass<2&&crowd>=PED_CROWD_MAX)continue;
      const d=Math.hypot(s.x-px,s.z-pz);
      const w=1/(8+d)/(1+crowd*0.7);
      ws.push([s,w]);tot+=w;
    }
    if(tot){
      let r=Math.random()*tot;
      for(const e of ws){r-=e[1];if(r<=0)return e[0];}
      return ws[0][0];
    }
  }
  return null;
}

// ── Желание нового маршрута ──
function pedNewGoal(p){
  pedReleaseClaim(p);
  const s=pickGoalSpot(p.px,p.pz,p.goal,p.bad,p);
  if(!s){p.goal=null;p.stage='stand';p.standLeft=2+Math.random()*3;p.spd=0;p.path=null;return;}
  p.goal=s;p.goalKey=goalKeyOf(s);goalClaims.set(p.goalKey,p);
  p.stage='go';p.repaths=0;p.waitT=0;p.stuckT=0;p.jamT=0;p.spd=0;
  p.path=null;p.pi=0;p.noPath=0;p.yieldT=0;p.blockT=0;
  p.paceT=0;p.revN=0;p.paceX0=p.px;p.paceZ0=p.pz;
  navRequest(p);
}
// «остаться на месте»: маршрут перекрыт или пешеход мечется в тесном месте
// v115: НЕ замораживаем надолго и не чёрным списком на 25 с — группа тогда не
// рассасывается. Просто коротко стоим (2–3 с) и сразу берём НОВУЮ цель в другой стороне.
function pedStandHere(p,minT,maxT,blackR){
  pedReleaseClaim(p);
  p.goal=null;p.path=null;p.pi=0;p.spd=0;p.stage='stand';
  p.standLeft=2+Math.random()*3;
  p.repaths=0;p.noPath=0;p.stuckT=0;p.blockT=0;p.waitT=0;p.revN=0;p.paceT=0;
  p.paceX0=p.px;p.paceZ0=p.pz;
  if(blackR)p.bad={x:p.px,z:p.pz,t:6,r:blackR};   // v115: 6 с вместо 25 — место быстро освобождается
}
// ── Спавн ──
function pedFindSpawn(rng){
  for(let i=0;i<26;i++){
    const a=rng()*TAU, r=30+rng()*36;
    const x=player.x+Math.cos(a)*r, z=player.z+Math.sin(a)*r;
    if(pedSpawnVisible(x,z))continue;
    if(!navSurface(x,z)||navBlocked(x,z,0.40))continue;
    return{x:x,z:z};
  }
  return null;
}
function spawnPedGroup(){
  const rng=Math.random;
  const sp=pedFindSpawn(rng);
  if(!sp)return;
  const fam=rng()<0.4;
  const n=fam?1+Math.floor(rng()*2):1;   // v66: не больше двух — иначе сразу куча
  const a=rng()*TAU, ux=Math.cos(a), uz=Math.sin(a);
  const speed=rand2(rng,1.0,1.6)*(fam?0.85:1);
  for(let i=0;i<n;i++){
    let x=sp.x+ux*i*0.95+rand2(rng,-0.15,0.15);
    let z=sp.z+uz*i*0.95+rand2(rng,-0.15,0.15);
    if(!navSurface(x,z)||navBlocked(x,z,0.35)){x=sp.x+ux*i*1.1;z=sp.z+uz*i*1.1;}
    // не спавним внутрь другого пешехода: сдвигаем по ходу, иначе двое встают в одну точку
    for(const q of peds){
      const qx=q.px-x,qz=q.pz-z;
      if(qx*qx+qz*qz<0.5){x+=ux*0.9;z+=uz*0.9;}
    }
    if(!navSurface(x,z)||navBlocked(x,z,0.35))continue;
    const kid=fam?rng()<0.5:rng()<0.15;
    const P=makePed(rng,kid);
    const p={P:P,uid:(spawnPedGroup.uid=(spawnPedGroup.uid||0)+1),
      px:x,pz:z,hx:ux,hz:uz,speed:speed*rand2(rng,0.9,1.1),spd:0,
      t:rng()*10,wob:rng()*10,kid:kid,path:null,pi:0,repaths:0,stuckT:0,jamT:0,waitT:0,
      lastX:x,lastZ:z,goal:null,goalKey:null,stage:'go',standLeft:0,reqId:0,reqPending:false,
      yieldT:0,noPath:0,progT:0,blockT:0,revN:0,paceT:0,paceX0:x,paceZ0:z,mvx:0,mvz:0};
    P.g.position.x=x;P.g.position.z=z;P.g.position.y=walkSurfY(x,z); // v70: сразу на землю (рельеф)
    P.g.rotation.y=Math.atan2(ux,uz);
    scene.add(P.g);
    peds.push(p);
    pedNewGoal(p);
  }
}
// ── Движение ──
// точка пригодна для шага: проходимая поверхность и не внутри препятствия
function pedGroundFree(x,z){return navSurface(x,z)>0&&!navBlocked(x,z,0.30);}
function pedFreeAhead(p,vx,vz,dist){
  for(let s=0.12;s<=dist+1e-6;s+=0.30){
    const x=p.px+vx*s,z=p.pz+vz*s;
    if(!navSurface(x,z)||navBlocked(x,z,0.30))return false;
  }
  return true;
}
function pedResolveObstacles(p){
  for(let it=0;it<2;it++){
    const gx=Math.floor(p.px/5),gz=Math.floor(p.pz/5);
    let moved=false;
    for(let ix=gx-1;ix<=gx+1;ix++)for(let iz=gz-1;iz<=gz+1;iz++){
      const s=obstGrid.get(ix+'_'+iz);
      if(!s)continue;
      for(let k=0;k<s.length;k++){
        const b=s[k];
        const cx=clamp(p.px,b.x1,b.x2),cz=clamp(p.pz,b.z1,b.z2);
        const dx=p.px-cx,dz=p.pz-cz,d2=dx*dx+dz*dz;
        if(d2<0.1024){
          if(d2>1e-6){const d=Math.sqrt(d2);p.px+=dx/d*(0.32-d);p.pz+=dz/d*(0.32-d);}
          else{
            const dl=p.px-b.x1,dr=b.x2-p.px,dt2=p.pz-b.z1,db=b.z2-p.pz;
            const m=Math.min(dl,dr,dt2,db);
            if(m===dl)p.px-=(dl+0.32);else if(m===dr)p.px+=(dr+0.32);
            else if(m===dt2)p.pz-=(dt2+0.32);else p.pz+=(db+0.32);
          }
          moved=true;
        }
      }
    }
    if(!moved)break;
  }
}
function pedCarAhead(p){
  const fx=p.px+(p.hx||0)*1.2, fz=p.pz+(p.hz||0)*1.2;
  for(const c of cars){
    const cx=c.g.position.x,cz=c.g.position.z;
    if(Math.abs(cx-p.px)>5||Math.abs(cz-p.pz)>5)continue;
    const hx=c.axis==='x'?1.4:2.6,hz=c.axis==='x'?2.6:1.4;
    if(fx>cx-hx-0.4&&fx<cx+hx+0.4&&fz>cz-hz-0.4&&fz<cz+hz+0.4&&c.v>0.4)return true;
  }
  return false;
}
function pedAI(p,dt){
  if(p.bad&&p.bad.t>0)p.bad.t-=dt;
  if((p.jamT||0)>0.8){p.jamT=0;p.stuckT=(p.stuckT||0)+0.9;}
  else p.jamT=Math.max(0,(p.jamT||0)-dt*0.4);
  if(p.stage==='stand'){
    p.spd=Math.max(0,p.spd-dt*5);
    p.standLeft-=dt;
    p.waitT=0;p.stuckT=0;
    // v66: стоять в куче больше трёх не хотим — расходимся, место больше не берём
    p.crowdT=(p.crowdT||0)+dt;
    if(p.crowdT>0.8){
      p.crowdT=0;
      if(pedCrowdAt(p.px,p.pz,2.0,p)>=PED_CROWD_MAX){
        p.standLeft=Math.min(p.standLeft,0.7+Math.random());
        if(p.goal)p.bad={x:p.goal.x,z:p.goal.z,t:15,r:3};
        p.goal=null;
      }
    }
    if(p.standLeft<=0)pedNewGoal(p);
    return;
  }
  if((p.yieldT||0)>0){
    p.yieldT-=dt;p.spd=Math.max(0,p.spd-dt*6);
    if(p.yieldT>0)return;
  }
  if(pedCarAhead(p)){p.yieldT=0.55;p.spd=Math.max(0,p.spd-dt*6);return;}
  if(!p.path||p.pi>=p.path.length){
    p.spd=Math.max(0,p.spd-dt*5);
    if(!p.path&&!p.reqPending)navRequest(p);
    return;
  }
  // ── текущая опорная точка маршрута ──
  // идём строго вперёд по ломаной: точки, до которых уже дошли (<0.9 м), пропускаем,
  // целимся в первую оставшуюся. Прицел всегда впереди по маршруту, поэтому направление
  // не скачет и пешеход не топчется на месте (раньше прицел «на 1.7 м вперёд» у петляющей
  // ломаной попадал в пару сантиметров от пешехода, и он дёргался влево-вправо)
  let guard=0;
  while(p.pi<p.path.length-1&&Math.hypot(p.path[p.pi].x-p.px,p.path[p.pi].z-p.pz)<0.9&&guard++<6)p.pi++;
  let wp=p.path[p.pi];
  let dx=wp.x-p.px,dz=wp.z-p.pz,d=Math.hypot(dx,dz);
  const last=p.pi>=p.path.length-1;
  if(last&&d<0.7){
    // пришли: стоим у цели 4–16 с, в толпе — чуть меньше
    p.stage='stand';
    let crowd=0;
    if(p.goal)for(const q of peds){
      if(q===p)continue;
      const qx=q.px-p.goal.x,qz=q.pz-p.goal.z;
      if(qx*qx+qz*qz<25)crowd++;
    }
    if(crowd>=PED_CROWD_MAX){
      // v66: у цели собралась толпа — не задерживаемся и это место больше не берём
      p.standLeft=0.8+Math.random()*1.4;
      if(p.goal)p.bad={x:p.goal.x,z:p.goal.z,t:20,r:4};
    } else p.standLeft=clamp((4+Math.random()*12)*(crowd>2?0.75:1),4,16);
    p.spd=0;p.path=null;p.pi=0;
    if(p.goal){p.faceX=p.goal.x;p.faceZ=p.goal.z;}
    return;
  }
  if(d<1e-4){p.pi++;return;}
  const tgtX=wp.x,tgtZ=wp.z;
  let ux=tgtX-p.px,uz=tgtZ-p.pz,ud=Math.hypot(ux,uz);
  if(ud<1e-4){p.pi++;return;}
  ux/=ud;uz/=ud;
  // полоса вправо по ходу — и встречные расходятся, и попутные идут рядом
  const useLane=(ud>1.45||(p.laneOn&&ud>1.05))&&!(last&&d<1.6);
  p.laneOn=useLane;
  let tx=tgtX, tz=tgtZ;
  if(useLane){
    const lx=tgtX+uz*PED_LANE, lz=tgtZ-ux*PED_LANE;
    if(navSurface(lx,lz)>0&&!navBlocked(lx,lz,0.30)){tx=lx;tz=lz;}
  }
  const ddx=tx-p.px,ddz=tz-p.pz,dd=Math.hypot(ddx,ddz);
  if(dd>1e-4){ux=ddx/dd;uz=ddz/dd;}
  // прицел в стороне от проходимой полосы (у кромки, у полосы) — идём прямо на waypoint
  if(!pedFreeAhead(p,ux,uz,Math.min(0.6,Math.max(0.35,dd)))){
    const wx2=wp.x-p.px,wz2=wp.z-p.pz,wd2=Math.hypot(wx2,wz2);
    if(wd2>1e-3){ux=wx2/wd2;uz=wz2/wd2;}
  }
  // объезд препятствий: сторону обхода держим, а не перебираем каждый кадр
  let vx=ux,vz=uz;
  const probe=clamp(dd+0.35,0.5,1.7);
  p.avoidT=Math.max(0,(p.avoidT||0)-dt);
  if(p.avoidT<=0)p.avoidSide=0;
  // другие пешеходы участвуют в движении: человек впереди вплотную — не виляем и не толкаемся,
  // а стоим на месте и ждём, как юнит с перекрытым проходом
  let blocked=false, slowCap=0;
  const who=pedAhead(p,ux,uz,Math.max(1.1,probe));
  if(who){
    const wd=Math.hypot(who.px-p.px,who.pz-p.pz);
    const sameDir=(who.hx||0)*ux+(who.hz||0)*uz;   // >0 — идём в одну сторону
    if(who.spd<0.15){
      // человек стоит прямо на пути: не встаём колом — всегда пробуем обойти/шаг в сторону
      if(wd<0.75)slowCap=0.12;            // v115: не hard-stop, а почти-стоим и виляем вбок
      else if(wd<1.3)slowCap=0.35;
    }else if(sameDir>-0.2){
      slowCap=Math.max(0.25,Math.min(who.spd,p.speed*0.95));
    }else if(wd<0.5){
      // встречный вплотную: уступает тот, у кого номер больше — но не встаёт, а шагает вбок
      if((who.uid||0)>(p.uid||0))slowCap=0.12;
      else slowCap=0.3;
    }else slowCap=Math.max(0.3,who.spd*0.6);
  }
  if(!blocked&&!pedFreeAhead(p,vx,vz,probe)){
    const order=p.avoidSide>0?[0.45,0.9,1.35,1.9,-0.45,-0.9,-1.35,-1.9]
      :p.avoidSide<0?[-0.45,-0.9,-1.35,-1.9,0.45,0.9,1.35,1.9]
      :[0.45,-0.45,0.9,-0.9,1.35,-1.35,1.9,-1.9];
    let ok=false;
    for(const a of order){
      const ca=Math.cos(a),sa=Math.sin(a);
      const nx=ux*ca-uz*sa,nz=ux*sa+uz*ca;
      if(pedFreeAhead(p,nx,nz,probe)){vx=nx;vz=nz;ok=true;p.avoidSide=a>0?1:-1;p.avoidT=0.8;break;}
    }
    // v115: все углы заняты — шаг ПЕРПЕНДИКУЛЯРНО в сторону (гарантированно разойтись),
    // а не вставать колом. В узком переулке шаг вбок по латерали — единственный выход.
    if(!ok){
      const latX=uz, latZ=-ux;                       // перпендикуляр к ходу
      if(pedFreeAhead(p,latX,latZ,0.5)||pedStepFree(p,p.px+latX*0.6,p.pz+latZ*0.6)){vx=latX;vz=latZ;ok=true;p.avoidSide=1;}
      else if(pedFreeAhead(p,-latX,-latZ,0.5)||pedStepFree(p,p.px-latX*0.6,p.pz-latZ*0.6)){vx=-latX;vz=-latZ;ok=true;p.avoidSide=-1;}
      if(!ok)blocked=true;
    }
  }
  if(blocked){vx=0;vz=0;slowCap=0;}
  const want=(vx||vz)?1:0;
  const tgt=want?(slowCap?Math.min(p.speed,slowCap):p.speed):0;
  p.spd+=clamp(tgt-p.spd,-dt*3.4,dt*2.8);
  if(p.spd<0.02)p.spd=0;
  let step=p.spd*dt;
  let moved=false;
  if(step>0&&!pedStepFree(p,p.px+vx*step,p.pz+vz*step)){step=0;p.spd=Math.min(p.spd,0.2);}
  if(step>0){
    const nx=p.px+vx*step, nz=p.pz+vz*step;
    // v66: шаг проверяется и по проходимости поверхности, и по препятствиям (столбы, ножки палаток,
    // стволы). Раньше проверялась только поверхность, а препятствие ловилось лишь «на глазок» —
    // поэтому у столба можно было проскочить сквозь него
    const okX=pedGroundFree(nx,p.pz), okZ=pedGroundFree(p.px,nz);
    if(pedGroundFree(nx,nz)){p.px=nx;p.pz=nz;p.hx=vx;p.hz=vz;moved=true;p.ax=0;}
    // скользим вдоль кромки одной и той же осью, а не переключаемся каждый кадр
    else if(p.ax===2&&okZ){p.pz=nz;p.hx=0;p.hz=Math.sign(vz)||0;moved=true;}
    else if(p.ax===1&&okX){p.px=nx;p.hx=Math.sign(vx)||0;p.hz=0;moved=true;}
    else if(okX){p.px=nx;p.hx=Math.sign(vx)||0;p.hz=0;moved=true;p.ax=1;}
    else if(okZ){p.pz=nz;p.hx=0;p.hz=Math.sign(vz)||0;moved=true;p.ax=2;}
    else{p.ax=0;}
  }
  if(!want||!moved){
    p.waitT=(p.waitT||0)+dt;
    p.blockT=(p.blockT||0)+dt;
    if(p.blockT>1.0){p.blockT=0;p.stuckT=(p.stuckT||0)+1.1;}
    if(!moved&&want)p.spd=Math.min(p.spd,0.45);
  }else{p.waitT=0;p.blockT=Math.max(0,(p.blockT||0)-dt*2);}
  // нет чистого сдвига за 1.2 с — считаем, что маршрут перекрыт, даже если пешеход «дрожит»
  p.slideT=(p.slideT||0)+dt;
  if(p.slideT>1.2){
    const nm=Math.hypot(p.px-(p.slideX===undefined?p.px:p.slideX),p.pz-(p.slideZ===undefined?p.pz:p.slideZ));
    if(nm<0.3)p.stuckT=(p.stuckT||0)+1.0;
    p.slideT=0;p.slideX=p.px;p.slideZ=p.pz;
  }
  // детектор «туда-сюда»: частые развороты при отсутствии общего продвижения → стоим на месте.
  // Считаем только по реальному шагу: дёргание «на месте» за развороты не принимается
  if(moved){
    const fl=(p.mvx||0)*p.hx+(p.mvz||0)*p.hz;
    if(fl<-0.4)p.revN=(p.revN||0)+1;
    else if(fl>0.4)p.revN=Math.max(0,(p.revN||0)-0.5);
    p.mvx=p.hx;p.mvz=p.hz;
  }
  p.paceT=(p.paceT||0)+dt;
  if(p.paceT>6){
    const net=Math.hypot(p.px-(p.paceX0===undefined?p.px:p.paceX0),p.pz-(p.paceZ0===undefined?p.pz:p.paceZ0));
    if((p.revN||0)>=3&&net<6){pedStandHere(p,3,7,3);return;}
    p.paceT=0;p.revN=0;p.paceX0=p.px;p.paceZ0=p.pz;
  }
  pedResolveObstacles(p);
  // прогресс: оцениваем сдвиг за окно, а не за кадр
  p.progT=(p.progT||0)+dt;
  if(p.path&&p.progT>0.6){
    const mv=Math.hypot(p.px-(p.lastX===undefined?p.px:p.lastX),p.pz-(p.lastZ===undefined?p.pz:p.lastZ));
    if(mv>0.18){p.lastX=p.px;p.lastZ=p.pz;p.stuckT=Math.max(0,(p.stuckT||0)-0.3);}
    else p.stuckT=(p.stuckT||0)+0.6;
    p.progT=0;
  }
  if((p.stuckT||0)>1.6){
    p.stuckT=0;
    p.repaths=(p.repaths||0)+1;
    // перестроение маршрута с учётом людей; если пройти так и не удалось — постоять на месте
    if(p.repaths>2)pedStandHere(p,2.5,5,3);
    else{navRequest(p);}
  }
}
// ── Коридор препятствий — используется автопешеходом игрока ──
function pedCorridor(px,pz,axis,dir){
  const latIsX=axis==='z';
  const fx=latIsX?0:dir,fz=latIsX?dir:0;
  const lc=latIsX?px:pz;
  let bestD=1e9,bl1=0,bl2=0,bcar=false,bcv=0,bcd=0,bbb=null;
  const scan=(x1,z1,x2,z2,isCar,cv,cd,bb)=>{
    let dE,dX,l1,l2;
    if(latIsX){dE=fz>0?z1-pz:pz-z2;dX=fz>0?z2-pz:pz-z1;l1=x1;l2=x2;}
    else{dE=fx>0?x1-px:px-x2;dX=fx>0?x2-px:px-x1;l1=z1;l2=z2;}
    if(dX<-0.25||dE>3.4)return;
    if(l2<lc-0.55||l1>lc+0.55)return;
    const d=Math.max(dE,0);
    if(d<bestD){bestD=d;bl1=l1;bl2=l2;bcar=!!isCar;bcv=cv||0;bcd=cd||0;bbb=bb||null;}
  };
  const cgx=Math.floor(px/5),cgz=Math.floor(pz/5);
  for(let ix=cgx-1;ix<=cgx+1;ix++)for(let iz=cgz-1;iz<=cgz+1;iz++){
    const s=obstGrid.get(ix+'_'+iz);
    if(s)for(const b of s)scan(b.x1,b.z1,b.x2,b.z2,false,0,0,b);
  }
  for(const c of cars){
    const cx=c.g.position.x,cz=c.g.position.z;
    if(Math.abs(cx-px)>9||Math.abs(cz-pz)>9)continue;
    const hx=c.axis==='x'?1.3:2.45,hz=c.axis==='x'?2.45:1.3;
    const cd=(latIsX?c.axis==='z':c.axis==='x')?c.dir:0;
    scan(cx-hx,cz-hz,cx+hx,cz+hz,true,c.v,cd);
  }
  return bestD===1e9?null:{d:bestD,l1:bl1,l2:bl2,car:bcar,cv:bcv,cd:bcd,bb:bbb};
}

function updatePeds(dt){
  const now=performance.now();
  const AI=AI_PED[pedAiLvl()];
  const far2=AI.far*AI.far,near2=AI.near*AI.near;
  const cr=Math.min(90,Math.max(55,1.73/scene.fog.density)),cr2=cr*cr;
  updatePeds.fr=(updatePeds.fr||0)+1;
  const fr=updatePeds.fr;
  // окно навигации перестраивается по мере ухода игрока
  navAge+=dt;
  if(!navGrid||Math.hypot(player.x-navBX,player.z-navBZ)>6||(navDirty&&navAge>0.8)||navAge>20)navBuild();
  rsAge+=dt;
  if(!rsLayer||rsAge>0.2)rsBuild();      // маршруты всех пешеходов обновляются 5 раз в секунду
  navPump();
  for(let i=peds.length-1;i>=0;i--){
    const p=peds[i];
    const dx0=p.px-player.x,dz0=p.pz-player.z;
    p.pd2=dx0*dx0+dz0*dz0;
    {
      const vis=p.pd2<cr2;
      if(p.P.g.visible!==vis)p.P.g.visible=vis;
      if(vis&&p.pd2>1225){
        if(!p.lodFar){p.lodFar=1;if(p.P.pony)p.P.pony.visible=false;if(p.P.braidH)p.P.braidH.visible=false;if(p.P.scarfM)p.P.scarfM.visible=false;if(p.P.halo)p.P.halo.visible=false;}
      }else if(vis&&p.lodFar){p.lodFar=0;if(p.P.pony)p.P.pony.visible=true;if(p.P.braidH)p.P.braidH.visible=true;if(p.P.scarfM)p.P.scarfM.visible=true;if(p.P.halo)p.P.halo.visible=true;}
    }
    if(AI.far&&p.pd2>far2){
      // v70: дальний пешеход не анимируется, но обязан стоять на земле своего места
      p.P.g.position.y=walkSurfY(p.px,p.pz);
      if(p.pd2>PED_NAV_R*PED_NAV_R){pedReleaseClaim(p);scene.remove(p.P.g);p.dead=true;peds.splice(i,1);}
      continue;
    }
    const doAI=!AI.thr||p.pd2<near2||(fr%AI.thr)===0;
    if(doAI)pedAI(p,dt);
    // ── визуальная часть ──
    const still=p.spd<0.06;
    p.wobA=lerp(p.wobA===undefined?0:p.wobA,still?0:1,Math.min(1,dt*4));
    const wob=Math.sin(p.wob+now*0.001)*0.16*p.wobA;
    const rx=p.hz||0,rz=-(p.hx||0);
    p.P.g.position.set(p.px+rx*wob,0,p.pz+rz*wob);
    let tgtAng=null;
    if(still&&p.faceX!==undefined)tgtAng=Math.atan2(p.faceX-p.px,p.faceZ-p.pz);
    else if(still&&p.goal)tgtAng=Math.atan2(p.goal.x-p.px,p.goal.z-p.pz);
    else if(p.hx!==undefined&&p.hz!==undefined)tgtAng=Math.atan2(p.hx,p.hz);
    if(tgtAng!==null){
      let dd=(tgtAng-p.P.g.rotation.y)%TAU;
      if(dd>Math.PI)dd-=TAU;else if(dd<-Math.PI)dd+=TAU;
      p.P.g.rotation.y+=dd*Math.min(1,dt*8);
    }
    if(!still)p.t+=dt*p.spd*(p.kid?4.4:3.4);
    const s1=Math.sin(p.t),c1=Math.cos(p.t);
    const legA=still?0:(p.kid?0.62:0.45),armA=still?0:(p.kid?0.75:0.4);
    if(p.P.legL){p.P.legL.rotation.x=s1*legA;p.P.legR.rotation.x=-s1*legA;}
    if(p.P.armL){p.P.armL.rotation.x=-s1*armA;p.P.armR.rotation.x=s1*armA;}
    if(p.kid)p.P.g.rotation.z=s1*0.06;
    if(p.P.skirt){p.P.skirt.rotation.x=c1*0.07;p.P.skirt.rotation.z=s1*0.05;}
    if(p.P.scarfM)p.P.scarfM.position.y=1.38+Math.abs(c1)*0.02;
    if(p.P.pony)p.P.pony.rotation.x=c1*0.15;
    if(p.P.braidH)p.P.braidH.rotation.x=c1*0.12;
    if(p.P.cone)p.P.cone.rotation.z=c1*0.05;
    if(p.P.halo)p.P.halo.position.y=1.72+Math.abs(s1)*0.015;
    p.P.g.position.y=walkSurfY(p.px,p.pz)+Math.abs(c1)*0.02+(p.kid?Math.abs(s1)*0.07:0);
    if(p.pd2>PED_NAV_R*PED_NAV_R){pedReleaseClaim(p);scene.remove(p.P.g);p.dead=true;peds.splice(i,1);}
  }
  // мягкое расталкивание пешеходов (стоящих не толкаем вбок — они просто расходятся)
  for(let i=0;i<peds.length;i++){
    const a=peds[i];
    for(let j=i+1;j<peds.length;j++){
      const b=peds[j];
      if(AI.far&&a.pd2>far2&&b.pd2>far2)continue;
      const dx=b.px-a.px,dz=b.pz-a.pz;
      const d2=dx*dx+dz*dz;
      if(d2<0.36&&d2<=1e-6){
        // двое в одной точке: расталкиваем детерминированно по номеру
        const ang=((a.uid||0)%12)*0.5236+((b.uid||0)%3)*0.13;
        a.px-=(Math.cos(ang))*0.05;a.pz-=(Math.sin(ang))*0.05;
        b.px+=(Math.cos(ang))*0.05;b.pz+=(Math.sin(ang))*0.05;
        continue;
      }
      if(d2<0.64){
        const d=Math.sqrt(d2),sep=(0.8-d)*0.5;
        // стоящего не сдвигаем: прохожий обходит его сам. Иначе идущий мимо «заменял» стоящего
        const aStill=a.spd<0.08,bStill=b.spd<0.08;
        let wa=1,wb=1;
        if(aStill&&!bStill){wa=0;wb=2;}
        else if(bStill&&!aStill){wa=2;wb=0;}
        const nx=dx/d,nz=dz/d;
        const ca=Math.min(0.22,sep*wa),cb=Math.min(0.22,sep*wb);
        a.px-=nx*ca;a.pz-=nz*ca;
        b.px+=nx*cb;b.pz+=nz*cb;
        if(d<0.9){
          if((a.hx*dx+a.hz*dz)/d>0.55)a.jamT=(a.jamT||0)+dt;
          if((b.hx*-dx+b.hz*-dz)/d>0.55)b.jamT=(b.jamT||0)+dt;
        }
      }
    }
  }
  for(const p of peds){
    const dx=p.px-player.x,dz=p.pz-player.z,d2=dx*dx+dz*dz;
    if(d2<0.49&&d2>1e-6){
      const d=Math.sqrt(d2),k=(0.7-d)/d;
      p.px+=dx*k*0.8;p.pz+=dz*k*0.8;
      player.x-=dx*k*0.25;player.z-=dz*k*0.25;
    }
  }
  for(const c of cars){
    const hx=c.axis==='x'?1.25:2.4,hz=c.axis==='x'?2.4:1.25;
    const cx0=c.g.position.x,cz0=c.g.position.z;
    for(const p of peds){
      if(AI.far&&p.pd2>far2)continue;
      const dx=p.px-cx0,dz=p.pz-cz0;
      if(Math.abs(dx)>hx||Math.abs(dz)>hz)continue;
      const ox=hx-Math.abs(dx),oz=hz-Math.abs(dz);
      if(ox<oz)p.px+=(dx>=0?ox:-ox);
      else p.pz+=(dz>=0?oz:-oz);
    }
  }
  // страховка: расталкивание не должно выносить пешехода с проходимой поверхности
  for(const p of peds){
    if(navSurface(p.px,p.pz)===0){
      const f=navSurfacePoint(p.px,p.pz,3);
      if(f){p.px=f.x;p.pz=f.z;}
    }else if(navBlocked(p.px,p.pz,0.30)){
      pedResolveObstacles(p);
    }
  }
  let _sg=0;while(peds.length<PED_TARGET&&_sg++<3)spawnPedGroup();
}

// ═══════════════════ CARS ═══════════════════
const cars=[];
const CAR_WREATH=new THREE.TorusGeometry(0.26,0.08,6,12);
// v51: скруглённый бокс — rounded-rect профиль + фаска (кузов/кабина машин). Кэш по размеру:
// машины редки, а геометрия одна на все — строится один раз. Лёгкое скругление r≈0.15
// читается как «округлый кузов», но не превращает машину в «буханку».
const RB_CACHE=new Map();
function RB(w,h,d,r){
  const key=w+'|'+h+'|'+d+'|'+r;
  let g=RB_CACHE.get(key);
  if(g)return g;
  const bs=r*0.75,bt=r*0.75;
  const sh=new THREE.Shape();
  const hw=w/2-bs,hd=d/2-bs,rr=Math.min(r,hw*0.9,hd*0.9);
  sh.moveTo(-hw+rr,-hd);
  sh.lineTo(hw-rr,-hd); sh.quadraticCurveTo(hw,-hd,hw,-hd+rr);
  sh.lineTo(hw,hd-rr); sh.quadraticCurveTo(hw,hd,hw-rr,hd);
  sh.lineTo(-hw+rr,hd); sh.quadraticCurveTo(-hw,hd,-hw,hd-rr);
  sh.lineTo(-hw,-hd+rr); sh.quadraticCurveTo(-hw,-hd,-hw+rr,-hd);
  const depth=Math.max(0.02,h-2*bt);
  g=new THREE.ExtrudeGeometry(sh,{depth:depth,bevelEnabled:true,bevelThickness:bt,bevelSize:bs,bevelSegments:2,curveSegments:3});
  g.rotateX(-Math.PI/2);
  g.translate(0,-depth/2,0);
  RB_CACHE.set(key,g);
  return g;
}
function buildCarMesh(rng){
  const g=new THREE.Group();
  const col=pick(CAR_COLORS,rng);
  // v35: все статические части запекаются в 2 меша (solid+emissive) вместо ~30 отдельных Mesh
  const solid=[],emi=[];
  const S=(geo,c,x,y,z,sx,sy,sz,rx,rz)=>pushRT(solid,geo,c,x,y,z,rx||0,0,rz||0,sx,sy,sz);
  const E=(geo,c,x,y,z,sx,sy,sz)=>pushRT(emi,geo,c,x,y,z,0,0,0,sx,sy,sz);
  // v52: 4 вида авто — седан, кроссовер, минибус, пикап
  const kind=Math.floor(rng()*4);
  const decor=rng();
  const gc=pick([0xc43a3a,0x2e7a4a,0x2e6ac4],rng);
  let bw,bd,gy; // ширина/длина кузова и высота бортовой гирлянды
  if(kind===0){ // седан
    bw=2.0;bd=4.2;gy=0.72;
    S(RB(2.0,0.7,4.2,0.15),col,0,0.75,0);
    S(RB(1.7,0.6,2.2,0.12),col,0,1.35,-0.3);
    S(BOX,col,0,1.08,1.35,1.8,0.1,1.3);
    S(BOX,SNOW_TOP,0,1.16,1.35,1.7,0.05,1.2);
    S(BOX,SNOW_TOP,0,1.68,-0.3,1.6,0.06,2.1);
    // v52: лобовое и заднее стекло наклонены как у реальных авто (поворот вокруг X).
    // Раньше поворот шёл вокруг Z — «стёкла» заваливались набок
    S(BOX,0x18222e,0,1.38,0.82,1.5,0.56,0.04,-0.45);
    S(BOX,0x18222e,0,1.38,-1.44,1.5,0.56,0.04,0.45);
    S(BOX,0x18222e,0.86,1.4,-0.3,0.03,0.34,1.6);
    S(BOX,0x18222e,-0.86,1.4,-0.3,0.03,0.34,1.6);
    S(BOX,0x2a2a34,1.005,0.78,0.6,0.02,0.55,0.04);
    S(BOX,0x2a2a34,-1.005,0.78,0.6,0.02,0.55,0.04);
    S(BOX,0xd0d4dc,1.01,0.98,0.3,0.04,0.05,0.2);
    S(BOX,0xd0d4dc,-1.01,0.98,0.3,0.04,0.05,0.2);
    S(BOX,0x3a3a44,0,1.72,0.2,1.5,0.05,0.1);
    S(BOX,0x3a3a44,0,1.72,-0.8,1.5,0.05,0.1);
    if(decor>0.35){
      S(BOX,gc,0.25,1.92,-0.3,0.42,0.34,0.42);
      E(BOX,0xffe9b0,0.25,1.92,-0.3,0.46,0.08,0.1);
      if(decor>0.7){
        S(BOX,0xd4c04a,-0.3,1.89,-0.35,0.34,0.28,0.34);
        E(BOX,0xffe9b0,-0.3,1.89,-0.35,0.38,0.07,0.09);
      }
    }
  } else if(kind===1){ // кроссовер — выше, крупнее колёса, рейлинги
    bw=2.1;bd=4.3;gy=1.0;
    S(RB(2.1,0.95,4.3,0.18),col,0,0.88,0);
    S(RB(1.9,0.68,2.6,0.14),col,0,1.66,-0.1);
    S(BOX,SNOW_TOP,0,2.02,-0.1,1.8,0.06,2.5);
    S(BOX,0x18222e,0,1.62,1.28,1.7,0.6,0.04,-0.4);
    S(BOX,0x18222e,0,1.62,-1.48,1.7,0.6,0.04,0.4);
    S(BOX,0x18222e,0.96,1.64,-0.1,0.03,0.36,2.0);
    S(BOX,0x18222e,-0.96,1.64,-0.1,0.03,0.36,2.0);
    S(BOX,0x3a3a44,0.7,2.04,-0.1,0.06,0.06,2.4);
    S(BOX,0x3a3a44,-0.7,2.04,-0.1,0.06,0.06,2.4);
    if(decor>0.55){
      S(BOX,gc,0.3,2.22,-0.1,0.42,0.3,0.42);
      E(BOX,0xffe9b0,0.3,2.22,-0.1,0.46,0.08,0.1);
    }
  } else if(kind===2){ // минибус — высокий цельный кузов, ёлка на крыше
    bw=2.1;bd=4.6;gy=1.15;
    S(RB(2.1,1.5,4.6,0.2),col,0,1.05,0);
    S(BOX,SNOW_TOP,0,1.84,0,1.9,0.06,4.3);
    S(BOX,0x18222e,0,1.45,2.32,1.8,0.72,0.04,-0.12);
    S(BOX,0x18222e,1.06,1.4,0.9,0.03,0.52,1.15);
    S(BOX,0x18222e,-1.06,1.4,0.9,0.03,0.52,1.15);
    S(BOX,0x18222e,1.06,1.4,-0.9,0.03,0.52,1.15);
    S(BOX,0x18222e,-1.06,1.4,-0.9,0.03,0.52,1.15);
    S(BOX,0x5a3a22,0,1.95,-0.3,0.1,0.24,0.1);
    S(CONE6,0x1e6a34,0,2.3,-0.3,0.55,0.85,0.55);
    E(BOX,0xffd86a,0,2.76,-0.3,0.14,0.14,0.14);
  } else { // пикап — кабина спереди, открытый кузов с подарками
    bw=2.0;bd=4.4;gy=0.98;
    S(RB(2.0,0.75,4.4,0.15),col,0,0.72,0);
    S(RB(1.8,0.7,1.6,0.12),col,0,1.35,0.9);
    S(BOX,SNOW_TOP,0,1.72,0.9,1.7,0.06,1.5);
    S(BOX,0x18222e,0,1.36,1.76,1.6,0.52,0.04,-0.4);
    S(BOX,0x18222e,0.91,1.34,0.9,0.03,0.34,1.2);
    S(BOX,0x18222e,-0.91,1.34,0.9,0.03,0.34,1.2);
    S(BOX,0x8a8f9a,0.93,1.12,-1.15,0.06,0.4,2.05);
    S(BOX,0x8a8f9a,-0.93,1.12,-1.15,0.06,0.4,2.05);
    S(BOX,0x8a8f9a,0,1.12,-2.12,1.86,0.4,0.07);
    S(BOX,SNOW_TOP,0.35,1.36,-1.4,0.45,0.08,0.45);
    if(decor>0.5){
      S(BOX,gc,-0.3,1.32,-1.5,0.4,0.32,0.4);
      E(BOX,0xffe9b0,-0.3,1.32,-1.5,0.44,0.08,0.1);
    } else {
      S(BOX,SNOW_TOP,-0.35,1.33,-0.85,0.4,0.07,0.4);
    }
  }
  // бампера, фары, габариты — привязаны к габаритам кузова
  S(BOX,0x2a2a34,0,0.42,bd/2+0.05,bw+0.05,0.2,0.16);
  S(BOX,0x2a2a34,0,0.42,-bd/2-0.05,bw+0.05,0.2,0.16);
  E(BOX,0xfff2cc,-bw*0.3,gy+0.02,bd/2+0.04,0.3,0.2,0.06);
  E(BOX,0xfff2cc,bw*0.3,gy+0.02,bd/2+0.04,0.3,0.2,0.06);
  E(BOX,0xff3a3a,-bw*0.3,gy+0.02,-bd/2-0.04,0.3,0.16,0.06);
  E(BOX,0xff3a3a,bw*0.3,gy+0.02,-bd/2-0.04,0.3,0.16,0.06);
  if(decor<0.85){
    S(CAR_WREATH,0x1e6a34,0,gy+0.1,bd/2+0.08,1,1,1);
    E(BOX,0xff3a3a,0,gy+0.36,bd/2+0.08,0.16,0.12,0.08);
  }
  // v52: колёса из готовой повёрнутой геометрии (ось X), выступают из-под кузова —
  // полностью видны с боков, у всех осей одинаковые
  const wr=kind===0?0.35:kind===2?0.42:0.4;
  const wz=bd*0.33;
  // v54: колёса читаются как колёса с любого ракурса:
  // 1) тёмная арка-окантовка на борту — шина выходит из арки, а не «торчит» из стенки кузова;
  // 2) шина чуть светлее дороги (0x2e323b) — силуэт виден и сзади, и спереди;
  // 3) ступица небольшая (0.48 радиуса колеса) — вокруг неё виден тёмный обод шины
  //    (крупный белый диск раньше выглядел как «белая лицевая часть»), при этом
  //    ступица выступает за шину на 0.04 с каждой стороны — светлый штрих виден спереди/сзади
  const bb=kind===0?0.4:kind===1?0.405:kind===2?0.3:0.345; // низ кузова
  for(const sd of[-1,1])for(const zf of[-1,1]){
    S(BOX,0x23262e,sd*(bw/2+0.015),(wr*2.05+bb)/2,zf*wz,0.06,wr*2.05-bb,wr*2.6);
    S(WHEEL,0x2e323b,sd*(bw/2+0.05),wr,zf*wz,0.34,wr,wr);
    S(WHEEL,0xbfc8d4,sd*(bw/2+0.05),wr,zf*wz,0.42,wr*0.48,wr*0.48);
  }
  // v52: бортовая гирлянда — светящиеся ТОЧКИ, как на уличных гирляндах,
  // но вдвое мельче (0.17 против 0.34); общий материал MAT_GLOW_PTS —
  // компенсация размера и туман работают так же
  const gn=9,half=bd*0.4;
  const pa=new Float32Array(gn*2*3),pc2=new Float32Array(gn*2*3),ps2=new Float32Array(gn*2);
  let q=0;
  for(const sd of[-1,1])for(let i2=0;i2<gn;i2++){
    pa[q*3]=sd*(bw/2+0.04);pa[q*3+1]=gy;pa[q*3+2]=-half+2*half*i2/(gn-1);
    const cc=COLC(FEST[(i2+kind)%FEST.length]);
    pc2[q*3]=cc.r;pc2[q*3+1]=cc.g;pc2[q*3+2]=cc.b;ps2[q]=0.17;q++;
  }
  const gg=new THREE.BufferGeometry();
  gg.setAttribute('position',new THREE.BufferAttribute(pa,3));
  gg.setAttribute('pcolor',new THREE.BufferAttribute(pc2,3));
  gg.setAttribute('size',new THREE.BufferAttribute(ps2,1));
  g.add(new THREE.Points(gg,MAT_GLOW_PTS));
  if(solid.length)g.add(new THREE.Mesh(mergeGeos(solid),MAT_SOLID));
  if(emi.length)g.add(new THREE.Mesh(mergeGeos(emi),MAT_EMISSIVE));
  return g;
}
// v113: конец отрезка упирается в застроенный перекрёсток (переулок его занял) —
// сквозного проезда нет, это тупик. Раньше машины ехали «в лоб» переулку и
// останавливались в нём, а при полном ИИ оказывались между домами.
function segDeadEnd(axis,k,seg){
  if(axis==='z')return juncFilled(k,seg-1)||juncFilled(k,seg);
  return juncFilled(seg-1,k)||juncFilled(seg,k);
}
function isRoadSeg(axis,k,seg){
  if(axis==='x'?isPedX(k,seg):isPedZ(k,seg))return false;
  if(roadClosed(axis,k,seg))return false;   // v95: улица застроена — проезда нет

  // v96/v99: серия закрытых отрезков целиком непроходима для машин (не только точка спавна)
  if(roadClosed(axis,k,seg-1)||roadClosed(axis,k,seg+1))return false;
  if(k%2===0){
    if(axis==='x'){ if(regionType(k/2,Math.floor(seg/2)))return false; }
    else{ if(regionType(Math.floor(seg/2),k/2))return false; }
  }
  return true;
}
// v99: расстояние до ближайшего застроенного отрезка впереди по ходу машины (для разворота ДО стены)
function roadClosedAhead(c){
  const axis=carGeomAxis(c.axis),k=c.k,dir=c.dir;
  const seg=Math.floor((c.pos+22)/CELL);
  for(let s=0;s<=5;s++){
    const sg=seg+dir*s;
    if(!isRoadSeg(axis,k,sg)){
      const edge=dir>0?sg*CELL-22:sg*CELL+22;
      return (edge-c.pos)*dir;
    }
    // v113: дальний торец отрезка упирается в застроенный перекрёсток — стена
    const jl=dir>0?sg:sg-1;
    const kz=axis==='z'?k:jl, jx=axis==='z'?jl:k;
    if(juncFilled(kz,jx))return (jl*CELL+22-dir*8-c.pos)*dir;
  }
  return Infinity;
}
function roadEndDist(c){
  const seg=Math.floor((c.pos+22)/CELL);
  const sg=seg+(c.dir>0?1:-1);
  if(!isRoadSeg(carGeomAxis(c.axis),c.k,sg))return Math.abs((c.dir>0?sg*CELL-22:sg*CELL+22)-c.pos);
  return Infinity;
}
// v72: наклон машины по уклону дороги вдоль хода движения (вбок дороги не наклоняются)
function carTilt(c){
  const lat=c.k*CELL+22+c.lane, da=2.4;
  let ya,yb;
  if(c.axis==='x'){ya=groundY(lat,c.pos+c.dir*da);yb=groundY(lat,c.pos-c.dir*da);}
  else{ya=groundY(c.pos+c.dir*da,lat);yb=groundY(c.pos-c.dir*da,lat);}
  const pitch=Math.atan2(ya-yb,2*da);
  if(c.g.rotation.order!=='YXZ')c.g.rotation.order='YXZ';
  c.g.rotation.x=-pitch;
  c.g.rotation.z=0;
}
function respawnCar(c,near){
  const rng=Math.random;
  c.stuck=0;c.uT=0;c.revT=0;c.uTn=0;
  let best=null,bestScore=-1;
  for(let t=0;t<40;t++){
    const axis=rng()<0.5?'x':'z';
    const k=Math.round(((axis==='x'?player.x:player.z)-22)/CELL)+Math.floor(rand(-4,5));
    const dir=rng()<0.5?1:-1;
    const lane=dir>0?-3.6:3.6;
    const pos=player[axis==='x'?'z':'x']+pick([-1,1],rng)*rand(40,100);
    const speed=rand2(rng,3.5,6);
    const seg=Math.floor((pos+22)/CELL);
    const wx=axis==='x'?k*CELL+22+lane:pos;
    const wz=axis==='x'?pos:k*CELL+22+lane;
    let dMin=1e9;
    for(const o of cars){
      if(o===c)continue;
      let d;
      if(o.axis===axis&&o.k===k)d=Math.abs(o.pos-pos);
      else if(o.axis===axis)d=1e9;
      else d=Math.max(Math.abs(o.g.position.x-wx),Math.abs(o.g.position.z-wz));
      if(d<dMin)dMin=d;
    }
    for(const p of peds){
      const px=p.P.g.position.x,pz=p.P.g.position.z;
      if(Math.abs(px-wx)<4.4&&Math.abs(pz-wz)<6.4){dMin=0;break;}
    }
    // v99/v110: только открытая дорога, и не «в лоб» переулку
    const okRoad=carSpotOk(axis,k,seg,dir);
    if(okRoad&&dMin>=9){best={axis,k,dir,lane,pos,speed};break;}
    // v110: запасной вариант тоже обязан быть на открытой дороге. Раньше при 40 неудачах
    // машина ставилась в первый попавшийся отрезок — в том числе внутрь переулка, где
    // она тут же застревала между домами.
    if(okRoad&&dMin>bestScore){bestScore=dMin;best={axis,k,dir,lane,pos,speed};}
  }
  if(!best){
    // вокруг сплошные переулки — детерминированный поиск открытой дороги у игрока
    const pkx=Math.round((player.x-22)/CELL), pkz=Math.round((player.z-22)/CELL);
    for(let r=1;r<=12&&!best;r++){
      for(let kk=pkx-r;kk<=pkx+r&&!best;kk++)for(let ss=pkz-r;ss<=pkz+r&&!best;ss++){
        const dir=1,lane=-3.6,pos=ss*CELL+10;
        if(carSpotOk('z',kk,ss,dir)){best={axis:'z',k:kk,dir,lane,pos,speed:rand2(rng,3.5,6)};break;}
        if(carSpotOk('x',kk,ss,dir)){best={axis:'x',k:kk,dir,lane,pos,speed:rand2(rng,3.5,6)};break;}
      }
    }
  }
  if(!best)return false;
  c.axis=best.axis;c.k=best.k;c.dir=best.dir;c.lane=best.lane;c.pos=best.pos;c.speed=best.speed;c.v=best.speed;
  const tr=c.axis==='x'?(c.dir>0?0:Math.PI):(c.dir>0?Math.PI/2:-Math.PI/2);
  c.ry=tr;
  if(c.axis==='x'){const wx=c.k*CELL+22+c.lane;c.g.position.set(wx,groundY(wx,c.pos)+0.06,c.pos);c.g.rotation.y=c.ry;}
  else{const wz=c.k*CELL+22+c.lane;c.g.position.set(c.pos,groundY(c.pos,wz)+0.06,wz);c.g.rotation.y=c.ry;}
  carTilt(c);
  return true;
}
// v110: место годится для машины, только если впереди есть открытая дорога минимум на
// два отрезка и рядом нет застроенных: иначе машина сразу упирается в переулок и
// «застревает» (разворот → респавн), а игрок видит брошенные машины у переулков.
// v113: у машины ось названа по КООРДИНАТЕ линии (axis='x' — дорога при x=k*CELL+22,
// едет вдоль Z), а у геометрии — по НАПРАВЛЕНИЮ дороги (axis='z' — дорога при x=k*CELL+22).
// Из-за этой путаницы машины проверяли закрытие ПОПЕРЕЧНОЙ улицы и спокойно въезжали
// в застроенный переулок: это и были «машины, вросшие в стену» на перекрёстках.
function carGeomAxis(axis){ return axis==='x'?'z':'x'; }
function carSpotOk(axis,k,seg,dir){
  const ax=carGeomAxis(axis);
  // v113: место годится, только если впереди два проезжих отрезка И нет тупика
  // в застроенный перекрёсток (иначе машина встанет «носом в дом» у переулка)
  if(!isRoadSeg(ax,k,seg))return false;
  if(!isRoadSeg(ax,k,seg+dir)||!isRoadSeg(ax,k,seg+dir*2))return false;
  if(segDeadEnd(ax,k,seg)||segDeadEnd(ax,k,seg+dir))return false;
  return true;
}
let carSeq=0;
const xWinners=new Set();
function carRightOf(c,o){
  return c.axis==='x'?(o.g.position.x-c.g.position.x)*-c.dir>0:(o.g.position.z-c.g.position.z)*c.dir>0;
}
function planIntersections(){
  xWinners.clear();
  const groups=new Map();
  for(const c of cars){
    c.xYieldP=!!c.xYield;
    c.xYield=false;c.xDist=undefined;
    const j=c.dir>0?Math.ceil((c.pos-22)/CELL):Math.floor((c.pos-22)/CELL);
    const d=(j*CELL+22-c.pos)*c.dir;
    if(d>16||d<-6)continue;
    c.xDist=d;
    const key=Math.min(c.k,j)+'_'+Math.max(c.k,j);
    let g=groups.get(key);if(!g){g=[];groups.set(key,g);}
    g.push(c);
  }
  for(const g of groups.values()){
    if(g.length<2)continue;
    let hasPerp=false;
    for(let i=0;i<g.length&&!hasPerp;i++)for(let j=0;j<g.length;j++)if(i!==j&&g[i].axis!==g[j].axis){hasPerp=true;break;}
    if(!hasPerp)continue;
    let alive=g.slice();
    while(alive.length>1){
      const elim=new Set();
      for(let i=0;i<alive.length;i++)for(let j=i+1;j<alive.length;j++){
        const A=alive[i],B=alive[j];
        if(A.axis===B.axis)continue;
        if(A.xYieldP!==B.xYieldP){elim.add(A.xYieldP?A:B);continue;}
        const Ai=A.xDist<6&&B.xDist>9,Bi=B.xDist<6&&A.xDist>9;
        if(Ai!==Bi){elim.add(Ai?B:A);continue;}
        const bR=carRightOf(A,B),aR=carRightOf(B,A);
        if(bR===aR)elim.add((A.waitT||0)>(B.waitT||0)?A:((A.waitT||0)<(B.waitT||0)?B:((A.id||0)>(B.id||0)?A:B)));
        else elim.add(bR?A:B);
      }
      if(!elim.size)break;
      if(elim.size>=alive.length){
        alive.sort((x,y)=>((y.xDist<6?1:0)-(x.xDist<6?1:0))||((y.waitT||0)-(x.waitT||0))||((x.id||0)-(y.id||0)));
        alive=[alive[0]];
        break;
      }
      alive=alive.filter(c=>!elim.has(c));
      if(!alive.length){alive=[g[0]];break;}
    }
    for(const c of alive)xWinners.add(c);
    for(const c of g)if(!xWinners.has(c))c.xYield=true;
  }
}
function updateCars(dt){
  planIntersections();
  // LOD ИИ авто: далёкие машины едут по прямой без сканирования пешеходов/машин/препятствий
  const CAI=AI_CAR[2]; // ИИ авто всегда полный (отдельный ползунок убран)
  const cFar2=CAI.far*CAI.far;
  let _cg=0;while(cars.length<CAR_TARGET&&_cg++<2){
    const c={g:buildCarMesh(Math.random),id:++carSeq};
    scene.add(c.g);
    respawnCar(c,false);
    cars.push(c);
  }
  // v36: туманное отсечение рендера машин (на 5 м дальше пешеходов — фары читаются в тумане дальше)
  const crC=Math.min(95,Math.max(60,1.73/scene.fog.density)),cr2C=crC*crC;
  for(const c of cars){
    {
      const cdx0=c.g.position.x-player.x,cdz0=c.g.position.z-player.z;
      const vis=(cdx0*cdx0+cdz0*cdz0)<cr2C;
      if(c.g.visible!==vis)c.g.visible=vis;
    }
    // v113: страховка. Внутри застроенного перекрёстка проезжей части нет — если
    // машина там оказалась (дальний LOD, погоня, респавн), сразу уводим её на дорогу.
    {
      const ax=carGeomAxis(c.axis);
      const jl=Math.round((c.pos-22)/CELL), jd=Math.abs(c.pos-(jl*CELL+22));
      if(jd<=8){
        const kz2=ax==='z'?c.k:jl, jx2=ax==='z'?jl:c.k;
        if(juncFilled(kz2,jx2)){respawnCar(c,false);}
      }
    }
    const cx0=c.g.position.x,cz0=c.g.position.z;
    if(CAI.far){
      const cdx=cx0-player.x,cdz=cz0-player.z;
      if(cdx*cdx+cdz*cdz>cFar2){
        // v110: дальняя машина больше не проезжает сквозь переулки. Раньше вне зоны
        // полного ИИ стены не проверялись вовсе: машина въезжала в застроенный отрезок
        // и, подойдя к игроку ближе, оказывалась между домами — «застрявшие автомобили».
        {
          // v113: и текущий отрезок, и тот, что впереди, обязаны быть проезжими —
          // иначе машина окажется в тупике у переулка и «врастёт» в дом.
          const sg0=Math.floor((c.pos+22)/CELL);
          const sgF=Math.floor((c.pos+c.dir*(c.speed*dt+7)+22)/CELL);
          if(!isRoadSeg(carGeomAxis(c.axis),c.k,sg0)||!isRoadSeg(carGeomAxis(c.axis),c.k,sgF)||roadClosedAhead(c)<6){
            respawnCar(c,false);continue;
          }
        }
        c.v=c.speed;
        c.pos+=c.dir*c.v*dt;
        if(c.axis==='x'){const wx=c.k*CELL+22+c.lane;c.g.position.set(wx,groundY(wx,c.pos)+0.06,c.pos);}
        else{const wz=c.k*CELL+22+c.lane;c.g.position.set(c.pos,groundY(c.pos,wz)+0.06,wz);}
        carTilt(c);
        if(Math.abs(c.pos-player[c.axis==='x'?'z':'x'])>115){respawnCar(c,false);continue;}
        continue;
      }
    }
    let aPed=Infinity,aCar=Infinity,aRoad=Infinity,perpBlock=false,touch=false;
    const bhx=c.axis==='x'?1.25:2.4,bhz=c.axis==='x'?2.4:1.25;
    for(const p of peds){
      const dx=p.P.g.position.x-cx0,dz=p.P.g.position.z-cz0;
      const a=(c.axis==='x'?dz:dx)*c.dir,w=c.axis==='x'?dx:dz;
      if(a>-4.5&&a<20&&Math.abs(w)<2.4&&a<aPed)aPed=a;
      if(Math.abs(dx)<bhx+0.15&&Math.abs(dz)<bhz+0.15)touch=true;
    }
    {
      const dx=player.x-cx0,dz=player.z-cz0;
      const a=(c.axis==='x'?dz:dx)*c.dir,w=c.axis==='x'?dx:dz;
      if(a>-4.5&&a<20&&Math.abs(w)<3.2)aPed=Math.min(aPed,a);
      if(Math.abs(dx)<bhx&&Math.abs(dz)<bhz)touch=true;
    }
    let blockerO=null,cTouch=false,cTouchA=false;
    for(const o of cars){
      if(o===c)continue;
      const dx=o.g.position.x-cx0,dz=o.g.position.z-cz0;
      const a=(c.axis==='x'?dz:dx)*c.dir,w=c.axis==='x'?dx:dz;
      const ohx=o.axis==='x'?1.25:2.4,ohz=o.axis==='x'?2.4:1.25;
      if(Math.abs(dx)<bhx+ohx&&Math.abs(dz)<bhz+ohz){cTouch=true;if(a>0.2)cTouchA=true;}
      if(o.axis===c.axis){
        if(a>-4.7&&a<20&&Math.abs(w)<2.4&&a<aCar){aCar=a;blockerO=o;}
      }else{
        const win=xWinners.has(c);
        if(a>0&&a<16&&Math.abs(w)<3.65){
          if(win){
            if(a<6.5)c.v=Math.min(c.v,Math.sqrt(Math.max(0,a-4.9)*16));
          }else{
            perpBlock=true;
            if(a-4.75<aCar)aCar=a-4.75;
            c.v=Math.min(c.v,Math.sqrt(Math.max(0,a-4.75)*8));
          }
        }
      }
    }
    const reD=roadEndDist(c);
    const rca=roadClosedAhead(c);
    if(reD<20)aRoad=reD-2.4;
    if(rca<34&&rca>0){aRoad=Math.min(aRoad,rca-6.5);perpBlock=true;}
    if(c.xYield&&c.xDist!==undefined){
      perpBlock=true;
      if(c.xDist-2.5<aCar)aCar=c.xDist-2.5;
    }
    let aStatic=Infinity;
    {
      const latC=c.k*CELL+22+c.lane;
      const gc1=Math.floor((latC-1.4)/5),gc2=Math.floor((latC+1.4)/5);
      for(let s=0;s<5;s++){
        const along=c.pos+c.dir*5*s;
        if(c.axis==='x'){
          const gz=Math.floor(along/5);
          for(let gx=gc1;gx<=gc2;gx++){
            const cell=obstGrid.get(gx+'_'+gz);
            if(!cell)continue;
            for(const b of cell){
              if(b.x2<latC-1.25||b.x1>latC+1.25)continue;
              const dE=c.dir>0?b.z1-c.pos:c.pos-b.z2;
              if(dE>0.4&&dE<aStatic)aStatic=dE;
            }
          }
        }else{
          const gx=Math.floor(along/5);
          for(let gz=gc1;gz<=gc2;gz++){
            const cell=obstGrid.get(gx+'_'+gz);
            if(!cell)continue;
            for(const b of cell){
              if(b.z2<latC-1.25||b.z1>latC+1.25)continue;
              const dE=c.dir>0?b.x1-c.pos:c.pos-b.x2;
              if(dE>0.4&&dE<aStatic)aStatic=dE;
            }
          }
        }
      }
    }
    let target=Math.min((aPed-6.5)*1.5,(aCar-10.0)*4.0,(aStatic-4.5)*3.0,(aRoad-4.4)*1.5,c.speed);
    target=clamp(target,0,c.speed);
    if(perpBlock&&c.v<0.5){
      c.stuck+=dt;
      if(c.stuck>4&&aPed>4&&aRoad>6&&aCar>5.5&&!c.xYield)target=Math.max(target,1.0);
    } else c.stuck=0;
    if(aRoad<6&&c.v<0.3){
      c.uT+=dt;
      if(c.uT>1.2){ // v95: в тупике между застроенными отрезками после третьего разворота — на новое место
        c.dir=-c.dir;c.uT=0;c.uTn=(c.uTn||0)+1;
        if(c.uTn>2){c.uTn=0;respawnCar(c,false);continue;} // v99: два разворота достаточно, потом респавн
      }
    } else c.uT=0;
    if(touch||(cTouch&&cTouchA))c.v=Math.min(c.v,0);
    else if(cTouch)c.v=Math.min(c.v,0);
    if(cTouch){c.ctT=(c.ctT||0)+dt;if(c.ctT>6){respawnCar(c,false);continue;}}else c.ctT=0;
    c.v=lerp(c.v,target,dt*(target<c.v?(aPed<6?12:3.5):1.2));
    if(aPed<8)c.v=Math.min(c.v,Math.sqrt(Math.max(0,aPed-3.2)*25));
    if(aCar<12)c.v=Math.min(c.v,Math.sqrt(Math.max(0,aCar-5.6)*14));
    c.v=Math.max(c.v,0);
    if(c.v<0.3)c.waitT=(c.waitT||0)+dt;else if(c.v>1)c.waitT=0;
    c.lane=lerp(c.lane,c.dir>0?-3.6:3.6,Math.min(1,dt*1.5));
    const tr=c.axis==='x'?(c.dir>0?0:Math.PI):(c.dir>0?Math.PI/2:-Math.PI/2);
    c.ry=lerpAngle(c.ry===undefined?tr:c.ry,tr,Math.min(1,dt*4));
    if(c.axis==='x'){const wx=c.k*CELL+22+c.lane;c.g.position.set(wx,groundY(wx,c.pos)+0.06,c.pos);}
    else{const wz=c.k*CELL+22+c.lane;c.g.position.set(c.pos,groundY(c.pos,wz)+0.06,wz);}
    c.g.rotation.y=c.ry;
    carTilt(c);
    let rErr=(tr-c.ry)%(2*Math.PI);
    if(rErr>Math.PI)rErr-=2*Math.PI;
    if(rErr<-Math.PI)rErr+=2*Math.PI;
    if(Math.abs(rErr)>0.4)c.v=0;
    c.pos+=c.dir*c.v*dt;
    if(Math.abs(c.pos-player[c.axis==='x'?'z':'x'])>115){respawnCar(c,false);continue;}
  }
}

// ═══════════════════ SNOW / SKY / DYNAMIC LIGHTS ═══════════════════
const SNOW_N=SNOW_MAX;
const snowGeo=new THREE.BufferGeometry();
const snowPos=new Float32Array(SNOW_N*3), snowVel=new Float32Array(SNOW_N);
for(let i=0;i<SNOW_N;i++){
  snowPos[i*3]=rand(-45,45);snowPos[i*3+1]=rand(0,36);snowPos[i*3+2]=rand(-45,45);
  snowVel[i]=rand(1.2,2.8);
}
snowGeo.setAttribute('position',new THREE.BufferAttribute(snowPos,3));
const snowPts=new THREE.Points(snowGeo,new THREE.PointsMaterial({color:0xffffff,size:0.13,transparent:true,opacity:0.85,depthWrite:false}));
snowPts.frustumCulled=false;
scene.add(snowPts);
let snowOn=CFG.snow;
function updateSnow(dt,t){
  snowPts.visible=snowOn;
  if(!snowOn)return;
  const arr=snowGeo.attributes.position.array;
  for(let i=0;i<SNOW_N;i++){
    arr[i*3+1]-=snowVel[i]*dt;
    arr[i*3]+=Math.sin(t*0.7+i)*dt*0.5;
    if(arr[i*3+1]<0)arr[i*3+1]+=36;
  }
  snowGeo.attributes.position.needsUpdate=true;
  snowPts.position.set(player.x,groundY(player.x,player.z)-0.2,player.z); // v70: снег над рельефом
}
const skyGroup=new THREE.Group();
scene.add(skyGroup);
{
  const n=320,pp=[],pc=[],ps=[];
  for(let i=0;i<n;i++){
    const a=Math.random()*TAU, e=Math.random()*Math.PI*0.42+0.08;
    const rr=240;
    pp.push(Math.cos(a)*Math.cos(e)*rr,Math.sin(e)*rr,Math.sin(a)*Math.cos(e)*rr);
    const w=rand(0.7,1);
    pc.push(w*0.85,w*0.9,w);
    ps.push(rand(2,5));
  }
  pp.push(-160,120,80); pc.push(0.9,0.93,1); ps.push(420);
  pp.push(-160,119,80); pc.push(0.75,0.8,1); ps.push(900);
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(pp,3));
  g.setAttribute('pcolor',new THREE.Float32BufferAttribute(pc,3));
  g.setAttribute('size',new THREE.Float32BufferAttribute(ps,1));
  skyGroup.add(new THREE.Points(g,MAT_SKY_PTS));
}
// v108: ТОЧЕЧНЫЕ СВЕТА — только фонари и фонарики в переулках.
// Раньше в сцене ВСЕГДА висели 12 PointLight, и они цеплялись к любым «якорям»:
// ёлкам, памятникам, лавочкам и даже машинам. Ползунок лишь гасил лишние, но все
// 12 оставались в шейдере — это и съедало кадр. Теперь пул собирается ровно по
// настройке (0–8, шаг 2), а кандидаты — только фонари (kind=1) и бра в переулках
// (kind=2): луна + фонари, как и просили.
const PT_LIGHT_MAX=8;
const PT_LIGHT_R2=2600;     // ~51 м: дальше фонарь в тумане всё равно не виден
const dynLights=[];
function syncLightPool(){
  const n=clamp(CFG.lightN|0,0,PT_LIGHT_MAX);
  while(dynLights.length>n){const l=dynLights.pop();scene.remove(l);}
  while(dynLights.length<n){
    const l=new THREE.PointLight(0xffd9a0,0,28,1.8);
    l.userData.t=null;
    scene.add(l);
    dynLights.push(l);
  }
}
let lightTimer=0;
function updateDynLights(dt){
  const n=dynLights.length;
  if(!n)return;
  lightTimer-=dt;
  if(lightTimer<=0){
    lightTimer=0.35;
    const cand=[];
    for(const a of nearbyLamps(player.x,player.z,2)){
      const dx=a[0]-player.x,dz=a[2]-player.z,d2=dx*dx+dz*dz;
      if(d2<PT_LIGHT_R2)cand.push({x:a[0],y:a[1]+groundY(a[0],a[2]),z:a[2],d2,kind:a[3]||1,claimed:false});
    }
    cand.sort((p,q)=>(p.d2-q.d2)||((p.kind===2?1:0)-(q.kind===2?1:0)));
    for(const l of dynLights){
      const t=l.userData.t;
      if(!t)continue;
      let keep=-1;
      for(let i=0;i<cand.length;i++){
        const c=cand[i];
        if(!c.claimed&&(c.x-t.x)*(c.x-t.x)+(c.z-t.z)*(c.z-t.z)<2.25){keep=i;break;}
      }
      if(keep>=0){cand[keep].claimed=true;l.userData.t=cand[keep];}
      else l.userData.t=null;
    }
    for(const l of dynLights){
      if(l.userData.t)continue;
      for(const c of cand){
        if(c.claimed)continue;
        c.claimed=true;l.userData.t=c;
        l.position.set(c.x,c.y-0.35,c.z);
        break;
      }
    }
  }
  for(const l of dynLights){
    const t=l.userData.t;
    let tgt=0;
    if(t){
      const d=Math.hypot(t.x-player.x,t.z-player.z);
      tgt=(t.kind===2?26:44)*clamp(1-(d-24)/20,0,1); // ближние фонари греют, дальние гаснут
      l.color.setHex(t.kind===2?ALLEY_PT:0xffd9a0);
    }
    l.intensity=lerp(l.intensity,tgt,Math.min(1,dt*2.4));
    if(t&&l.intensity>0.25){
      l.position.x=lerp(l.position.x,t.x,0.22);
      l.position.y=lerp(l.position.y,t.y-0.35,0.22);
      l.position.z=lerp(l.position.z,t.z,0.22);
    }
  }
}

// ═══════════════════ PLAYER / AUTO WALK ═══════════════════
const EYE=1.68;
const player={x:11.5,z:2,yaw:Math.PI,pitch:0,bob:0};
const autoWalk={axis:'z',line:11.5,pos:2,dir:1,node:nextSVal(2,1)};
const autoLook={mode:'fwd',hold:0,tx:0,tz:0,lastKey:''};
const isPOI=t=>t==='park'||t==='bigpark'||t==='bazaar'||t==='grand'||t==='plaza';
let autoMode=true, lastActivity=performance.now();
function lerpAngle(a,b,t){let d=b-a;while(d>Math.PI)d-=TAU;while(d<-Math.PI)d+=TAU;return a+d*clamp(t,0,1);}
function setAuto(on){
  if(autoMode===on)return;
  autoMode=on;
  el.autoBadge.classList.toggle('show',on);
  if(on){reqWake();startNoSleep();}else{relWake();stopNoSleep();}
  if(!on){
    lastActivity=performance.now();
    showHelp(3000);
  } else {
    const fx=-Math.sin(player.yaw),fz=-Math.cos(player.yaw);
    if(Math.abs(fx)>Math.abs(fz)){autoWalk.axis='x';autoWalk.line=snapS(player.z);autoWalk.pos=player.x;autoWalk.dir=fx>=0?1:-1;}
    else{autoWalk.axis='z';autoWalk.line=snapS(player.x);autoWalk.pos=player.z;autoWalk.dir=fz>=0?1:-1;}
    autoWalk.node=nnz(nextSVal(autoWalk.pos,autoWalk.dir),autoWalk.pos+autoWalk.dir*20);
    autoLook.mode='fwd';
    autoWalk.blendT=0;
    autoWalk.lat0=autoWalk.axis==='z'?player.x:player.z;
    autoWalk.blendDur=clamp(Math.abs((autoWalk.axis==='z'?player.x:player.z)-autoWalk.line)/(CFG.moveSpeed*0.5/1.5),1.6,12);
    autoWalk.blendV=0;autoWalk.slowS=0;autoWalk.hold=false;
  }
}
function updateAutoWalk(dt){
  const spd=CFG.moveSpeed*0.5;
  const hit=pedCorridor(player.x,player.z,autoWalk.axis,autoWalk.dir);
  const lcNow=autoWalk.axis==='z'?player.x:player.z;
  const blending=autoWalk.lat0!==undefined&&autoWalk.blendT<1;
  if(hit&&blending&&!autoWalk.hold)autoWalk.hold=true;
  else if(!hit&&autoWalk.hold){
    autoWalk.hold=false;
    autoWalk.lat0=lcNow-(autoWalk.off||0);
    autoWalk.blendT=0;
    autoWalk.blendDur=clamp(Math.abs(autoWalk.lat0-autoWalk.line)/(CFG.moveSpeed*0.5/1.5),1.6,12);
  }
  if(hit){
    const lc=lcNow;
    const tw=blending?(Math.sign(autoWalk.line-lc)||1):(Math.abs(lc-hit.l1)<Math.abs(hit.l2-lc)?-1:1);
    const tgt=tw<0?hit.l1-0.65:hit.l2+0.65;
    if(!autoWalk.hold)autoWalk.off=clamp((autoWalk.off||0)+clamp(tgt-lc,-1,1)*dt*2.6,-3.2,3.2);
    autoWalk.slow=hit.d<1.2?0.3:1;
  }else{
    autoWalk.off=lerp(autoWalk.off||0,0,Math.min(1,dt*2));
    autoWalk.slow=1;
  }
  autoWalk.slowS=autoWalk.slowS===undefined?(autoWalk.slow||1):lerp(autoWalk.slowS,autoWalk.slow||1,Math.min(1,dt*12));
  const bv=(autoWalk.blendV===undefined?1:Math.min(1,autoWalk.blendV+dt/1.2));
  autoWalk.blendV=bv;
  const spdK=bv<1?bv*bv*(3-2*bv):1;
  autoWalk.pos+=autoWalk.dir*spd*dt*spdK*(autoWalk.slowS===undefined?(autoWalk.slow||1):autoWalk.slowS);
  if(autoWalk.dir*(autoWalk.pos-autoWalk.node)>0){
    if(Math.random()<0.09){
      const oldAlong=autoWalk.pos;
      autoWalk.line=snapS(oldAlong);
      autoWalk.pos=lcNow;
      autoWalk.axis=autoWalk.axis==='z'?'x':'z';
      autoWalk.dir=Math.random()<0.5?1:-1;
      autoLook.mode='fwd';
      autoWalk.lat0=oldAlong;
      autoWalk.blendT=0;
      autoWalk.blendDur=clamp(Math.abs(oldAlong-autoWalk.line)/(CFG.moveSpeed*0.5/1.5),1.6,12);
      autoWalk.hold=false;
    }
    autoWalk.node=nnz(nextSVal(autoWalk.pos,autoWalk.dir),autoWalk.pos+autoWalk.dir*20);
  }
  const bt=autoWalk.hold?(autoWalk.blendT||0):Math.min(1,(autoWalk.blendT||0)+dt/(autoWalk.blendDur||1.6));
  autoWalk.blendT=bt;
  const bl=bt<1?bt*bt*(3-2*bt):1;
  const w0=Math.sin(performance.now()*0.0011)*0.5;
  let latT=(autoWalk.lat0!==undefined&&bt<1?lerp(autoWalk.lat0,autoWalk.line+w0,bl):autoWalk.line+w0)+(autoWalk.off||0);
  if(autoWalk.hold&&hit){
    const mid=(hit.l1+hit.l2)/2;
    if(lcNow>=mid)latT=Math.max(latT,hit.l2+0.55);
    else latT=Math.min(latT,hit.l1-0.55);
  }
  if(autoWalk.axis==='z'){player.x=latT;player.z=autoWalk.pos;}
  else{player.x=autoWalk.pos;player.z=latT;}
  const rc=collide(player.x,player.z,0.5);
  player.x=rc[0];player.z=rc[1];
  const ty=autoWalk.axis==='z'?(autoWalk.dir>0?Math.PI:0):(autoWalk.dir>0?-Math.PI/2:Math.PI/2);
  const m=((autoWalk.line%44)+44)%44;
  const along=autoWalk.axis==='z'?player.z:player.x;
  const ac=44*Math.round(along/44);
  const lc=Math.round((autoWalk.line+(m<22?-11.5:11.5))/44);
  const lx=Math.round((autoWalk.line+(m<22?32.5:-32.5))/44);
  const acI=Math.round(ac/44);
  const ix1=autoWalk.axis==='z'?lc:acI, iz1=autoWalk.axis==='z'?acI:lc;
  const ix2=autoWalk.axis==='z'?lx:acI, iz2=autoWalk.axis==='z'?acI:lx;
  const inFace=Math.abs(along-ac)<13;
  const key1=ix1+','+iz1, key2=ix2+','+iz2;
  if(autoLook.mode==='poi'){
    autoLook.hold-=dt;
    if(autoLook.hold<=0||!inFace)autoLook.mode='fwd';
  }
  if(autoLook.mode==='fwd'&&inFace){
    if(isPOI(cellType(ix1,iz1))&&key1!==autoLook.lastKey){autoLook.mode='poi';autoLook.hold=7;autoLook.tx=ix1;autoLook.tz=iz1;autoLook.lastKey=key1;}
    else if(isPOI(cellType(ix2,iz2))&&key2!==autoLook.lastKey){autoLook.mode='poi';autoLook.hold=7;autoLook.tx=ix2;autoLook.tz=iz2;autoLook.lastKey=key2;}
  }
  let lookYaw=ty;
  if(autoLook.mode==='poi'){
    const dx2=autoLook.tx*44-player.x,dz2=autoLook.tz*44-player.z;
    lookYaw=Math.atan2(-dx2,-dz2);
  }
  const ny=lerpAngle(player.yaw,lookYaw,dt*0.9);
  const ycap=dt*(bt<1?0.45:0.8);
  player.yaw+=clamp(ny-player.yaw,-ycap,ycap);
  player.pitch=lerp(player.pitch,Math.sin(performance.now()*0.0002)*0.04,dt*0.25);
  player.bob+=dt*6*spdK;
}
function collide(px,pz,r){
  const boxes=nearbyAABBs(px,pz);
  for(const b of boxes){
    const cx=clamp(px,b.x1,b.x2),cz=clamp(pz,b.z1,b.z2);
    const dx=px-cx,dz=pz-cz,d2=dx*dx+dz*dz;
    if(d2<r*r){
      if(d2>1e-6){const d=Math.sqrt(d2);px=cx+dx/d*r;pz=cz+dz/d*r;}
      else{
        const l=px-b.x1+r,rr=b.x2-px+r,tt=pz-b.z1+r,bb=b.z2-pz+r;
        const m=Math.min(l,rr,tt,bb);
        if(m===l)px=b.x1-r;else if(m===rr)px=b.x2+r;else if(m===tt)pz=b.z1-r;else pz=b.z2+r;
      }
    }
  }
  return [px,pz];
}
function updateManual(dt,mx,mz){
  const spd=CFG.moveSpeed;
  const len=Math.hypot(mx,mz);
  if(len>1){mx/=len;mz/=len;}
  const fx=-Math.sin(player.yaw),fz=-Math.cos(player.yaw);
  const rx=Math.cos(player.yaw),rz=-Math.sin(player.yaw);
  player.x+=(fx*mz+rx*mx)*spd*dt;
  player.z+=(fz*mz+rz*mx)*spd*dt;
  const r2=collide(player.x,player.z,0.5);
  player.x=r2[0];player.z=r2[1];
  collidePlayerCars();
  player.bob+=len*dt*8;
}
function collidePlayerCars(){
  for(const c of cars){
    const hx=c.axis==='x'?1.25:2.4,hz=c.axis==='x'?2.4:1.25;
    const cx=c.g.position.x,cz=c.g.position.z;
    const dx=player.x-cx,dz=player.z-cz;
    if(Math.abs(dx)>=hx||Math.abs(dz)>=hz)continue;
    const ox=hx-Math.abs(dx),oz=hz-Math.abs(dz);
    if(ox<oz)player.x+=dx>=0?ox:-ox;
    else player.z+=dz>=0?oz:-oz;
  }
}

// ═══════════════════ INPUT ═══════════════════
const keys={};
let started=false;
function activity(){lastActivity=performance.now();if(autoMode&&!wakeLock)reqWake();}
let wakeLock=null,wakeTry=0;
async function reqWake(){
  if(wakeLock||performance.now()-wakeTry<4000)return;
  wakeTry=performance.now();
  try{
    if('wakeLock' in navigator){
      wakeLock=await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release',()=>{wakeLock=null;});
    }
  }catch(e){}
}
function relWake(){if(wakeLock){try{wakeLock.release();}catch(e){}wakeLock=null;}}
// запасной вариант для браузеров без Wake Lock (старый iOS): беззвучное видео не даёт экрану погаснуть
let noSleepV=null,noSleepTry=0;
function startNoSleep(){
  if('wakeLock' in navigator)return;
  if(noSleepV){if(noSleepV.paused)noSleepV.play().catch(()=>{});return;}
  if(performance.now()-noSleepTry<4000)return;
  noSleepTry=performance.now();
  try{
    const c=document.createElement('canvas');c.width=c.height=16;
    c.getContext('2d').fillRect(0,0,16,16);
    const v=document.createElement('video');
    v.setAttribute('playsinline','');v.muted=true;v.loop=true;
    v.srcObject=c.captureStream(10);
    v.style.cssText='position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0.01;pointer-events:none;';
    document.body.appendChild(v);
    v.play().catch(()=>{});
    noSleepV=v;
  }catch(e){}
}
function stopNoSleep(){if(noSleepV){try{noSleepV.pause();}catch(e){}}}
if(document.addEventListener)document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&autoMode){reqWake();startNoSleep();}});
function lockPortrait(){
  try{if(screen.orientation&&screen.orientation.lock)screen.orientation.lock('portrait').catch(()=>{});}catch(e){}
}
lockPortrait();
// Пульт ТВ-бокса: у клавиш бывает только e.key или keyCode, e.code может отсутствовать или быть 'Unidentified'
const KEYCODE_MAP={38:'ArrowUp',40:'ArrowDown',37:'ArrowLeft',39:'ArrowRight',87:'KeyW',83:'KeyS',65:'KeyA',68:'KeyD',13:'Enter',32:'Space',27:'Escape'};
function normKey(e){
  if(e.code&&e.code!=='Unidentified')return e.code;
  const k=e.key;
  if(k&&k!=='Unidentified'&&k!=='undefined'){
    if(k==='Up')return 'ArrowUp';if(k==='Down')return 'ArrowDown';if(k==='Left')return 'ArrowLeft';if(k==='Right')return 'ArrowRight';
    if(k===' ')return 'Space';if(k==='Esc')return 'Escape';
    if(k.length===1){const u=k.toUpperCase();if(u>='A'&&u<='Z')return 'Key'+u;}
    return k;
  }
  return KEYCODE_MAP[e.keyCode||e.which]||('Key'+(e.keyCode||0));
}
const isMoveKey=nk=>nk==='ArrowUp'||nk==='ArrowDown'||nk==='ArrowLeft'||nk==='ArrowRight'||nk==='KeyW'||nk==='KeyA'||nk==='KeyS'||nk==='KeyD'||nk==='Enter'||nk==='Space';
const KEY_TO_KC={ArrowUp:38,ArrowDown:40,ArrowLeft:37,ArrowRight:39,KeyW:87,KeyS:83,KeyA:65,KeyD:68};
const rawKeys={}; // резервный канал: состояние клавиш по keyCode — для пультов, где e.code/e.key не доходят
const downAt={},downAtKC={}; // время последнего keydown — авто-отпуск залипших клавиш (пульты без keyup)
let walkPulse=0,walkPulseUntil=0,turnPulse=0,turnPulseUntil=0,diagTimer=0,helpHTMLSaved=null;
// Пульты ТВ-боксов часто НЕ шлют keyup — без авто-отпуска персонаж уходил бы в бесконечную ходьбу.
// Клавиша считается зажатой, только если keydown был недавно (авто-повтор клавиатуры обновляет метку).
const KEY_STALE=1200;
const fresh=(m,t)=>!!(m&&t&&performance.now()-t<KEY_STALE);
const down=n=>!!((keys[n]&&fresh(downAt[n],keys[n]))||(rawKeys[KEY_TO_KC[n]]&&fresh(downAtKC[KEY_TO_KC[n]],rawKeys[KEY_TO_KC[n]])));
// Ловушка фокуса: некоторые ТВ-браузеры глотают стрелки, когда фокус на body —
// держим фокус на focusable-элементе, тогда клавиши гарантированно доходят до страницы
const focusCatch=document.getElementById('focusCatch');
const refocusGame=()=>{try{if(focusCatch&&document.activeElement!==focusCatch)focusCatch.focus();}catch(err){}};
// Фаза захвата (true) — перехватываем клавиши до браузерной навигации по элементам
addEventListener('keydown',e=>{
  const nk=normKey(e);
  const kc=e.keyCode||e.which;
  if(kc){rawKeys[kc]=true;downAtKC[kc]=performance.now();}
  const modalOpen=el.modal.classList.contains('open');
  if(!modalOpen&&(nk==='ArrowUp'||nk==='ArrowDown'||nk==='ArrowLeft'||nk==='ArrowRight'||nk==='Space'))e.preventDefault();
  if(!modalOpen){
    keys[nk]=true;downAt[nk]=performance.now();
    refocusGame();
    // Пульт: одно нажатие = один шаг/поворот, даже если keyup приходит мгновенно
    if(!e.repeat){
      if(nk==='ArrowUp'){walkPulse=1;walkPulseUntil=performance.now()+450;}
      else if(nk==='ArrowDown'){walkPulse=-1;walkPulseUntil=performance.now()+450;}
      else if(nk==='ArrowLeft'){turnPulse=1;turnPulseUntil=performance.now()+220;}
      else if(nk==='ArrowRight'){turnPulse=-1;turnPulseUntil=performance.now()+220;}
    }
  }
  activity();
  initAudio();
  // Пульт: любая кнопка прерывает авто-прогулку
  try{if(started&&autoMode&&!modalOpen)setAuto(false);}catch(err){}
  // Громкая диагностика: тост с принятым кодом — видно на любом устройстве, помогает удалённо локализовать пульт
  try{
    if(started&&!modalOpen&&performance.now()-diagTimer>900){
      diagTimer=performance.now();
      const glyph={ArrowUp:'↑ идти',ArrowDown:'↓ назад',ArrowLeft:'← поворот',ArrowRight:'→ поворот'}[nk];
      keyToast((glyph?('Пульт: '+glyph):'Кнопка: '+nk)+' · code='+(e.code||'-')+' key='+(e.key||'-')+' kc='+(kc||0));
    }
  }catch(err){}
},true);
let toastTimer=null;
function keyToast(txt){
  const t=document.getElementById('keyToast');if(!t)return;
  t.textContent=txt;t.classList.add('show');
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.classList.remove('show'),1600);
}
addEventListener('keyup',e=>{keys[normKey(e)]=false;const kc=e.keyCode||e.which;if(kc)rawKeys[kc]=false;},true);
addEventListener('blur',()=>{for(const k in keys)keys[k]=false;for(const k in rawKeys)rawKeys[k]=false;});
function keyVector(){
  let x=0,z=0;
  if(down('KeyW')||down('ArrowUp'))z+=1;
  if(down('KeyS')||down('ArrowDown'))z-=1;
  if(down('KeyA'))x-=1;
  if(down('KeyD'))x+=1;
  return [x,z];
}
let joyId=null,joyBase=null,joyVec=[0,0],lookId=null,lookLast=null;
addEventListener('pointerdown',e=>{
  if(!started)return;
  if(el.modal.classList.contains('open'))return;
  lockPortrait();
  initAudio();
  if(e.clientX<innerWidth*0.45&&joyId===null){
    joyId=e.pointerId;joyBase=[e.clientX,e.clientY];joyVec=[0,0];
  } else if(lookId===null){
    lookId=e.pointerId;lookLast=[e.clientX,e.clientY];
  }
  activity();
});
addEventListener('pointermove',e=>{
  if(e.pointerId===joyId){
    let dx=e.clientX-joyBase[0],dy=e.clientY-joyBase[1];
    const d=Math.hypot(dx,dy);
    if(d>45){dx=dx/d*45;dy=dy/d*45;}
    joyVec=[dx/45,-dy/45];
    activity();
  } else if(e.pointerId===lookId){
    player.yaw-=(e.clientX-lookLast[0])*0.005;
    player.pitch=clamp(player.pitch-(e.clientY-lookLast[1])*0.005,-1.2,1.2);
    lookLast=[e.clientX,e.clientY];
    activity();
    if(autoMode)setAuto(false);
  }
});
function releasePointer(e){
  if(e.pointerId===joyId){joyId=null;joyVec=[0,0];}
  if(e.pointerId===lookId)lookId=null;
}
addEventListener('pointerup',releasePointer);
addEventListener('pointercancel',releasePointer);
function gamepadVector(){
  let x=0,z=0,lx=0,lz=0;
  const gps=navigator.getGamepads?navigator.getGamepads():[];
  for(const gp of gps){
    if(!gp||!gp.connected)continue;
    const ax=gp.axes[0]||0,ay=gp.axes[1]||0;
    if(Math.hypot(ax,ay)>0.18){x+=ax;z-=ay;}
    if(gp.axes.length>3){
      const gx2=gp.axes[2]||0,gy2=gp.axes[3]||0;
      if(Math.hypot(gx2,gy2)>0.18){lx+=gx2;lz+=gy2;}
    }
  }
  return [clamp(x,-1,1),clamp(z,-1,1),lx,lz];
}
// D-pad пульта, видимого системой как gamepad (кнопки 12–15) + OK (кнопка 0):
// в настройках этот канал уже работает (modalGamepad) — даём тот же канал и в игре
function gamepadDpad(){
  const gps=navigator.getGamepads?navigator.getGamepads():[];
  for(const gp of gps){
    if(!gp||!gp.connected||!gp.buttons)continue;
    const b=i=>gp.buttons[i]&&(gp.buttons[i].pressed||gp.buttons[i].value>0.5);
    const d=(b(12)?1:0)|(b(13)?2:0)|(b(14)?4:0)|(b(15)?8:0);
    if(d||b(0))return {d:d,ok:!!b(0)};
  }
  return null;
}
let gpD=0,gpDT=0,gpOKprev=false;

// ═══════════════════ MUSIC (генеративная рождественская) ═══════════════════
let AC=null,masterGain=null,noiseBuf=null,step=0,nextT=0;
const CHORDS=[[220,261.6,329.6],[174.6,220,261.6],[261.6,329.6,392],[196,246.9,293.7],[146.83,174.61,220],[164.81,196,246.94]];
const PHRASES=[
 [659.3,659.3,659.3,0,659.3,659.3,659.3,0,659.3,784,523.3,587.3,659.3,0,0,0],
 [698.5,698.5,698.5,0,698.5,659.3,659.3,0,659.3,587.3,587.3,659.3,587.3,0,784,0],
 [659.3,784,880,0,784,659.3,587.3,523.3,659.3,0,587.3,523.3,493.9,523.3,587.3,0],
 [523.3,0,659.3,0,784,0,659.3,0,523.3,659.3,880,784,659.3,0,587.3,0],
 [587.3,587.3,659.3,587.3,523.3,0,493.9,0,523.3,587.3,659.3,523.3,493.9,0,0,0],
 [880,0,784,659.3,784,0,659.3,523.3,587.3,659.3,587.3,523.3,493.9,0,440,0]];
const PROGS=[[0,1,2,3],[0,3,1,2],[2,4,5,3],[1,2,0,3],[0,1,4,5],[3,2,1,0],[5,4,1,2]];
const SECTIONS=[[0,0,1],[3,2,0],[1,3,4],[0,1,2],[2,4,5],[5,0,3],[6,1,4],[0,2,5],[3,3,1],[1,4,0],
 [4,5,2],[2,0,1],[0,3,4],[5,1,5],[6,2,0],[1,4,3],[0,5,1],[3,0,2],[2,1,3],[0,4,5]];
function initAudio(){
  if(AC)return;
  try{AC=new (window.AudioContext||window.webkitAudioContext)();}catch(e){return;}
  masterGain=AC.createGain();
  masterGain.gain.value=CFG.music?CFG.vol/100*0.5:0;
  masterGain.connect(AC.destination);
  nextT=AC.currentTime+0.2;
  setInterval(scheduleMusic,300);
  const kick=()=>{if(AC&&AC.state==='suspended')AC.resume().catch(()=>{});};
  addEventListener('pointerdown',kick);
  addEventListener('keydown',kick);
  setInterval(kick,800);
}
function padTone(f,t,dur){
  const o=AC.createOscillator(),g=AC.createGain(),fl=AC.createBiquadFilter();
  o.type='triangle';o.frequency.value=f;
  fl.type='lowpass';fl.frequency.value=850;
  g.gain.setValueAtTime(0,t);
  g.gain.linearRampToValueAtTime(0.045,t+1.2);
  g.gain.linearRampToValueAtTime(0,t+dur);
  o.connect(fl);fl.connect(g);g.connect(masterGain);
  o.start(t);o.stop(t+dur+0.1);
}
function bellTone(f,t,dur,vol){
  const o=AC.createOscillator(),o2=AC.createOscillator(),g=AC.createGain();
  o.type='sine';o.frequency.value=f;
  o2.type='sine';o2.frequency.value=f*2.01;
  g.gain.setValueAtTime(vol,t);
  g.gain.exponentialRampToValueAtTime(0.001,t+dur);
  o.connect(g);o2.connect(g);g.connect(masterGain);
  o.start(t);o2.start(t);o.stop(t+dur+0.1);o2.stop(t+dur+0.1);
}
function sleighTone(t){
  if(!noiseBuf){
    noiseBuf=AC.createBuffer(1,AC.sampleRate*0.1,AC.sampleRate);
    const d=noiseBuf.getChannelData(0);
    for(let i=0;i<d.length;i++)d[i]=Math.random()*2-1;
  }
  const s=AC.createBufferSource();s.buffer=noiseBuf;
  const f=AC.createBiquadFilter();f.type='bandpass';f.frequency.value=6500;f.Q.value=2;
  const g=AC.createGain();
  g.gain.setValueAtTime(0.025,t);
  g.gain.exponentialRampToValueAtTime(0.001,t+0.09);
  s.connect(f);f.connect(g);g.connect(masterGain);
  s.start(t);
}
function scheduleMusic(){
  if(!AC)return;
  const ahead=AC.currentTime+0.7;
  while(nextT<ahead){
    const sec=SECTIONS[Math.floor(step/64)%SECTIONS.length];
    const sIn=step%64,bar=Math.floor(sIn/16),sib=sIn%16;
    if(sIn%16===0) for(const f of CHORDS[PROGS[sec[0]][bar]]) padTone(f,nextT,3.8);
    const m=PHRASES[sec[1+(bar>>1)]][sib];
    if(m&&Math.random()<0.9) bellTone(m*(Math.random()<0.08?2:1),nextT,0.6,0.09);
    if(sIn%2===1&&Math.random()<0.4) sleighTone(nextT);
    step++;nextT+=0.24;
  }
}

// ═══════════════════ UI ═══════════════════
const el={};
for(const id of['topright','autoBadge','fpsHud','modal','helpBubble','loader','loaderMsg','prog','btnHelp','btnSettings','closeModal'])
  el[id]=document.getElementById(id);
// Версия в шапке настроек и подсказке — всегда из GAME_VERSION
const setVerH2=document.getElementById('setVerH2');
if(setVerH2)setVerH2.textContent='Настройки · '+GAME_VERSION;
el.helpBubble.innerHTML+='<br>🎄 '+GAME_VERSION;
let helpTimer=null;
function showHelp(ms){
  el.helpBubble.classList.add('show');
  clearTimeout(helpTimer);
  helpTimer=setTimeout(()=>el.helpBubble.classList.remove('show'),ms||3000);
}
el.btnHelp.addEventListener('click',()=>showHelp(3000));
el.btnSettings.addEventListener('click',()=>openModal());
el.closeModal.addEventListener('click',()=>{el.modal.classList.remove('open');refocusGame();});
el.modal.addEventListener('click',e=>{if(e.target===el.modal){el.modal.classList.remove('open');refocusGame();}});
document.querySelectorAll('.panel .switch,.panel input[type=range],.panel .close').forEach(n=>n.setAttribute('tabindex','0'));
function panelFocusables(){return [...el.modal.querySelectorAll('.switch,input[type=range],.close')];}
function openModal(){
  el.modal.classList.add('open');
  const f=panelFocusables();
  if(f.length){const cur=f.indexOf(document.activeElement);f[cur>=0?cur:0].focus();}
}
function modalKey(e){
  const nk=normKey(e); // нормализация: e.code → e.key → keyCode (пульты ТВ-боксов)
  const f=panelFocusables();
  if(!f.length)return;
  const i=f.indexOf(document.activeElement);
  if(nk==='ArrowDown'||nk==='ArrowUp'){
    e.preventDefault();e.stopPropagation();
    const step=nk==='ArrowDown'?1:-1;
    let n=i<0?(step>0?0:f.length-1):i;
    for(let k=0;k<f.length;k++){
      n=(n+step+f.length)%f.length;
      if(f[n].offsetParent!==null)break;
    }
    f[n].focus();
  }else if(nk==='ArrowLeft'||nk==='ArrowRight'){
    const t=document.activeElement;
    if(t&&t.type==='range'){
      e.preventDefault();e.stopPropagation();
      // шаг ползунка (у пешеходов/авто шаг 10, у светов 2) с учётом min/max
      if(nk==='ArrowRight'){if(t.stepUp)t.stepUp();else t.value=Math.min(+t.max,+t.value+(+t.step||1));}
      else{if(t.stepDown)t.stepDown();else t.value=Math.max(+t.min,+t.value-(+t.step||1));}
      t.dispatchEvent(new Event('input'));
    }
  }else if(nk==='Enter'||nk==='Space'){
    e.preventDefault();e.stopPropagation();
    const t=document.activeElement;
    if(t&&(t.classList.contains('switch')||t.classList.contains('close')))t.click();
  }else if(nk==='Escape'||nk==='Backspace'||nk==='GoBack'){
    e.preventDefault();e.stopPropagation();
    el.modal.classList.remove('open');
  }
}
addEventListener('keydown',e=>{if(el.modal.classList.contains('open'))modalKey(e);});
let gpNavDir='',gpNavT=0,gpNavAct=false;
function modalGamepad(){
  const gps=navigator.getGamepads?navigator.getGamepads():[];
  let dir=null,act=null;
  for(const gp of gps){
    if(!gp||!gp.connected)continue;
    const b=i=>gp.buttons[i]&&(gp.buttons[i].pressed||gp.buttons[i].value>0.5);
    if(b(12))dir='up';else if(b(13))dir='down';else if(b(14))dir='left';else if(b(15))dir='right';
    if(b(0))act='ok';else if(b(1))act='close';
    if(!dir&&gp.axes){const ax=gp.axes[0]||0,ay=gp.axes[1]||0;
      if(ay<-0.5)dir='up';else if(ay>0.5)dir='down';else if(ax<-0.5)dir='left';else if(ax>0.5)dir='right';}
    if(dir||act)break;
  }
  const now=performance.now();
  if(dir){
    if(dir!==gpNavDir||now-gpNavT>220){
      gpNavT=now;gpNavDir=dir;
      modalKey({code:dir==='up'?'ArrowUp':dir==='down'?'ArrowDown':dir==='left'?'ArrowLeft':'ArrowRight',preventDefault(){},stopPropagation(){}});
    }
  }else gpNavDir='';
  if(act&&!gpNavAct){
    if(act==='close'){el.modal.classList.remove('open');refocusGame();}
    else{const t=document.activeElement;if(t&&(t.classList.contains('switch')||t.classList.contains('close')))t.click();}
  }
  gpNavAct=!!act;
}
let lastFarGeo=CFG.farGeo;
function applySettings(){
  snowOn=CFG.snow;
  if(masterGain)masterGain.gain.value=CFG.music?CFG.vol/100*0.5:0;
  el.fpsHud.style.display=CFG.fps?'block':'none';
  applyRes();
  const dp=DIST_PRESETS[clamp(nnz(CFG.distIdx,0),0,2)]||DIST_PRESETS[0];
  R=dp.R;FAR_R=dp.farR;
  camera.far=dp.far;
  camera.updateProjectionMatrix();
  scene.fog.density=dp.fog;
  const shm=MAT_SOLID_FAR.userData&&MAT_SOLID_FAR.userData.shader;
  if(shm){shm.uniforms.uOuter.value=dp.far-24;}
  MAT_FAR_PTS.uniforms.uFar.value=dp.far-24;
  for(const fm of GLOW_FADE_MATS)fm.uniforms.uOuter.value=dp.far-24;
  // Переключение дальней геометрии — перестраиваем дальнее кольцо (постепенно, по бюджету кадра)
  if(CFG.farGeo!==lastFarGeo){
    lastFarGeo=CFG.farGeo;
    for(const key of [...farLights.keys()])dropFarLights(key);
  }
  snowGeo.setDrawRange(0,snowOn?SNOW_MAX:0);
  const setLabel=(k,txt)=>{const v=document.querySelector('.val[data-for="'+k+'"]');if(v)v.textContent=txt;};
  setLabel('resIdx',RES_PRESETS[clamp(nnz(CFG.resIdx,0),0,2)].label);
  setLabel('distIdx',['Близко','Средне','Далеко'][clamp(nnz(CFG.distIdx,0),0,2)]);
  PED_CAP=clamp(Math.round((WEAK_DEV?60:130)*CFG.pedN/100),0,220);
  CAR_CAP=WEAK_DEV?12:25; // плотность авто всегда максимальная (ползунок убран)
  PED_TARGET=PED_CAP;CAR_TARGET=CAR_CAP;
  setLabel('pedN',CFG.pedN+'%');
  const syncInput=k=>{const r=document.querySelector('input[data-k="'+k+'"]');if(r&&+r.value!==CFG[k])r.value=CFG[k];};
  syncInput('pedN');syncInput('resIdx');syncInput('lightN');
  syncLightPool();
}
document.querySelectorAll('.switch').forEach(sw=>{
  const k=sw.dataset.k;
  sw.classList.toggle('on',!!CFG[k]);
  sw.addEventListener('click',()=>{
    CFG[k]=!CFG[k];
    sw.classList.toggle('on',CFG[k]);
    saveCFG();applySettings();
initAudio();
  });
});
document.querySelectorAll('input[type=range]').forEach(r=>{
  const k=r.dataset.k;
  r.value=CFG[k];
  const val=document.querySelector(`.val[data-for="${k}"]`);
  if(val)val.textContent=CFG[k];
  r.addEventListener('input',()=>{
    CFG[k]=+r.value;
    if(val)val.textContent=r.value;
    saveCFG();applySettings();
  });
});
applySettings();

// ═══════════════════ MAIN LOOP ═══════════════════
let last=performance.now(),fpsFrames=0,fpsTime=0,fpsAvg=60,jsAvg=8,lastCalls=0,lastTris=0; // телеметрия кадра: JS-мс, draw calls, треугольники
let chunkScanT=0,lastCellX=1e9,lastCellZ=1e9; // сканы чанков — не каждый кадр, а при смене ячейки или раз в 250 мс // автонастройки производительности удалены — всё регулируется вручную в настройках
function loop(now){
  requestAnimationFrame(loop);
  const frameT0=performance.now(); // отдельная метка: rAF-время может отставать на секунды-политивс
  const rdt=Math.max(0.0001,(now-last)/1000); // v51: реальная дельта кадра — кламп dt физически не давал FPS-счётчику показать ниже 20
  const dt=clamp(rdt,0.001,0.05);
  last=now;
  const [kx,kz]=keyVector();
  const [gx,gz,glx,glz]=gamepadVector();
  if(el.modal.classList.contains('open')){modalGamepad();}
  else{
    // D-pad пульта-«геймпада»: ходьба/повороты с авто-повтором при удержании
    const gd=gamepadDpad();
    if(gd){
      activity();
      if(autoMode)setAuto(false);
      if(gd.d!==gpD||now-gpDT>330){
        gpDT=now;gpD=gd.d;
        if(gd.d&1){walkPulse=1;walkPulseUntil=now+450;}
        if(gd.d&2){walkPulse=-1;walkPulseUntil=now+450;}
        if(gd.d&4){turnPulse=1;turnPulseUntil=now+260;}
        if(gd.d&8){turnPulse=-1;turnPulseUntil=now+260;}
      }
    }else gpD=0;
    if(gd&&gd.ok&&!gpOKprev)activity();
    gpOKprev=!!(gd&&gd.ok);
  }
  const wp=now<walkPulseUntil?walkPulse:0; // импульс шага с пульта: одно нажатие = один шаг
  const mvx=clamp(kx+joyVec[0]+gx,-1,1),mvz=clamp(kz+joyVec[1]+gz+wp,-1,1);
  const moving=Math.hypot(mvx,mvz)>0.25;
  if(moving){activity();if(autoMode)setAuto(false);}
  if(Math.hypot(glx,glz)>0.18){
    player.yaw-=glx*dt*2.4;
    player.pitch=clamp(player.pitch-glz*dt*1.6,-1.2,1.2);
    activity();
    if(autoMode)setAuto(false);
  }
  if(!autoMode&&now-lastActivity>CFG.idle*1000)setAuto(true);
  // ФОКУС — КРИТИЧНО ДЛЯ ПУЛЬТА: держим фокус на ловушке в КАЖДОМ кадре (и в авто, и в ручном режиме),
  // иначе ТВ-браузер без сфокусированного элемента вообще не рассылает клавиши (раньше был deadlock:
  // refocus был только в keydown/ручной ветке — а keydown без фокуса не приходит)
  if(!el.modal.classList.contains('open'))refocusGame();
  if(autoMode){updateAutoWalk(dt);reqWake();startNoSleep();}
  else{
    // Пульт/клавиатура: стрелки влево/вправо поворачивают камеру (+ импульс на одно нажатие)
    if(!el.modal.classList.contains('open')){
      const tp=now<turnPulseUntil?turnPulse:0;
      if(down('ArrowLeft')||tp>0)player.yaw+=dt*2.0;
      if(down('ArrowRight')||tp<0)player.yaw-=dt*2.0;
    }
    updateManual(dt,mvx,mvz);
  }
  if(autoMode)collidePlayerCars();
  camera.position.set(player.x,EYE+walkSurfY(player.x,player.z)+Math.sin(player.bob)*0.045,player.z);
  camera.rotation.set(player.pitch,player.yaw,0);
  const ncx=Math.floor(player.x/CELL),ncz=Math.floor(player.z/CELL);
  if(ncx!==lastCellX||ncz!==lastCellZ||now-chunkScanT>250){chunkScanT=now;lastCellX=ncx;lastCellZ=ncz;updateChunks(player.x,player.z,2);updateFarLights(player.x,player.z,3);}
  updatePeds(dt);
  updateCars(dt);
  updateSnow(dt,now*0.001);
  updateDynLights(dt);
  skyGroup.position.set(player.x,0,player.z);
  renderer.render(scene,camera);
  const jsMs=performance.now()-frameT0; // работа JS за кадр (до отдачи команд GPU)
  jsAvg=jsAvg*0.92+jsMs*0.08;
  lastCalls=renderer.info.render.calls;lastTris=renderer.info.render.triangles;
  fpsFrames++;fpsTime+=rdt; // v51: считаем по реальной дельте — честный FPS на слабых устройствах
  if(fpsTime>=0.5){
    const f=fpsFrames/fpsTime;
    fpsAvg=fpsAvg*0.6+f*0.4;
    if(CFG.fps)el.fpsHud.textContent='FPS: '+Math.round(f)+' · JS '+Math.round(jsAvg*10)/10+'мс · '+lastCalls+' calls · '+Math.round(lastTris/1000)+'k tris · '+BW+'×'+BH;
    fpsFrames=0;fpsTime=0;
  }
}

// ═══════════════════ BOOT ═══════════════════
const bootList=[];
for(let dx=-2;dx<=2;dx++)for(let dz=-2;dz<=2;dz++)bootList.push([dx,dz]);
const bootTotal=bootList.length;
const bootMsgs=['Создание заснеженного города…','Развешиваем гирлянды…','Наряжаем ёлку…','Открываем рождественский базар…','Включаем фонари…'];
let bootDone=false,pendingStart=false;
const startGame=()=>{
  if(started)return;
  if(!bootDone){pendingStart=true;return;}
  started=true;
  el.loader.classList.remove('wait');
  el.loader.classList.add('hide');
  el.autoBadge.classList.add('show');
  initAudio();
  if(AC&&AC.state==='suspended')AC.resume().catch(()=>{});
  reqWake();startNoSleep();
  refocusGame(); // сразу забираем фокус в ловушку — без него ТВ-браузер глотает пульт
  requestAnimationFrame(loop);
};
addEventListener('pointerdown',startGame);
addEventListener('mousedown',startGame);
addEventListener('touchstart',startGame,{passive:true});
addEventListener('keydown',startGame);
addEventListener('click',startGame);
const gpActive=gp=>{
  if(!gp||!gp.connected)return false;
  if(gp.buttons)for(const b of gp.buttons)if(b&&(b.pressed||b.value>0.5))return true;
  if(gp.axes)for(const a of gp.axes)if(Math.abs(a)>0.5)return true;
  return false;
};
const gpPoll=setInterval(()=>{
  if(started){clearInterval(gpPoll);return;}
  const gps=navigator.getGamepads?navigator.getGamepads():[];
  for(const gp of gps)if(gpActive(gp)){startGame();break;}
},200);
function boot(){
  const t0=performance.now();
  while(bootList.length&&performance.now()-t0<12){
    const [dx,dz]=bootList.shift();
    try{buildChunk(dx,dz);}catch(e){showFatal('Ошибка генерации города: '+e.message);throw e;}
  }
  el.prog.style.width=(100*(1-bootList.length/bootTotal))+'%';
  el.loaderMsg.textContent=bootMsgs[Math.min(bootMsgs.length-1,Math.floor((1-bootList.length/bootTotal)*bootMsgs.length))];
  if(bootList.length){requestAnimationFrame(boot);return;}
  bootDone=true;
  window.__xmasBooted=true;
  el.loaderMsg.textContent='🎄 Коснитесь экрана, нажмите клавишу или OK на пульте · '+GAME_VERSION;
  el.loader.classList.add('wait');
  if(pendingStart)startGame();
}
boot();
}
window.__xmasStart=__xmasMain;
(function(){
  function __maybeStart(){ if(window.THREE&&window.THREE.WebGLRenderer) __xmasMain(); }
  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',__maybeStart);
  else __maybeStart();
})();
})();
