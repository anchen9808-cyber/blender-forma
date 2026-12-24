// Forma - a local viewer. Geometry, images, runtime and fonts travel with the page.
const $=id=>document.getElementById(id),all=q=>Array.from(document.querySelectorAll(q));
const {T,GLTFLoader,OrbitControls,RoomEnvironment,decoder}=window.FormaRuntime;
const body=document.body,host=$('stage'),state=body.dataset,config=JSON.parse($('scene').textContent);
$('scene').remove();
const cards=config.assets, params=new URLSearchParams(location.search);
const rad=T.MathUtils.degToRad,clamp=T.MathUtils.clamp;
const views={front:[0,3],angle:[31,13],side:[90,0],back:[180,3],top:[0,89.5],bottom:[0,-89.5]};
const colors=['#e5a119','#448174','#cc5c3d','#8c6fab','#4575bc','#86833c'];
let many=cards.length>1;
let selected=many?'all':cards[0].id, seen='front', mode='color', ref=cards.find(x=>x.reference);
let scene,cam,controls,renderer,ready=false,frame=0,drawing=false,last=0,spin=false,moving,fit;
const entry=()=>cards.find(c=>c.id===selected);
const visible=()=>selected==='all'?cards:[entry()];
const button=(el,attr,data)=>el.setAttribute('aria-pressed',String(el.dataset[attr]===data));
function node(tag,parent,text=''){
 const el=document.createElement(tag);el.textContent=text;parent.append(el);return el;
}
function base64(t){
 if(Uint8Array.fromBase64)return Uint8Array.fromBase64(t);
 const binary=atob(t),d=new Uint8Array(binary.length);
 for(let k=0;k<d.length;k++)d[k]=binary.charCodeAt(k);
 return d;
}
function raw(c){
 const el=$('payload-'+c.id);
 if(!c.raw){c.raw=base64(el.textContent);el.remove()}
 return c.raw;
}
function addDownloads(){
 const list=$('fileList');list.replaceChildren();
 function link(parent,name,path,download,bytes){
   const a=node('a',parent,name);a.href=path;a.download=download;
   const label=download.split('.').pop().toUpperCase();
   node('small',a,label+'　/　'+(bytes<1e6?Math.max(1,Math.round(bytes/1000))+' KB':(bytes/1e6).toFixed(1)+' MB'));
 }
 for(const c of visible()){
   node('h3',list,c.id+'　'+c.name);
   const links=node('div',list);links.className='links';
   if(!c.blobURL)c.blobURL=URL.createObjectURL(new Blob([raw(c)],{type:'model/gltf-binary'}));
   link(links,'三维展示模型',c.blobURL,'Forma-'+c.id+'.glb',raw(c).length);
   for(const file of c.files)link(links,file.name,'./'+file.file,file.file.split('/').pop(),file.size);
   if(c.poster){
     const ext=c.poster.slice(11,c.poster.indexOf(';')).replace('jpeg','jpg');
     link(links,'保存预览图',c.poster,'Forma-'+c.id+'.'+ext,Math.round(c.poster.length*.75))
   }
 }
}
function materialPair(m){
 const tint=m.clone();
 const old=tint.onBeforeCompile;
 tint.onBeforeCompile=function(shader,rend){
   old.call(this,shader,rend);
   shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>',
     '#include <color_fragment>\n diffuseColor.rgb = mix(pow(max(diffuseColor.rgb, vec3(0.0)), vec3(.72)), vec3(.84,.79,.714), .38);')
 };
 tint.customProgramCacheKey=()=>m.customProgramCacheKey()+'-forma-tint';
 if(tint.metalness!=null)tint.metalness*=.28;
 const clay=new T.MeshStandardMaterial({color:0xe6e3db,metalness:0,roughness:.71,side:m.side,flatShading:m.flatShading||false});
 if(m.alphaTest>0&&m.map){clay.map=m.map;clay.alphaTest=m.alphaTest;clay.onBeforeCompile=shader=>{
  shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>','#include <map_fragment>\n diffuseColor.rgb=diffuse;')
 }}
 return {color:m,tint,clay};
}
function shadow(w,d){
 const mesh=new T.Mesh(new T.PlaneGeometry(w*1.48,d*1.6),new T.ShaderMaterial({
   transparent:true,depthWrite:false,side:T.FrontSide,
   vertexShader:'varying vec2 co; void main(){co=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
   fragmentShader:'varying vec2 co; void main(){float a=dot(co,co);gl_FragColor=vec4(.105,.074,.058,.27*exp(-5.75*a)+.12*exp(-10.25*a));}'
 }));
 mesh.rotation.x=-Math.PI/2;mesh.position.y=-.003;mesh.renderOrder=-10;return mesh;
}
let dracoReader;
function offlineDraco(){
 if(!dracoReader){
  const {DRACOLoader,dracoAssets}=window.FormaRuntime;
  const manager=new T.LoadingManager();
  manager.setURLModifier(file=>{
   if(!Object.hasOwn(dracoAssets,file))throw Error('缺少 Draco 解码器。');
   return 'data:application/octet-stream;base64,'+dracoAssets[file]
  });
  dracoReader=new DRACOLoader(manager).setWorkerLimit(2);
 }
 return dracoReader
}
async function load(c){
 const manager=new T.LoadingManager();
 manager.setURLModifier(url=>{
   if(/^(blob:|data:)/.test(url))return url;
   throw Error('缺少内嵌数据，已停止读取外部资源。')
 });
 let failed=false;
 manager.onError=()=>{failed=true};
 const loader=new GLTFLoader(manager);
 if(window.FormaRuntime.DRACOLoader)loader.setDRACOLoader(offlineDraco());
 if(decoder?.supported)loader.setMeshoptDecoder(decoder);
 const bytes=raw(c);
 const gltf=await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
 if(failed)throw Error('模型纹理读取失败');
 const original=gltf.scene,g=new T.Group(),cache=new Map();c.g=g;c.pairs=[];g.visible=false;
 original.traverse(ob=>{
   if(ob.isLight)ob.visible=false;
   if(!ob.isMesh)return;
   ob.frustumCulled=!ob.isSkinnedMesh;
   ob.castShadow=[].concat(ob.material).every(m=>!m.transparent||m.alphaTest>0);
   ob.receiveShadow=true;
   const array=Array.isArray(ob.material);
   const pairs=(array?ob.material:[ob.material]).map(mat=>{
      if(!cache.has(mat))cache.set(mat,materialPair(mat));return cache.get(mat);
   });
   c.pairs.push({ob,array,pairs});
 });
 if(!c.pairs.length)throw Error('模型没有三维网格');
 const rot=new T.Group();rot.add(original);
 const [rx,ry,rz]=c.rotation||[0,0,0];rot.rotation.set(rad(rx),rad(ry),rad(rz),'YXZ');rot.updateMatrixWorld(true);
 const box=new T.Box3().setFromObject(rot,true),dim=box.getSize(new T.Vector3()),center=box.getCenter(new T.Vector3());
 const size=Math.max(dim.x,dim.y,dim.z);
 if(!Number.isFinite(size)||size<=0)throw Error('模型的坐标或包围盒无效');
 const centered=new T.Group();centered.add(rot);
 centered.scale.setScalar(1/size);
 centered.position.set(-center.x,-box.min.y,-center.z).divideScalar(size);
 c.dim=dim.divideScalar(size);g.add(centered);
 g.add(shadow(Math.max(.08,c.dim.x),Math.max(.19,c.dim.z)));
 scene.add(g);
 c.clips=gltf.animations;c.anim=gltf.animations[c.clip??0]||gltf.animations[0];
 if(c.anim)c.mixer=new T.AnimationMixer(original);
}
let keyLight,shadowPhase;
function lightBounds(items,total){
 const enabled=items.length<=8&&items.reduce((n,c)=>n+c.triangles,0)<=1450000;
 keyLight.castShadow=enabled;
 renderer.shadowMap.enabled=enabled;
 if(!enabled)return;
 const r=Math.max(.95,total/2+.43);
 Object.assign(keyLight.shadow.camera,{left:-r,right:r,top:r,bottom:-r,near:.2,far:18});
 keyLight.shadow.camera.updateProjectionMatrix();
 keyLight.shadow.normalBias=.00115*r;
 keyLight.shadow.bias=-.000065;
 renderer.shadowMap.needsUpdate=true
}
function lights(){
 const env=new RoomEnvironment(),pmrem=new T.PMREMGenerator(renderer);
 scene.environment=pmrem.fromScene(env,.04).texture;scene.environmentIntensity=.355;
 renderer.shadowMap.type=T.PCFSoftShadowMap;renderer.shadowMap.autoUpdate=false;
 env.dispose();pmrem.dispose();
 scene.add(new T.HemisphereLight(0xfff7eb,0xe8e4dd,.79));
 for(let [rgb,scale,x,y,z] of [[0xfff3de,1.87,3.5,5,4],[0xd7e6ff,.73,-4,2,2],[0xffebce,1.82,-3,4,-4]]){
   const light=new T.DirectionalLight(rgb,scale);light.position.set(x,y,z);scene.add(light);
   if(!keyLight){keyLight=light;light.target.position.set(0,.48,0);scene.add(light.target);light.shadow.mapSize.set(2048,2048);light.shadow.intensity=.72}
 }
}
function modeTo(value){
 mode=value;state.mode=value;
 for(let b of all('#modes button'))button(b,'mode',mode);
 for(const c of cards)for(const t of c.pairs){
   const m=t.pairs.map(pair=>pair[mode]);t.ob.material=t.array?m:m[0];
 }
 renderer.toneMappingExposure=mode==='clay'?1.03:.99;renderer.shadowMap.needsUpdate=true;invalidate()
}
function spinTo(enabled){
 spin=enabled;controls.autoRotate=spin;$('spin').setAttribute('aria-pressed',String(spin));last=performance.now();invalidate()
}
function stop(){
 if(moving){moving.mixer.stopAllAction();moving=null;renderer.shadowMap.needsUpdate=true}
 $('play').textContent='▶ 播放动作';state.gesture='idle';invalidate()
}
function play(c){
 if(!c?.anim)return;
 if(moving===c)return stop();
 stop();spinTo(false);moving=c;state.gesture='playing';$('play').textContent='■ 停止动作';
 c.mixer.clipAction(c.anim).reset().setLoop(T.LoopOnce,1).play();last=performance.now();invalidate()
}
function invalidate(){
 if(ready&&!drawing&&!frame&&!document.hidden)frame=requestAnimationFrame(draw)
}
function arrange(){
 const visibleCards=visible();
 const angle=controls.getAzimuthalAngle();
 if(moving||(visibleCards.length>1&&angle!==shadowPhase))renderer.shadowMap.needsUpdate=true;
 shadowPhase=angle;
 for(const c of cards){
   c.g.visible=visibleCards.includes(c);
   if(c.g.visible)c.g.position.set(c.off*Math.cos(angle),0,-c.off*Math.sin(angle))
 }
 $('deg').textContent=String(Math.round(360-T.MathUtils.radToDeg(angle))%360).padStart(3,'0')+'°';
}
// Keep the chosen target at the center of the available space as orthographic zoom changes.
function projection(){
 if(!fit)return;
 const {W,H,cx,cy,scaled}=fit;
 const px=W/2+(cx-W/2)/cam.zoom,py=H/2+(cy-H/2)/cam.zoom;
 cam.left=-px*scaled;cam.right=(W-px)*scaled;
 cam.top=py*scaled;cam.bottom=-(H-py)*scaled;cam.updateProjectionMatrix();
}
function draw(now){
 frame=0;drawing=true;
 const dt=clamp((now-last)/1000,0,.09);last=now;
 if(spin)controls.update(dt);
 if(moving){
   const c=moving;c.mixer.update(dt);
   if(!c.mixer.clipAction(c.anim).isRunning())stop()
 }
 projection();arrange();
 if(!$('sheet').hidden&&ref?.panels?.length)updatePicture();
 state.detail=cam.zoom>1.18?'yes':'no';
 renderer.render(scene,cam);
 state.visible=selected;state.ready='true';state.facing=seen;
 drawing=false;if(spin||moving)invalidate()
}
function layout(reset=false){
 if(!ready)return;
 const W=host.clientWidth,H=host.clientHeight;
 if(!W||!H)return;
 const tiny=W<=600&&H>570, comparing=!$('sheet').hidden, list=visible(), active=entry();
 const title=!!active&&!comparing&&W>=1161&&H>600&&Object.hasOwn(views,seen);
 $('id').hidden=!title;
 const nav=$('choose').hidden?document.querySelector('header'):$('choose');
 const top=tiny&&comparing?$('sheet').getBoundingClientRect().bottom+5:nav.getBoundingClientRect().bottom+13;
 let bottom=document.querySelector('footer').getBoundingClientRect().top-12;
 if(W<750&&!$('play').hidden)bottom=Math.min(bottom,$('play').getBoundingClientRect().top-6);
 const left=comparing&&!tiny?$('sheet').getBoundingClientRect().right+18:title?$('id').getBoundingClientRect().right+14:W<600?12:.053*W;
 const right=W-(tiny?12:Math.max(58,W*.085));
 const gap=.13;
 let total=-gap,span=0,h=0;
 const ranges=list.map(c=>{
    const d=c.dim;h=Math.max(h,d.y);span=Math.max(span,d.z);
    const length=Math.sqrt(d.x*d.x+d.z*d.z*.75);total+=length+gap;return length
 });
 lightBounds(list,total);
 let start=-total/2;
 list.forEach((c,i)=>{c.off=start+ranges[i]/2;start+=ranges[i]+gap});
 const view=active?.details?.find((v,i)=>seen==='d'+i), [az,el]=view?.angles||views[seen]||views.front;
 const baseHeight=Math.max(.12,h), tilted=Math.abs(el)>=75;
 const height=tilted?Math.max(.20,span):baseHeight*Math.cos(rad(el))+span*Math.abs(Math.sin(rad(el)));
 const projected=Math.max(.1,...list.map(c=>Math.abs(Math.cos(rad(az)))*c.dim.x+Math.abs(Math.sin(rad(az)))*c.dim.z));
 let w=active?Math.max(projected,Math.max(active.dim.x,active.dim.z)*.975):total;
 let scaled=Math.max(height/Math.max(100,bottom-top),w/Math.max(105,right-left))*1.13;
 const cx=(left+right)/2,cy=(top+bottom)/2;
 fit={W,H,cx,cy,scaled};
 renderer.setPixelRatio(Math.min(devicePixelRatio||1,2,Math.sqrt(4000000/(W*H))));
 renderer.setSize(W,H,true);
 projection();
 if(reset){
   const target=new T.Vector3(0,h/2,0);
   if(view){const [x,y,z]=view.center,d=active.dim;target.set((x-.5)*d.x,y*d.y,(z-.5)*d.z)}
   controls.target.copy(target);controls.cursor.copy(target);
   cam.zoom=view?.zoom||1;
   cam.position.setFromSphericalCoords(8,Math.PI/2-rad(el),rad(az)).add(target);
   cam.lookAt(target);controls.update()
 }
 cam.updateProjectionMatrix();invalidate()
}

