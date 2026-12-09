// esbuild is an optional development dependency. Install it with npm install --save-dev esbuild.
import {build} from 'esbuild';
await build({entryPoints:['dist/photo-story.mjs'],bundle:true,minify:true,format:'esm',target:'es2022',legalComments:'eof',outfile:'dist/photo-story.v11.mjs'});
