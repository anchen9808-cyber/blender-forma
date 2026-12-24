/* Only for upgrading libraries. The prebuilt runtime is available offline. */
const fs = require('node:fs'), path = require('node:path');
const esbuild = require('esbuild');
const output = path.resolve(process.argv[2] || 'runtime.js');
const src = __dirname;
const threeDir = path.dirname(path.dirname(require.resolve('three')));
const source = [
 "import * as T from 'three';",
 "import {OrbitControls} from 'three/addons/controls/OrbitControls.js';",
 "import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';",
 "import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';",
 "import {MeshoptDecoder as decoder} from 'meshoptimizer';",
 "import {OBJLoader} from 'three/addons/loaders/OBJLoader.js';",
 "import {MTLLoader} from 'three/addons/loaders/MTLLoader.js';",
 "import {STLLoader} from 'three/addons/loaders/STLLoader.js';",
 "import {FBXLoader} from 'three/addons/loaders/FBXLoader.js';",
 "import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js';",
 "import {DRACOLoader} from 'three/addons/loaders/DRACOLoader.js';",
 "window.FormaRuntime={T, OrbitControls, GLTFLoader, RoomEnvironment, decoder, DRACOLoader, OBJLoader, MTLLoader, STLLoader, FBXLoader, GLTFExporter};"
].join('\n');
const runtime=esbuild.buildSync({
  stdin:{contents:source,sourcefile:'runtime-entry.js',resolveDir:path.join(threeDir,'..','..')},
  bundle:true,write:false,format:'iife',target:'es2022',platform:'browser',minify:true,legalComments:'inline'
}).outputFiles[0].text;
const licenses=['three.txt','meshoptimizer.txt','manrope.txt','fflate.txt','Apache-2.0.txt'].map(x=>fs.readFileSync(path.join(src,x),'utf8')).join('\n');
const base=path.join(threeDir,'examples','jsm','libs','draco','gltf');
const data={};
for(const file of ['draco_decoder.wasm','draco_wasm_wrapper.js'])data[file]=fs.readFileSync(path.join(base,file)).toString('base64');
const code=runtime+'\nwindow.FormaRuntime.dracoAssets='+JSON.stringify(data)+';\n';
const out='/*!\n'+licenses+'\n*/\n'+code.replace(/<\/script/gi,'<\\/script');
fs.writeFileSync(output,out);
console.log('Created',output,Buffer.byteLength(out));