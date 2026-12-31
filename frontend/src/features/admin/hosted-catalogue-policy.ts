/** Pure UI/build policy. The API remains the authority for store and owner scope. */
export const hostedClientCatalogueMarker = 'client-catalogue';
export const hostedPublicPreviewMarker = 'public-preview';

export function validateHostedCatalogueBuild(env:Record<string,string|undefined>,command:string):void {
  for(const key of ['VITE_HOSTED_SITE_TEST_READ_ONLY','VITE_HOSTED_CLIENT_CATALOGUE','VITE_HOSTED_PUBLIC_PREVIEW']){
    const value=env[key];
    if(value!==undefined&&value!==''&&value!=='true'&&value!=='false'){
      throw Error('Hosted catalogue flags must be true or false.');
    }
  }
  const siteTest=env.VITE_HOSTED_SITE_TEST_READ_ONLY==='true';
  const client=env.VITE_HOSTED_CLIENT_CATALOGUE==='true';
  const preview=env.VITE_HOSTED_PUBLIC_PREVIEW==='true';
  if(Number(siteTest)+Number(client)+Number(preview)>1)throw Error('Hosted modes are mutually exclusive.');
  if((client||preview)&&command!=='build')throw Error('Hosted client modes cannot run on the development server.');
  if(command==='build'&&(siteTest||client||preview)&&(
    env.VITE_TRACKIHA_SUPABASE_URL!=='https://livbacvtwuppqsqeqlni.supabase.co'||
    !/^sb_publishable_[A-Za-z0-9_-]{16,128}$/.test(env.VITE_TRACKIHA_SUPABASE_ANON_KEY??''))){
    throw Error('Hosted catalogue requires the reviewed project URL and public publishable key, never a privileged key.');
  }
}

/** A restricted client-catalogue API must never be mistaken for a full/live API, or a Site Test API. */
export function matchesHostedCatalogueSession(clientCatalogue:boolean,marker:unknown,publicPreview=false):boolean {
  if(clientCatalogue&&publicPreview)return false;
  return publicPreview?marker===hostedPublicPreviewMarker:clientCatalogue?marker===hostedClientCatalogueMarker:marker===undefined;
}

export function hostedCatalogueAdminSectionAllowed(section:string,siteTest:boolean,clientCatalogue:boolean):boolean {
  if(siteTest&&clientCatalogue)return false;
  if(!(siteTest||clientCatalogue))return true;
  return ['dashboard','catalogue','source','categories'].includes(section)||(clientCatalogue&&section==='promotions');
}

/** The preview has normal navigation but no operational mutation surfaces. */
export const publicPreviewAdminSectionUnavailable=(section:string)=>['delivery','returns','cancellations','finance'].includes(section);
