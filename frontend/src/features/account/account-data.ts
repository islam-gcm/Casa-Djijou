import type { Locale } from '../../api/types';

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
