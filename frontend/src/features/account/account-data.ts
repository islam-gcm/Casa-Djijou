import type { Locale } from '../../api/types';

export function validNewCustomerPassword(value:string):boolean {
  const normalized=value.normalize('NFC');
  return [...normalized].length>=8 && /[A-Z]/.test(normalized) && /[0-9]/.test(normalized) && new TextEncoder().encode(value).length<=1024 && new TextEncoder().encode(normalized).length<=1024;
}

export function parseEmailChangeFragment(fragment:string):{requestId:string;token:string}|null {
  const query=new URLSearchParams(fragment.startsWith('#')?fragment.slice(1):fragment);
  const requestId=query.get('request_id'),token=query.get('token');
  if(query.getAll('request_id').length!==1||query.getAll('token').length!==1||
    !requestId||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId)||
    !token||!/^[A-Za-z0-9_-]{43}$/.test(token))return null;
  return {requestId,token};
}

export const profileUpdateBody=(name:string,phone:string,locale:Locale)=>({
  name:name.trim()||null,
  phone:phone.trim()||null,
  locale,
});

export type AddressFields={nickname:string|null;recipient_name:string;phone:string;street_address:string;dataset_version_id:string;wilaya_id:string;commune_id:string};
/** Keep the server-issued active dataset identifiers attached to edits. Carrier codes are not UUID substitutes. */
export const addressUpdateBody=(address:AddressFields)=>({
  nickname:address.nickname?.trim()||null,
  recipientName:address.recipient_name.trim(),
  phone:address.phone.trim(),
  streetAddress:address.street_address.trim(),
  datasetVersionId:address.dataset_version_id,
  wilayaId:address.wilaya_id,
  communeId:address.commune_id,
});
