import type {Locale} from '../../api/types';

const dateParts=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Algiers',year:'numeric',month:'2-digit',day:'2-digit'});
export function algeriaDate(date:Date):string {
  const parts=Object.fromEntries(dateParts.formatToParts(date).map(part=>[part.type,part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
function dateMillis(value:string):number|null {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
  const stamp=Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(stamp)&&new Date(stamp).toISOString().slice(0,10)===value?stamp:null;
}
// The selected dates are inclusive calendar days in Algeria (UTC+01:00).
// Server contract is UTC start, exclusive end, maximum 366 days.
export function reportingRange(from:string,to:string):{from:string;to:string}|null {
  const start=dateMillis(from),end=dateMillis(to);
  if(start===null||end===null||end<start||end-start>=366*86400000)return null;
  return {from:new Date(start-3600000).toISOString(),to:new Date(end+86400000-3600000).toISOString()};
}
export function reportMoney(value:string|number|undefined,locale:Locale,minorUnits=false):string {
  if(value===undefined||value===null)return '—';
  const raw=String(value);
  if(!(minorUnits?/^-?\d+$/:/^-?\d+(?:\.\d+)?$/).test(raw))return '—';
  const [whole,fraction='']=raw.replace(/^-/,'').split('.');
  // Keep arbitrary precision; report values above centime precision are rounded for display only.
  const amount=minorUnits?BigInt(whole):BigInt(whole)*100n+BigInt(fraction.padEnd(2,'0').slice(0,2))+(Number(fraction[2]??'0')>=5?1n:0n);
  const language=locale==='ar'?'ar-DZ':locale==='fr'?'fr-DZ':'en-DZ';
  const wholeFormat=new Intl.NumberFormat(language,{maximumFractionDigits:0});
  const divider=new Intl.NumberFormat(language).formatToParts(.1).find(part=>part.type==='decimal')?.value??'.';
  const remainder=amount%100n;
  const fractionText=new Intl.NumberFormat(language,{minimumIntegerDigits:2,useGrouping:false,maximumFractionDigits:0}).format(remainder);
  return `${raw.startsWith('-')&&amount?'−':''}${wholeFormat.format(amount/100n)}${remainder?divider+fractionText:''} DA`;
}
export function reportCount(value:string,locale:Locale):string {
  return /^\d+$/.test(value)?new Intl.NumberFormat(locale==='ar'?'ar-DZ':locale==='fr'?'fr-DZ':'en-DZ').format(BigInt(value)):'—';
}
export function activityPercent(count:string,total:string):number|null {
  if(!/^\d+$/.test(count)||!/^\d+$/.test(total))return null;
  const numerator=BigInt(count),denominator=BigInt(total);
  if(denominator===0n||numerator>denominator)return null;
  return Number(numerator*1000n/denominator)/10;
}

/** Display exact quantities, without unnecessary trailing decimal zeros. */
export function reportQuantity(value:unknown,locale:Locale):string {
 if(typeof value!=='string'||!/^\d{1,30}(?:\.\d{1,3})?$/.test(value))return '-';
 const [whole,fraction='']=value.split('.');
 const lang=locale==='ar'?'ar-DZ':locale==='fr'?'fr-DZ':'en-DZ';
 const format=new Intl.NumberFormat(lang,{maximumFractionDigits:0});
 const trimmed=fraction.replace(/0+$/,'');
 const divider=new Intl.NumberFormat(lang).formatToParts(1.1).find(part=>part.type==='decimal')?.value??'.';
 return format.format(BigInt(whole))+(trimmed?divider+Array.from(trimmed).map(d=>new Intl.NumberFormat(lang,{useGrouping:false}).format(Number(d))).join(''):'');
}
