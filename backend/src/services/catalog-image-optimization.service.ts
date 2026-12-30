import {inflate,deflate} from "node:zlib";
import {promisify} from "node:util";
import type {CatalogImageMime} from "../models/catalog/imagekit.model.js";
import {maxCatalogImageBytes} from "../models/catalog/imagekit.model.js";

const signature=Buffer.from([137,80,78,71,13,10,26,10]);
const inflateAsync=promisify(inflate),deflateAsync=promisify(deflate);
const maxInflatedBytes=16*1024*1024;
const crcTable=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=(c&1)?(c>>>1)^0xedb88320:c>>>1;return c>>>0;});
const crc32=(data:Buffer)=>{let c=0xffffffff;for(const byte of data)c=(c>>>8)^crcTable[(c^byte)&255]!;return (c^0xffffffff)>>>0;};
const chunk=(type:string,body:Buffer)=>{const out=Buffer.allocUnsafe(body.length+12);out.writeUInt32BE(body.length,0);out.write(type,4,4,"ascii");body.copy(out,8);out.writeUInt32BE(crc32(out.subarray(4,body.length+8)),body.length+8);return out;};

/** Only replace PNG IDAT's lossless DEFLATE representation. Exact filtered
 * scanline bytes, dimensions, alpha, ICC, palette, orientation and all other
 * chunks remain unchanged. No resize, quality change or format conversion.
 * JPEG/WebP and unsupported/malformed/large PNGs are kept byte-for-byte.
 * The caller's existing MIME/size and independent provider checks still apply.
 */
export async function optimizeCatalogImageLosslessly(mime:CatalogImageMime,original:Buffer):Promise<Buffer>{
 if(mime!=="image/png"||original.length<45||original.length>maxCatalogImageBytes||!original.subarray(0,8).equals(signature))return original;
 try{
  const idat:Buffer[]=[];let offset=8,first=-1,last=-1,ended=false,seenHeader=false,closedData=false,count=0;
  while(offset<original.length){
   if(++count>4096||original.length-offset<12)return original;
   const length=original.readUInt32BE(offset),end=offset+12+length;if(end>original.length)return original;
   const type=original.toString("ascii",offset+4,offset+8);
   if(!/^[A-Za-z]{4}$/.test(type)||crc32(original.subarray(offset+4,end-4))!==original.readUInt32BE(end-4))return original;
   if(!seenHeader){if(type!=="IHDR"||length!==13)return original;seenHeader=true;}
   else if(type==="IHDR")return original;
   // Animated PNGs remain entirely unmodified.
   if(["acTL","fcTL","fdAT"].includes(type))return original;
   if(type==="IDAT"){
    if(closedData)return original;
    if(first===-1)first=offset;
    last=end;idat.push(original.subarray(offset+8,end-4));
   }else if(first!==-1)closedData=true;
   if(type==="IEND"){if(length!==0||end!==original.length)return original;ended=true;break;}
   offset=end;
  }
  if(!ended||first<0||last<0||!idat.length)return original;
  const compressed=Buffer.concat(idat);
  if(compressed.length===0)return original;
  // Limit decompression, use asynchronous zlib to avoid blocking HTTP requests.
  const {buffer:raw,engine}=await inflateAsync(compressed,{maxOutputLength:maxInflatedBytes,info:true}) as unknown as {buffer:Buffer;engine:{bytesWritten:number}};
  if(!Buffer.isBuffer(raw)||engine.bytesWritten!==compressed.length||raw.length===0)return original;
  const reduced=await deflateAsync(raw,{level:9});
  const replacement=chunk("IDAT",reduced);
  if(replacement.length>=last-first)return original;
  return Buffer.concat([original.subarray(0,first),replacement,original.subarray(last)]);
 }catch{return original;}
}
