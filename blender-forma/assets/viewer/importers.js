// Import only user-selected files. No URLs, file paths or imported scripts are executed.
const ext=file=>file.name.split('.').pop().toLowerCase();
const stem=file=>file.name.replace(/\.[^.]+$/,'').slice(0,56).trim()||'未命名作品';
const u32=bytes=>new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
const utf=new TextDecoder('utf-8',{fatal:true});
const picMime=/^data:image\/(?:png|webp|jpeg);base64,[A-Za-z0-9+/]+=*$/;
function requireThat(ok,message){if(!ok)throw Error(message)}
function docFrom(text){
 let doc;
 try{doc=JSON.parse(text)}catch{throw Error('glTF 描述数据不完整。')}
 requireThat(doc?.asset?.version==='2.0'&&doc.scenes?.length&&doc.meshes?.length,'需要含模型的 glTF 2.0 场景。');
 const req=doc.extensionsRequired||[];
 requireThat(!req.includes('KHR_texture_basisu'),'请将 KTX2 纹理转换成 PNG、JPEG 或 WebP 后再导入。');
 return doc
}
function readGlb(bytes){
 const view=u32(bytes);
 requireThat(bytes.length>28&&view.getUint32(0,true)===0x46546c67&&view.getUint32(4,true)===2&&view.getUint32(8,true)===bytes.length,'需要完整的 GLB 2.0 文件。');
 const count=view.getUint32(12,true),end=20+count;
 requireThat(!(count%4)&&end<=bytes.length&&view.getUint32(16,true)===0x4e4f534a,'GLB 文件头损坏。');
 const doc=docFrom(utf.decode(bytes.subarray(20,end)));
 let bin;
 if(end<bytes.length){
  requireThat(end+8<=bytes.length&&view.getUint32(end+4,true)===0x004e4942&&end+8+view.getUint32(end,true)===bytes.length,'GLB 二进制数据不完整。');
  bin=bytes.subarray(end+8)
 }
 return {doc,bin}
}
function infoFor(bytes){
 const {doc,bin}=readGlb(bytes);
 const inputs=[...(doc.buffers||[]),...(doc.images||[])];
 for(const part of inputs)if(part.uri)requireThat(/^data:(?:image\/(?:png|jpeg|webp)|application\/(?:octet-stream|gltf-buffer));base64,/i.test(part.uri),'GLB 含外部资源，请将贴图和模型一同导入。');
 if(doc.buffers?.length&&!doc.buffers[0].uri)requireThat(bin&&bin.length>=doc.buffers[0].byteLength,'GLB 缺少缓冲数据。');
 let triangles=0;
 const seen=new Set();
 function sum(id,depth){
  const n=doc.nodes?.[id];
  requireThat(n&&depth<512&&!seen.has(id),'场景节点重复或层级过深。');
  seen.add(id);
  if(n.mesh!==undefined)for(const p of doc.meshes[n.mesh].primitives){
   const count=doc.accessors[p.indices??p.attributes.POSITION].count;
   const m=p.mode??4;
   triangles+=m===4?Math.trunc(count/3):m===5||m===6?Math.max(0,count-2):0;
  }
  for(const child of n.children||[])sum(child,depth+1)
 }
 for(const id of doc.scenes[doc.scene??0].nodes||[])sum(id,0);
 requireThat(Number.isFinite(triangles)&&triangles>0,'所选场景没有可用的三角网格。');
 return {triangles}
}
function locate(uri,files){
 let path=String(uri).split(/[?#]/)[0];
 try{path=decodeURIComponent(path)}catch{}
 const lower=path.replace(/\\/g,'/').split('/').at(-1).toLowerCase();
 const matched=files.filter(f=>f.name.toLowerCase()===lower);
 requireThat(matched.length===1,matched.length?'有重名贴图或缓冲文件，请分批导入。':'缺少配套文件「'+lower.slice(0,90)+'」。请将所有贴图、BIN、MTL 与模型一起选择。');
 return matched[0]
}
function detectImage(b){
 if(b[0]===137&&b[1]===80&&b[2]===78&&b[3]===71)return 'image/png';
 if(b[0]===255&&b[1]===216&&b[2]===255)return 'image/jpeg';
 if(b[0]===82&&b[1]===73&&b[8]===87&&b[9]===69&&b[10]===66&&b[11]===80)return 'image/webp';
 throw Error('仅支持 PNG、JPEG 和 WebP 贴图。')
}
async function piece(uri,files){
 if(/^data:/i.test(uri)){
  requireThat(/^data:[^,;]+;base64,/i.test(uri),'内嵌资源需为 Base64 格式。');
  return base64(uri.slice(uri.indexOf(',')+1))
 }
 return new Uint8Array(await locate(uri,files).arrayBuffer())
}
// Collapse multi-file glTF by relocating buffer views. Keep nodes, skins, PBR and clips intact.
async function combine(doc,bin,files){
 const blocks=[],offsets=[];
 let length=0;
 function push(block){
  const start=length;
  blocks.push([start,block]);length+=block.length;length+=(4-length%4)%4;
  return start
 }
 for(const b of doc.buffers||[]){
  const data=b.uri?await piece(b.uri,files):bin;
  requireThat(data&&b.byteLength<=data.length,'BIN 数据缺失或不完整。');
  offsets.push(push(data.subarray(0,b.byteLength)))
 }
 function relocate(v){
  requireThat(Number.isInteger(offsets[v.buffer]),'缓冲区引用无效。');
  v.byteOffset=(v.byteOffset||0)+offsets[v.buffer];v.buffer=0;
 }
 doc.bufferViews??=[];
 for(const v of doc.bufferViews){
  relocate(v);
  if(v.extensions?.EXT_meshopt_compression)relocate(v.extensions.EXT_meshopt_compression)
 }
 for(const img of doc.images||[])if(img.uri){
  const data=await piece(img.uri,files);
  img.mimeType=detectImage(data);
  img.bufferView=doc.bufferViews.length;
  doc.bufferViews.push({buffer:0,byteOffset:push(data),byteLength:data.length});delete img.uri
 }
 doc.buffers=[{byteLength:length}];
 const js=new TextEncoder().encode(JSON.stringify(doc)),size=js.byteLength+(4-js.byteLength%4)%4;
 const out=new Uint8Array(28+size+length),header=u32(out);
 [0x46546c67,2,out.length,size,0x4e4f534a].forEach((v,i)=>header.setUint32(i*4,v,true));
 out.fill(32,20,20+size);out.set(js,20);
 header.setUint32(20+size,length,true);header.setUint32(24+size,0x004e4942,true);
 for(const [offset,block] of blocks)out.set(block,28+size+offset);
 return out
}
function disposeTree(root,extras=[]){
 const materials=new Set(extras),textures=new Set(),geos=new Set();
 root?.traverse(o=>{
  if(o.geometry)geos.add(o.geometry);
  if(o.skeleton)o.skeleton.dispose();
  if(o.material)for(const m of [].concat(o.material))materials.add(m)
 });
 for(const m of materials){
  for(const item of Object.values(m))if(item?.isTexture)textures.add(item);
  m.dispose()
 }
 for(const t of textures){t.image?.close?.();t.dispose()}
 for(const g of geos)g.dispose()
}
function release(c){
 if(c.blobURL)URL.revokeObjectURL(c.blobURL);
 if(c.mixer)c.mixer.stopAllAction();
 if(c.g){
  scene.remove(c.g);
  disposeTree(c.g,(c.pairs||[]).flatMap(t=>t.pairs.flatMap(k=>Object.values(k))))
 }
}
async function convertMesh(file,files){
 const {GLTFExporter,OBJLoader,STLLoader,MTLLoader,FBXLoader}=window.FormaRuntime;
 const manager=new T.LoadingManager(),urls=new Set();
 let waiting=false,failed=false,resolve;
 const done=new Promise(r=>{resolve=r});
 manager.onStart=()=>waiting=true;manager.onLoad=resolve;manager.onError=()=>failed=true;
 manager.setURLModifier(url=>{
  if(url.startsWith('blob:')){urls.add(url);return url}
  if(/^data:image\/(?:jpeg|jpg|png|webp);base64,/i.test(url))return url;
  const fp=locate(url,files);
  requireThat(['jpg','jpeg','png','webp'].includes(ext(fp)),'不支持这种外置贴图。');
  const object=URL.createObjectURL(fp);urls.add(object);return object
 });
 let object;
 try{
  if(ext(file)==='obj'){
   const text=await file.text(),obj=new OBJLoader(manager);
   const match=text.match(/^mtllib\s+(.+?)\s*$/im);
   if(match&&files.some(f=>ext(f)==='mtl')){
    const mtl=locate(match[1],files);
    const creator=new MTLLoader(manager).parse(await mtl.text(),'');
    creator.preload();obj.setMaterials(creator)
   }
   object=obj.parse(text)
  }else if(ext(file)==='fbx'){
   object=new FBXLoader(manager).parse(await file.arrayBuffer(),'')
  }else{
   const geometry=new STLLoader(manager).parse(await file.arrayBuffer());
   if(!geometry.attributes.normal)geometry.computeVertexNormals();
   const painted=!!geometry.attributes.color;
   object=new T.Mesh(geometry,new T.MeshStandardMaterial({color:painted?0xffffff:0xb8b4a8,vertexColors:painted,roughness:.61}))
  }
  if(waiting)await done;
  requireThat(!failed,'材质贴图读取失败，请检查配套图片。');
  const normalized=new Map();
  object.traverse(o=>{
   if(!o.isMesh)return;
   const list=Array.isArray(o.material);
   const mats=[].concat(o.material).map(m=>{
    if(m.isMeshStandardMaterial||m.isMeshBasicMaterial)return m;
    if(!normalized.has(m)){
     const material=new T.MeshStandardMaterial({roughness:.66});
     for(const key of ['name','color','map','transparent','opacity','alphaTest','alphaMap','side','vertexColors','emissive','emissiveMap','normalMap','normalScale','flatShading'])if(m[key]!==undefined)material[key]=m[key];
     normalized.set(m,material);m.dispose()
    }
    return normalized.get(m)
   });
   o.material=list?mats:mats[0]
  });
  const output=await new GLTFExporter().parseAsync(object,{binary:true,animations:object.animations||[],onlyVisible:true,includeCustomExtensions:false});
  return new Uint8Array(output)
 }finally{
  for(const url of urls)URL.revokeObjectURL(url);
  if(object)disposeTree(object)
 }
}
async function readModel(file,files){
 const type=ext(file);
 if(type==='glb'){
  const b=new Uint8Array(await file.arrayBuffer());
  const {doc,bin}=readGlb(b);
  if([...(doc.images||[]),...(doc.buffers||[])].some(p=>p.uri&&!p.uri.startsWith('data:')))return combine(doc,bin,files);
  return b
 }
 if(type==='gltf')return combine(docFrom(await file.text()),null,files);
 return convertMesh(file,files)
}
function validDetails(items){
 if(!Array.isArray(items))return [];
 return items.slice(0,24).filter(p=>p&&Array.isArray(p.center)&&p.center.length===3&&p.center.every(x=>Number.isFinite(x)&&x>=0&&x<=1)&&Number.isFinite(p.zoom)&&p.zoom>=1&&p.zoom<=12&&Array.isArray(p.angles)&&p.angles.length===2&&p.angles.every(Number.isFinite)&&Math.abs(p.angles[1])<90).map(p=>({name:String(p.name).slice(0,32),center:p.center,zoom:p.zoom,angles:p.angles}))
}
function validPicture(s){return typeof s==='string'&&picMime.test(s)?s:undefined}
function numberTag(i){return String(i).padStart(2,'0')}
function makeCard(bytes,fields){
 const card={
  id:'new',raw:bytes, ...infoFor(bytes),files:[],
  name:String(fields.name||'未命名作品').trim().slice(0,56),note:String(fields.note||'').slice(0,120),
  reference:validPicture(fields.reference),poster:validPicture(fields.poster),details:validDetails(fields.details),
  rotation:Array.isArray(fields.rotation)&&fields.rotation.length===3&&fields.rotation.every(Number.isFinite)?fields.rotation:[0,0,0],
  clip:Number.isInteger(fields.clip)&&fields.clip>=0?fields.clip:0
 };
 if(card.reference&&Array.isArray(fields.panels)){
  card.sheets=(Array.isArray(fields.sheets)?fields.sheets:[]).map(validPicture);
  card.panels=fields.panels.filter(p=>p&&Number.isInteger(p.index)&&(p.index===-1||card.sheets[p.index])&&Array.isArray(p.box)&&p.box.length===4&&p.box.every(Number.isFinite)&&p.box[2]>0&&p.box[3]>0&&Array.isArray(p.size)&&p.size.length===2&&p.size.every(Number.isFinite)&&Number.isFinite(p.angle)).map(p=>({index:p.index,name:String(p.name).slice(0,45),size:p.size,box:p.box,angle:p.angle,detail:typeof p.detail==='string'?p.detail:undefined}))
 }
 return card
}
// Read only marked JSON and base64. Never parse imported HTML into the document or execute it.
async function unpackPage(file){
 const text=await file.text(),meta=text.match(/<script id="scene" type="application\/json">([^<]+)<\/script>/);
 requireThat(meta,'只可重新导入由这个 Forma 工作台生成的 HTML。');
 const s=JSON.parse(meta[1]);
 requireThat(Array.isArray(s.assets)&&s.assets.length,'HTML 没有作品。');
 const items=[];
 let cursor=meta.index+meta[0].length;
 for(const [i,card] of s.assets.entries()){
  const token='<script id="payload-'+numberTag(i+1)+'" type="application/octet-stream">';
  const start=text.indexOf(token,cursor);
  requireThat(start>=0,'网页缺少模型数据。');
  const end=text.indexOf('</script>',start+token.length);
  requireThat(end>start,'网页不完整。');
  const bytes=base64(text.slice(start+token.length,end));
  items.push(makeCard(bytes,card));cursor=end+9
 }
 return {items,title:String(s.title||'三维作品').slice(0,52)}
}
