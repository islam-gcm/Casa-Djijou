import type {AppConfig} from "../config.js";
import type {TrackihaOwnerAuthenticator} from "../models/identity/trackiha-owner.model.js";
import {isLoopbackPeer} from "../middleware/demo-local.middleware.js";

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const allowedFlags=new Set(["COMMERCE_CATALOG_ENABLED","COMMERCE_CATALOG_DISCOVERY_ENABLED","COMMERCE_DASHBOARD_ENABLED","COMMERCE_REPORT_PRELAUNCH_ENABLED"]);
export type ClientDemoPolicy=Readonly<{storeId:string;ownerId:string;reports:boolean;sourceOnly?:true}>;

/** Separate approved private preview; never silently repoint the Site Test runner.
 * The normal production path is unaffected when the new flag is false. */
export const readClientDemoPolicy=(env:NodeJS.ProcessEnv,config:AppConfig):ClientDemoPolicy|undefined=>{
 const enabled=env.COMMERCE_CLIENT_DEMO_READ_ONLY;
 if(enabled===undefined||enabled===""||enabled==="false")return undefined;
 if(enabled!=="true")throw new Error("Invalid private client demonstration switch");
 const store=env.TRACKIHA_STORE_ID?.toLowerCase(),approvedStore=env.COMMERCE_DEMO_STORE_ID?.toLowerCase(),owner=env.COMMERCE_DEMO_OWNER_ID?.toLowerCase();
 if(config.nodeEnv!=="development"||!isLoopbackPeer(config.host)||!store||!uuid.test(store)||store!==approvedStore||!owner||!uuid.test(owner))
  throw new Error("Private demonstration requires loopback development and explicitly reviewed store and owner IDs");
 if(env.COMMERCE_CATALOG_ENABLED!=="true")throw new Error("Private demonstration requires catalogue reads");
 for(const [key,value] of Object.entries(env))if(/^COMMERCE_.*_ENABLED$/.test(key)&&value!==undefined&&value!==""&&value!=="false"&&(value!=="true"||!allowedFlags.has(key)))
  throw new Error("Private demonstration requires all non-read commerce switches disabled");
 if(env.COMMERCE_REPORT_PRELAUNCH_ENABLED==="true"&&env.COMMERCE_DASHBOARD_ENABLED!=="true")throw new Error("Private demonstration report requires reviewed dashboard capability");
 const sourceOnly=env.COMMERCE_CLIENT_DEMO_SOURCE_ONLY;
 if(sourceOnly!==undefined&&sourceOnly!==""&&sourceOnly!=="true"&&sourceOnly!=="false")throw new Error("Invalid private source-only demonstration switch");
 if(sourceOnly==="true"&&(env.COMMERCE_DASHBOARD_ENABLED==="true"||env.COMMERCE_REPORT_PRELAUNCH_ENABLED==="true"||env.COMMERCE_CATALOG_DISCOVERY_ENABLED!=="true"))throw new Error("Source-only demonstration requires catalogue discovery and no financial/dashboard access");
 return Object.freeze({storeId:store,ownerId:owner,reports:env.COMMERCE_REPORT_PRELAUNCH_ENABLED==="true",...(sourceOnly==="true"?{sourceOnly:true as const}:{})});
};

export const restrictDemoOwner=(authenticate:TrackihaOwnerAuthenticator,policy:ClientDemoPolicy):TrackihaOwnerAuthenticator=>async token=>{
 const result=await authenticate(token);
 if(result.status!=="authorized")return result;
 return result.principal.role==="owner"&&result.principal.storeId.toLowerCase()===policy.storeId&&result.principal.userId.toLowerCase()===policy.ownerId?result:{status:"forbidden"};
};
