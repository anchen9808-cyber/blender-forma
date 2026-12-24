// Local authoring lives only in the studio. Export writes the smaller, clean presentation shell.
let demo=!!config.demo,dirty=false,toastTimer,records=[],focusIndex=0,pictureKey;
function flash(text){
 clearTimeout(toastTimer);$('toast').hidden=false;$('toast').textContent=text;
 toastTimer=setTimeout(()=>$('toast').hidden=true,3500)
}
function problem(message,title='导入提示'){
 $('notice').querySelector('h2').textContent=title;
 $('warning').textContent=String(message).slice(0,1100);$('notice').showModal()
}
function pauseScene(){stop();spinTo(false)}
function busy(text){
 if(text)state.busy='true';else delete state.busy;
 $('job').hidden=!text;$('job').querySelector('span').textContent=text||'';
 for(const b of ['add','publish','edit'])$(b).disabled=!!text
}
function tick(){return new Promise(resolve=>setTimeout(resolve,30))}
function titleTo(value){
 config.title=value||'三维作品';document.title=config.title+' · Forma';
 const label=document.querySelector('.logo span');label.textContent=config.title;label.title=config.title;
 host.querySelector('canvas').setAttribute('aria-label',config.title+' · 拖动旋转，滚轮缩放，右键平移')
}
function refresh(items,current,title){
 pauseScene();
 selected='all';showRef(false);
 const removed=cards.filter(c=>!items.includes(c));
 cards.splice(0,cards.length,...items);
 for(const [i,c] of cards.entries())c.id=numberTag(i+1);
 for(const c of removed)release(c);
 $('refBox').removeAttribute('data-active');$('refImage').removeAttribute('src');
 $('whole').firstElementChild.removeAttribute('src');$('fileList').replaceChildren();
 ref=cards.find(c=>c.reference);many=cards.length>1;
 $('intro').hidden=!demo;
 state.triangles=cards.map(c=>c.triangles).join('/');
 state.examples=demo?'true':'false';state.count=String(cards.length);
 titleTo(title);rebuildNav();modeTo(mode);
 seen='front';choose(current&&cards.includes(current)?current.id:many?'all':cards[0].id);
 dirty=true;
}
async function addFiles(input){
 const files=Array.from(input);
 if(!files.length||state.busy||!ready||document.querySelector('dialog[open]'))return;
 const models=files.filter(f=>['glb','gltf','obj','stl','fbx','html'].includes(ext(f)));
 if(files.some(f=>ext(f)==='blend'))return problem('浏览器无法直接打开 .blend 工程。请用完整项目中的导入工具，或在 Blender 里导出 GLB 后拖回这里。原工程会保留。','导入 Blender 作品');
 if(!models.length)return problem('请选择 GLB、glTF、OBJ、STL、FBX 或已导出的 Forma HTML。参考图可以通过「编辑作品」添加。');
 pauseScene();
 const pending=[];
 let title=demo?'我的作品':config.title;
 try{
  for(const [i,file] of models.entries()){
   busy('正在打开 '+file.name+'　'+(i+1)+' / '+models.length);await tick();
   if(ext(file)==='html'){
    const info=await unpackPage(file);pending.push(...info.items);
    if(demo&&models.length===1)title=info.title
   }else{
    const raw=await readModel(file,files);
    pending.push(makeCard(raw,{name:stem(file)}))
   }
  }
  for(const c of pending)await load(c);
  const fresh=demo;
  const result=fresh?pending:[...cards,...pending];
  demo=false;refresh(result,null,title);
  $('intro').hidden=true;
  const missing=files.some(f=>ext(f)==='obj')&&!files.some(f=>ext(f)==='mtl');
  flash('已导入 '+pending.length+' 件作品'+(missing?' · OBJ 未附 MTL，将按基础材质展示':' · 可在「编辑作品」调整'))
 }catch(e){
  console.warn('Import stopped:',e);
  for(const c of pending)if(!cards.includes(c))release(c);
  problem((e.message||'模型无法读取')+'\n先前的展示已保留。')
 }finally{busy('')}
}
function updatePictures(){
 const rec=records[focusIndex];
 for(const prefix of ['ref','poster']){
  const value=rec[prefix==='ref'?'reference':'poster'],btn=$(prefix+'Pick');
  btn.textContent=value?'':'＋ 添加图片';
  if(value){const img=node('img',btn);img.alt=prefix==='ref'?'参考图':'预览图';img.src=value}
  $(prefix+'Clear').hidden=!value
 }
}
function updateList(){
 const rows=$('rows');rows.replaceChildren();$('total').textContent=records.length+' 件';
 records.forEach((r,i)=>{
  const b=node('button',rows);
  b.setAttribute('aria-pressed',String(focusIndex===i));b.title=r.name;
  node('i',b).style.background=colors[i%colors.length];node('span',b,r.name||'未命名作品');
  b.onclick=()=>editItem(i)
 });
 $('up').disabled=focusIndex<1;$('down').disabled=focusIndex>=records.length-1;$('remove').disabled=records.length<2
}
function marks(){
 const rec=records[focusIndex];$('marks').replaceChildren();
 $('viewCount').textContent=rec.details.length+' / 12';
 rec.details.forEach((v,i)=>{
  const b=node('button',$('marks'),v.name+'　×');b.title='移除这个视角';
  b.onclick=()=>{
   rec.details.splice(i,1);
   if(rec.panels)rec.panels=rec.panels.filter(p=>p.detail!=='d'+i).map(p=>p.detail&&Number(p.detail.slice(1))>i?{...p,detail:'d'+(Number(p.detail.slice(1))-1)}:p);
   marks()
  }
 });
 const current=entry()===rec.item,limit=rec.details.length>=12;
 $('mark').disabled=$('markName').disabled=!current||limit;
 $('markHelp').textContent=limit?'已达上限，可移除旧视角。':current?'主画面当前的角度、缩放和平移会保存为底部按钮。':'单独选中该作品，调整角度和倍率后再来保存特写。'
}
function editItem(i){
 focusIndex=i;
 const r=records[i],c=r.item;
 updateList();updatePictures();
 $('modelName').value=r.name;$('notes').value=r.note;
 $('orient').value=String(r.rotation[1]);$('upright').value=String(r.rotation[0]);
 $('motionLabel').hidden=!c.clips.length;$('motion').replaceChildren();
 for(const [k,clip] of c.clips.entries()){
  const o=node('option',$('motion'),(clip.name||'动作 '+(k+1))+' · '+clip.duration.toFixed(1)+' s');
  o.value=String(k)
 }
 $('motion').value=String(r.clip);
 $('markName').value='';marks();
 const b=$('rows').querySelector('[aria-pressed=true]');b?.scrollIntoView({block:'nearest',inline:'nearest'})
}
function manage(){
 pauseScene();
 records=cards.map(c=>({item:c,name:c.name,note:c.note,details:c.details.slice(),reference:c.reference,poster:c.poster,panels:c.panels,sheets:c.sheets,clip:c.clip||0,rotation:[...(c.rotation||[0,0,0])]}));
 $('titleEdit').value=config.title;
 $('manager').showModal();editItem(Math.max(0,cards.indexOf(entry())));$('manager').scrollTop=0
}
async function applyChanges(){
 if(!$('titleEdit').value.trim()){ $('titleEdit').focus();return }
 const noName=records.findIndex(r=>!r.name.trim());
 if(noName!==-1){editItem(noName);$('modelName').focus();return}
 const target=entry(),swap=new Map();
 $('manager').close();busy('正在更新展台');
 try{
  for(const r of records)if(r.rotation.some((x,i)=>x!==(r.item.rotation?.[i]||0))){
   const c={raw:raw(r.item),files:r.item.files,id:r.item.id,triangles:r.item.triangles,rotation:r.rotation,clip:r.clip};
   swap.set(r.item,c);await load(c)
  }
  const next=records.map(r=>{
    const {item,...fields}=r;
    const c=swap.get(item)||item;Object.assign(c,fields);
    c.name=c.name.trim();c.note=c.note.trim();c.anim=c.clips[c.clip]||c.clips[0];
    return c
  });
  refresh(next,swap.get(target)||target,$('titleEdit').value.trim());
  flash('已应用更改 · 导出展示可保存这次编辑')
 }catch(e){
  for(const c of swap.values())if(!cards.includes(c))release(c);
  problem(e.message,'无法应用更改')
 }finally{records=[];busy('')}
}
function moveRow(by){
 const temp=records.splice(focusIndex,1)[0];
 records.splice(focusIndex+by,0,temp);editItem(focusIndex+by)
}
function addMark(){
 const rec=records[focusIndex],c=entry();
 if(!c||c!==rec.item||rec.details.length>=12)return;
 const name=$('markName').value.trim()||('特写 '+(rec.details.length+1));
 const p=controls.target,d=c.dim;
 const unit=x=>Math.round(clamp(x,0,1)*100000)/100000;
 const center=[unit(d.x?p.x/d.x+.5:.5),unit(d.y?p.y/d.y:.5),unit(d.z?p.z/d.z+.5:.5)];
 const yaw=T.MathUtils.radToDeg(controls.getAzimuthalAngle()),el=90-T.MathUtils.radToDeg(controls.getPolarAngle());
 const angles=[+yaw.toFixed(3),+clamp(el,-89,89).toFixed(3)];
 rec.details.push({name,center,angles,zoom:+clamp(cam.zoom,1,12).toFixed(3)});
 $('markName').value='';marks()
}
function toDataURL(blob){
 return new Promise((resolve,reject)=>{
  const r=new FileReader();
  r.onerror=()=>reject(Error('读取文件失败'));r.onload=()=>resolve(r.result);
  r.readAsDataURL(blob)
 })
}
async function pickPicture(file){
 if(!file)return;
 const rec=records[focusIndex],field=pictureKey;
 const store=$(field==='reference'?'refPick':'posterPick');
 store.disabled=true;$('apply').disabled=true;
 try{
  const mime=detectImage(new Uint8Array(await file.slice(0,14).arrayBuffer()));
  const data=await toDataURL(new Blob([file],{type:mime}));
  const img=new Image();img.src=data;await img.decode();
  rec[field]=data;
  if(field==='reference'){rec.panels=[];rec.sheets=[]}
  if(records[focusIndex]===rec)updatePictures()
 }catch(e){problem('图片无法读取，请选择 PNG、JPEG 或 WebP 图片。','参考与预览')}
 finally{store.disabled=false;$('apply').disabled=false}
}

