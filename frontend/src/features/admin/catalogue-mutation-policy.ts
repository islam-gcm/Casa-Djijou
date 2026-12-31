import {ApiError} from '../../api/client';

/** A gateway/transport failure can happen after a write commits. Reload,
 * never automatically retry a catalogue mutation whose result is uncertain. */
export function catalogueMutationUncertain(error:unknown):boolean {
  return error instanceof ApiError&&(error.code==='CATALOG_COMMIT_UNCERTAIN'||error.code==='NETWORK_UNAVAILABLE'||error.code==='INVALID_RESPONSE'||error.status>=500);
}

export function catalogueReconciliationMessage(t:(fr:string,ar:string,en:string)=>string):string {
  return t('Résultat non confirmé. Rechargez et vérifiez les données actuelles avant toute nouvelle tentative.','النتيجة غير مؤكدة. أعد تحميل البيانات الحالية وتحقق منها قبل أي محاولة جديدة.','Result not confirmed. Reload and verify the current records before attempting again.');
}

export class CatalogueUploadUncertain extends ApiError {
  constructor(public readonly uploadPath?:string){
    super(503,'UPLOAD_UNCERTAIN');
    this.name='CatalogueUploadUncertain';
  }
}

const uploadPathPattern=/^\/casa-djijou\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/catalog\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(jpg|png|webp)$/;

export function readCatalogueUploadResponse(status:number,raw:unknown):{fileId:string;url:string}{
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new CatalogueUploadUncertain();
  const env=raw as {data?:unknown;error?:{code?:unknown;details?:unknown}};
  if(env.error?.code==='UPLOAD_UNCERTAIN'){
    const details=Array.isArray(env.error.details)?env.error.details:[];
    const candidate=details[0]?.uploadPath;
    throw new CatalogueUploadUncertain(typeof candidate==='string'&&uploadPathPattern.test(candidate)?candidate:undefined);
  }
  if(status<200||status>=300||env.error){
    if(status>=500&&env.error?.code!=='IMAGEKIT_UNAVAILABLE')throw new CatalogueUploadUncertain();
    throw new ApiError(status,typeof env.error?.code==='string'?env.error.code:'UPLOAD_FAILED');
  }
  if(!env.data||typeof env.data!=='object'||Array.isArray(env.data))throw new CatalogueUploadUncertain();
  const asset=env.data as {fileId?:unknown;url?:unknown};
  if(typeof asset.fileId!=='string'||asset.fileId.length<1||typeof asset.url!=='string'||!asset.url.startsWith('https://'))throw new CatalogueUploadUncertain();
  return {fileId:asset.fileId,url:asset.url};
}
