/** Public, client-approved business contact; this is not a provider credential. */
export const BUSINESS_WHATSAPP = '213553652381';
export function whatsappNumber(configured?: string): string {
  const digits = configured?.trim().replace(/^\+/, '').replace(/[\s()-]/g, '');
  return digits && /^[1-9]\d{7,14}$/.test(digits) ? digits : BUSINESS_WHATSAPP;
}
export function whatsappContact(configured?: string): string {
  return `https://wa.me/${whatsappNumber(configured)}`;
}
/** Optional official profile links; absent or invalid configuration stays hidden. */
export function socialProfile(provider:'instagram'|'tiktok',configured?:string):string|null {
  if(!configured?.trim())return null;
  try{
    const url=new URL(configured.trim());
    const host=url.hostname.toLowerCase();
    if(url.protocol!=='https:'||url.username||url.password||url.port)return null;
    const valid=provider==='instagram'
      ? ['instagram.com','www.instagram.com'].includes(host)&&/^\/[A-Za-z0-9._]+\/?$/.test(url.pathname)&&!/^\/(p|reel|stories|explore|accounts)\/?$/i.test(url.pathname)
      : ['tiktok.com','www.tiktok.com'].includes(host)&&/^\/@[A-Za-z0-9._]+\/?$/.test(url.pathname);
    if(!valid)return null;
    url.search='';url.hash='';
    return url.href;
  }catch{return null;}
}