function preset(v){
 if(!Object.hasOwn(views,v)&&!entry()?.details.some((_,i)=>v==='d'+i))return;
 spinTo(false);seen=v;all('[data-view]').forEach(b=>button(b,'view',v));layout(true)
}
function choose(id){
 const current=cards.find(c=>c.id===id);
 if(!current&&!(many&&id==='all'))return;
 selected=id;stop();
 all('[data-person]').forEach(b=>button(b,'person',id));
 const nav=$('choose'),tab=nav.querySelector('[aria-pressed=true]');
 if(tab)nav.scrollLeft=tab.offsetLeft-(nav.clientWidth-tab.offsetWidth)/2;
 all('.local').forEach(b=>b.remove());
 if(current){
   $('serial').textContent=current.id;
   $('brand').textContent=current.name;node('span',$('brand'),'.');
   $('bio').textContent=current.note;
   current.details.forEach((v,i)=>{const b=node('button',$('views'),v.name);b.dataset.view='d'+i;b.className='local';b.onclick=()=>preset(b.dataset.view)});
   if(current.reference)ref=current;
 }
 $('play').hidden=!visible().some(c=>c.anim);
 $('ref').hidden=!ref||!!(current&&!current.reference);
 if($('ref').hidden)showRef(false);
 else if(!$('sheet').hidden)syncRef();
 if(!Object.hasOwn(views,seen))seen='front';
 preset(seen)
}
function zoom(f){
 if(!ready)return;
 spinTo(false);cam.zoom=clamp(cam.zoom*f,.25,15);cam.updateProjectionMatrix();invalidate()
}
function updatePicture(){
 const box=$('refBox'),img=$('refImage'),panels=ref.panels||[];
 let panel=panels.find(p=>p.detail&&p.detail===seen);
 if(!panel&&panels.length){
   const yaw=T.MathUtils.radToDeg(controls.getAzimuthalAngle());
   const distance=p=>Math.abs(((p.angle-yaw)%360+540)%360-180);
   const nearest=panels.filter(p=>!p.detail).sort((a,b)=>distance(a)-distance(b))[0];
   if(nearest&&distance(nearest)<70)panel=nearest;
 }
 const key=ref.id+'-'+panels.indexOf(panel);
 if(box.dataset.active===key)return;
 box.dataset.active=key;
 $('sheetTitle').textContent=ref.id+' · '+ref.name+(panel?' / '+panel.name:'');
 img.src=panel&&panel.index>=0?ref.sheets[panel.index]:ref.reference;
 box.classList.toggle('crop',!!panel);img.removeAttribute('style');
 if(panel){
   const [x,y,w,h]=panel.box,[W,H]=panel.size;
   box.style.setProperty('--ratio',w/h);
   Object.assign(img.style,{width:(W/w*100)+'%',height:(H/h*100)+'%',left:(-100*x/w)+'%',top:(-100*y/h)+'%'})
 }
}
function syncRef(){
 if(!ref)return;
 updatePicture();
 const bar=document.querySelector('.artselect');bar.replaceChildren();
 if(!entry())for(const c of cards.filter(c=>c.reference)){
   const b=node('button',bar,c.id);b.setAttribute('aria-pressed',String(c===ref));b.title=c.name;
   b.onclick=()=>{ref=c;syncRef()}
 }
 bar.hidden=!bar.children.length;
}
function showRef(on){
 on=!!on&&!!ref&&!$('ref').hidden;
 $('sheet').hidden=!on;$('ref').setAttribute('aria-pressed',String(on));body.classList.toggle('comparing',on);
 if(on)syncRef();
 if(ready)layout(false)
}
function openFull(){
 spinTo(false);const d=$('full');d.querySelector('h2').textContent=ref.id+' · '+ref.name;
 $('whole').firstElementChild.src=$('refImage').src;d.classList.remove('large');d.showModal();d.scrollTop=0
}
function setupUI(){
 for(const d of all('dialog')){
   d.querySelector('button').onclick=()=>d.close();
   d.onclick=e=>{if(e.target===d){const r=d.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)d.close()}}
 }
 $('files').hidden=config.links===false;
 $('files').onclick=()=>{if(ready)spinTo(false);addDownloads();$('downloads').showModal();$('downloads').scrollTop=0};
 $('ref').hidden=!ref;
 rebuildNav();
}
function rebuildNav(){
 $('choose').replaceChildren();$('choose').hidden=true;
 if(many){
  const nav=$('choose');nav.hidden=false;
  nav.classList.toggle('crowded',cards.length>3);
  for(const c of [{id:'all',name:'全部同框'},...cards]){
   const b=node('button',nav);b.dataset.person=c.id;b.title=c.name;b.onclick=()=>choose(b.dataset.person);
   if(c.id!=='all')node('i',b).style.background=colors[(Number(c.id)-1)%colors.length];
   node('span',b,c.name);
  }
 }
}
function listen(canvas){

 all('#modes button').forEach(b=>b.onclick=()=>modeTo(b.dataset.mode));
 all('[data-view]').forEach(b=>b.onclick=()=>preset(b.dataset.view));
 $('in').onclick=()=>zoom(1.25);$('out').onclick=()=>zoom(.8);
 $('home').onclick=()=>preset('front');$('spin').onclick=()=>spinTo(!spin);
 $('play').onclick=()=>play(moving||visible().find(c=>c.anim));
 $('ref').onclick=()=>showRef($('sheet').hidden);$('closeRef').onclick=()=>showRef(false);
 $('refZoom').onclick=$('original').onclick=openFull;
 $('whole').onclick=()=>{$('full').classList.toggle('large')};
 let pointer=null;
 canvas.addEventListener('pointerdown',e=>{pointer=(e.isPrimary&&e.button===0)?[e.clientX,e.clientY]:null},true);
 canvas.addEventListener('pointermove',e=>{if(pointer&&Math.hypot(e.clientX-pointer[0],e.clientY-pointer[1])>6)pointer=null},true);
 canvas.addEventListener('pointercancel',()=>{pointer=null});
 canvas.addEventListener('pointerup',e=>{
   if(!pointer||!visible().some(c=>c.anim))return;
   pointer=null;
   const r=canvas.getBoundingClientRect(),ray=new T.Raycaster();
   ray.setFromCamera({x:(e.clientX-r.left)*2/r.width-1,y:1-(e.clientY-r.top)*2/r.height},cam);
   const target=ray.intersectObjects(visible().flatMap(c=>c.pairs.map(p=>p.ob)),false)[0];
   if(target)play(visible().find(c=>c.pairs.some(p=>p.ob===target.object)))
 });
 document.addEventListener('keydown',e=>{
   if(!ready||state.busy||e.altKey||e.ctrlKey||e.metaKey||document.querySelector('dialog[open]'))return;
   if(e.key==='Home'||e.key.toLowerCase()==='r')preset('front');
   if(e.key==='+'||e.key==='=')zoom(1.25);
   if(e.key==='-')zoom(.8);
   if(e.key==='Escape')showRef(false);
   if(!e.repeat&&/^\d$/.test(e.key))choose(e.key==='0'?'all':'0'+e.key);
   if(e.code==='Space'&&e.target===body){e.preventDefault();spinTo(!spin)}
 });
 window.addEventListener('resize',()=>layout(false));
 if(window.ResizeObserver)new ResizeObserver(()=>{if(!$('sheet').hidden)layout(false)}).observe($('sheet'));
 document.addEventListener('visibilitychange',()=>{if(!document.hidden){last=performance.now();invalidate()}})
}
function fallback(error){
 ready=false;state.ready='still';host.hidden=true;$('still').hidden=false;body.classList.add('static');
 const list=$('posters');list.replaceChildren();console.warn('Forma:',error);
 for(const c of cards){
   if(!c.poster&&!c.reference)continue;
   const fig=node('figure',list),img=node('img',fig);
   img.src=c.poster||c.reference;img.alt=c.name;
   node('figcaption',fig,c.name+(c.poster?' · 预览图':' · 参考图'))
 }
 $('message').textContent=(error==='webgl'?'当前浏览器不支持 WebGL 2。':'无法显示三维模型，请检查数据或图形加速。')+(config.links===false?'':'可在右上角保存模型。')
}
async function start(){
 setupUI();
 const canvas=document.createElement('canvas'),ctx=canvas.getContext('webgl2',{antialias:true,alpha:true,powerPreference:'high-performance'});
 if(!ctx)return fallback('webgl');
 renderer=new T.WebGLRenderer({canvas,context:ctx,antialias:true,alpha:true});
 renderer.outputColorSpace=T.SRGBColorSpace;renderer.toneMapping=T.NeutralToneMapping;
 canvas.setAttribute('aria-label',config.title+' · 拖动旋转，滚轮缩放，右键平移');
 host.append(canvas);
 canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();fallback('webgl')});
 canvas.addEventListener('webglcontextrestored',()=>{
   if(!config.studio)location.reload();
   else{
    host.hidden=false;$('still').hidden=true;body.classList.remove('static');
    ready=true;renderer.shadowMap.needsUpdate=true;layout(true)
   }
 });
 scene=new T.Scene();cam=new T.OrthographicCamera(-1,1,1,-1,.01,100);lights();
 for(const [i,c] of cards.entries()){
   $('loading').querySelector('small').textContent='正在载入 '+c.name+'　'+(i+1)+' / '+cards.length;
   await load(c)
 }
 controls=new OrbitControls(cam,canvas);controls.minZoom=.25;controls.maxZoom=15;
 controls.autoRotateSpeed=2.3;controls.maxTargetRadius=4;
 controls.minPolarAngle=rad(.45);controls.maxPolarAngle=rad(179.55);
 controls.addEventListener('change',invalidate);controls.addEventListener('start',()=>{if(spin)spinTo(false)});
 listen(canvas);ready=true;
 state.triangles=cards.map(c=>c.triangles).join('/');
 modeTo(['color','tint','clay'].includes(params.get('mode'))?params.get('mode'):'color');
 const id=params.get('id');
 choose(cards.some(c=>c.id===id)?id:selected);
 if(params.has('view'))preset(params.get('view'));
 if(params.get('ref')==='1')showRef(true);
 if(config.studio)enableStudio()
}
/* EDITOR_ENTRY */
start().catch(fallback);