function included(){
 return $('scope').value==='all'?cards:cards.filter(c=>c.id===$('scope').value)
}
function setEstimate(){
 const items=included();
 const hasRef=items.some(c=>c.reference);
 $('shareRefs').parentElement.hidden=!hasRef;
 $('sharePosters').parentElement.hidden=false;
 $('sharePosters').parentElement.querySelector('span').textContent=items.every(c=>c.poster)?'附上预览图':'附上预览图，缺图时自动截取正面';
 const size=items.reduce((n,c)=>n+4*Math.ceil(raw(c).byteLength/3)
   +($('shareRefs').checked?(c.reference?.length||0)+(c.sheets?.reduce((count,s)=>count+(s?.length||0),0)||0):0)
   +($('sharePosters').checked?(c.poster?.length||55000):0),$('lib').textContent.length+$('layout').textContent.length);
 $('estCount').textContent=items.length+' 件作品';$('estSize').textContent='约 '+(size/1e6).toFixed(1)+' MB · 离线 HTML'
}
function share(){
 pauseScene();$('shareName').value=config.title;
 $('scope').replaceChildren();node('option',$('scope'),'全部作品 · '+cards.length+' 件').value='all';
 for(const c of cards)node('option',$('scope'),c.id+'　'+c.name).value=c.id;
 $('scopeLabel').hidden=!many;
 $('scope').value=selected==='all'||!many?'all':selected;
 setEstimate();$('sharing').showModal();$('sharing').scrollTop=0
}
function downloadFile(blob,filename){
 const url=URL.createObjectURL(blob);
 const a=node('a',body);a.href=url;a.download=filename;a.hidden=true;
 a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),90000)
}
function escapeTitle(text){
 const span=document.createElement('span');span.textContent=text;return span.innerHTML
}
// Render only the selected mesh. The source page, overlay and other works stay out of preview data.
function frontPoster(item){
 const oldSize=renderer.getSize(new T.Vector2()),ratio=renderer.getPixelRatio(),visibleBefore=cards.map(c=>c.g.visible);
 const location=item.g.position.clone(),exposure=renderer.toneMappingExposure;
 const pairs=item.pairs.map(t=>t.ob.material);
 try{
  for(const c of cards)c.g.visible=c===item;
  item.g.position.set(0,0,0);
  for(const t of item.pairs){const m=t.pairs.map(a=>a.color);t.ob.material=t.array?m:m[0]}
  const camera=new T.OrthographicCamera(-.6,.6,.6,-.6,.01,100);
  const h=item.dim.y/2;
  camera.position.set(0,h+.42,8);camera.lookAt(0,h,0);
  renderer.setPixelRatio(1);renderer.setSize(900,900,false);
  renderer.toneMappingExposure=.99;renderer.shadowMap.needsUpdate=true;renderer.render(scene,camera);
  return renderer.domElement.toDataURL('image/webp',.91)
 }finally{
  item.g.position.copy(location);
  cards.forEach((c,i)=>c.g.visible=visibleBefore[i]);
  item.pairs.forEach((t,i)=>t.ob.material=pairs[i]);
  renderer.toneMappingExposure=exposure;renderer.setPixelRatio(ratio);renderer.setSize(oldSize.x,oldSize.y,true);
  renderer.shadowMap.needsUpdate=true;invalidate()
 }
}
async function exportPage(){
 const title=$('shareName').value.trim();
 if(!title){$('shareName').focus();return}
 const items=included();
 $('sharing').close();busy('正在生成展示页');await tick();
 try{
  const assets=items.map((c,i)=>{
   const row={id:numberTag(i+1),name:c.name,note:c.note,triangles:c.triangles,files:[],details:c.details,rotation:c.rotation,clip:c.clip||0};
   if($('shareRefs').checked&&c.reference){row.reference=c.reference;row.sheets=c.sheets;row.panels=c.panels}
   if($('sharePosters').checked)row.poster=c.poster||frontPoster(c);
   return row
  });
  const json=JSON.stringify({title,assets,links:$('shareLinks').checked,format:'Forma/1'}).replace(/</g,'\\u003c');
  const sections=JSON.parse($('layout').textContent),chunks=[];
  for(const value of sections){
   if(value==='{{TITLE}}')chunks.push(escapeTitle(title));
   else if(value==='{{SCENE}}')chunks.push(json);
   else if(value==='{{LIB}}')chunks.push($('lib').textContent);
   else if(value==='{{DATA}}'){
    for(const [i,c] of items.entries()){
     busy('正在封装 '+c.name+'　'+(i+1)+' / '+items.length);
     chunks.push('<script id="payload-'+numberTag(i+1)+'" type="application/octet-stream">');
     const bytes=raw(c),step=3*1024*1024;
     // Multiples of three keep Base64 alignment between chunks. No giant JS string required.
     for(let start=0;start<bytes.length;start+=step){
      const piece=bytes.subarray(start,start+step);
      if(piece.toBase64)chunks.push(new Blob([piece.toBase64()]));
      else{
       const data=await toDataURL(new Blob([piece]));
       chunks.push(new Blob([data.slice(data.indexOf(',')+1)]))
      }
     }
     chunks.push('</script>\n')
    }
   }else chunks.push(value)
  }
  const filename=(title.replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_').replace(/[. ]+$/,'')||'作品')+' - Forma.html';
  downloadFile(new Blob(chunks,{type:'text/html;charset=utf-8'}),filename);
  if(items.length===cards.length&&($('shareRefs').checked||!cards.some(c=>c.reference))&&($('sharePosters').checked||!cards.some(c=>c.poster)))dirty=false;
  flash('已生成独立网页 · 请查看浏览器下载')
 }catch(e){problem(e.message,'导出未完成')}
 finally{busy('')}
}
function enableStudio(){
 busy('');state.examples=String(demo);state.count=String(cards.length);
 $('intro').hidden=!demo;$('edit').onclick=manage;
 $('discard').onclick=()=>$('manager').close();$('apply').onclick=applyChanges;
 $('manager').addEventListener('close',()=>{if(!state.busy)records=[]});
 $('modelName').oninput=e=>{records[focusIndex].name=e.target.value;updateList()};
 $('notes').oninput=e=>records[focusIndex].note=e.target.value;
 $('up').onclick=()=>moveRow(-1);$('down').onclick=()=>moveRow(1);
 $('remove').onclick=()=>{if(records.length>1){records.splice(focusIndex,1);editItem(Math.min(focusIndex,records.length-1))}};
 $('orient').onchange=e=>records[focusIndex].rotation[1]=Number(e.target.value);
 $('upright').onchange=e=>records[focusIndex].rotation[0]=Number(e.target.value);
 $('motion').onchange=e=>records[focusIndex].clip=Number(e.target.value);
 $('mark').onclick=addMark;
 for(const key of ['ref','poster']){
  const field=key==='ref'?'reference':'poster';
  $(key+'Pick').onclick=()=>{pictureKey=field;$('imagePick').click()};
  $(key+'Clear').onclick=()=>{
   const r=records[focusIndex];delete r[field];
   if(field==='reference'){delete r.panels;delete r.sheets}
   updatePictures()
  }
 }
 $('imagePick').onchange=e=>{const file=e.target.files[0];e.target.value='';pickPicture(file)};
 $('publish').onclick=share;$('cancelShare').onclick=()=>$('sharing').close();$('save').onclick=exportPage;
 for(const id of ['scope','shareRefs','sharePosters'])$(id).onchange=setEstimate;
 $('add').onclick=()=>$('pick').click();
 $('pick').onchange=e=>{const files=Array.from(e.target.files);e.target.value='';addFiles(files)};
 $('dismiss').onclick=()=>$('notice').close();
 $('tips').onclick=()=>{pauseScene();$('guide').showModal();$('guide').scrollTop=0};
 $('guideImport').onclick=()=>{$('guide').close();$('pick').click()};
 $('helpButton').onclick=()=>{$('notice').close();$('tips').click()};
 window.addEventListener('dragover',e=>{
  if(!e.dataTransfer.types.includes('Files'))return;e.preventDefault();
  if(state.busy||document.querySelector('dialog[open]'))return;
  e.dataTransfer.dropEffect='copy';$('dropText').textContent=demo?'松开以替换示例':'松开以添加作品';$('dropZone').hidden=false
 });
 window.addEventListener('dragleave',e=>{if(!e.relatedTarget)$('dropZone').hidden=true});
 window.addEventListener('dragend',()=>$('dropZone').hidden=true);
 window.addEventListener('drop',e=>{e.preventDefault();$('dropZone').hidden=true;addFiles(e.dataTransfer.files)});
 window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue=true}})
}
