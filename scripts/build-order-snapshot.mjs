import { build } from 'vite';
import path from 'node:path';
await build({configFile:false,publicDir:false,resolve:{alias:{'@':path.resolve('src')}},build:{outDir:'supabase/functions/_shared',emptyOutDir:false,minify:false,lib:{entry:'scripts/order-snapshot-entry.ts',formats:['es'],fileName:()=> 'order-snapshot.generated.js'}}});
