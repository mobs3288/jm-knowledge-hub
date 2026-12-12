import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {prepare} from './transform.mjs';
const dir=fileURLToPath(new URL('.',import.meta.url));
const root=process.argv[2];
fs.cpSync(dir+'/branding',root+'/assets',{recursive:true});
fs.copyFileSync(dir+'/jetro-mobile.js',root+'/jetro-mobile.js');
prepare(root,false,'https://jetro.site/');
