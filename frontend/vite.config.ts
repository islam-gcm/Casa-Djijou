import {defineConfig,loadEnv,type Plugin} from 'vite';
import react from '@vitejs/plugin-react';
import {allowedPilotRequest} from './scripts/site-test-readonly-policy.mjs';
import {allowedRollbackRequest} from './scripts/site-test-rollback.mjs';
import {clientDemoResponse} from './scripts/client-demo-catalogue.mjs';
import {validateHostedCatalogueBuild} from './src/features/admin/hosted-catalogue-policy.ts';

function siteTestReadOnly(rollbackChecks:boolean):Plugin {
  return {
    name:'casa-site-test-read-only',
    configureServer(server) {
      server.middlewares.use((req,res,next)=>{
        const request=req as typeof req & {url?:string;method?:string};
        const path=request.url?.split('?')[0]??'';
        if((path.startsWith('/api/')||path.startsWith('/marketing/'))&&!allowedPilotRequest(request.method,request.url)&&!(rollbackChecks&&allowedRollbackRequest(request.method,request.url))){
          res.statusCode=403;res.setHeader('Content-Type','application/json');
          res.setHeader('Cache-Control','no-store');
          res.end(JSON.stringify({error:{code:'SITE_TEST_READ_ONLY',message:'Site Test permits approved read requests only.'}}));
          return;
        }
        next();
      });
    }
  };
}

function privateClientDemo():Plugin {
  return {name:'casa-private-client-demo',configureServer(server){
    server.middlewares.use((req,res,next)=>{
      const request=req as typeof req & {url?:string;method?:string};
      const path=request.url?.split('?')[0]??'';
      if(!path.startsWith('/api/')&&!path.startsWith('/marketing/'))return next();
      const answer=clientDemoResponse(request.method,request.url);
      if(answer===null)return next();
      res.statusCode=answer.status;res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');res.end(JSON.stringify(answer.body));
    });
  }};
}
export default defineConfig(({mode,command})=>{
  const env=loadEnv(mode,'.','VITE_');
  const clientDemo=mode==='client-demo';
  if(clientDemo&&command!=='serve')throw Error('Private client demonstration cannot be built or deployed.');
  validateHostedCatalogueBuild(env,command);
  if(mode==='site-rollback'&&env.VITE_SITE_TEST_READ_ONLY!=='true')throw Error('Site Test read-only configuration is required.');
  return {
    plugins:[react(),{name:'casa-seo-build-marker',transformIndexHtml(html){const enabled=command==='build'&&env.VITE_HOSTED_PUBLIC_PREVIEW==='true'&&env.VITE_HOSTED_CLIENT_CATALOGUE!=='true'&&env.VITE_HOSTED_SITE_TEST_READ_ONLY!=='true';return html.replace('name="casa-public-preview-build" content="false"',`name="casa-public-preview-build" content="${enabled?'true':'false'}"`);}},...(clientDemo?[privateClientDemo()]:env.VITE_SITE_TEST_READ_ONLY==='true'?[siteTestReadOnly(mode==='site-rollback')]:[])],
    resolve:{dedupe:['react','react-dom']},
    optimizeDeps:{include:['react','react-dom','react-dom/client','react-router-dom','@supabase/supabase-js']},
    server:{
      host:'127.0.0.1',port:clientDemo?5175:5174,strictPort:true,
      proxy:{'/api':{target:clientDemo?'http://127.0.0.1:3010':'http://127.0.0.1:3000',changeOrigin:false},'/marketing/unsubscribe':{target:clientDemo?'http://127.0.0.1:3010':'http://127.0.0.1:3000',changeOrigin:false}}
    }
  };
});
