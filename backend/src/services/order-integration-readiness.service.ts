import type { QueryExecutor } from "../models/catalog/trackiha-source.model.js";
/** Do not infer readiness from credentials or from existence of commerce.orders.
 * A dedicated-role DB must explicitly report all reviewed gates and guard
 * triggers active. Any missing migration or database failure closes checkout. */
export const createOrderIntegrationReadiness=(db:QueryExecutor,storeId:string)=>async():Promise<boolean>=>{
  try{
    const {rows}=await db.query<{ready:unknown}>("SELECT commerce.checkout_integration_ready($1::uuid) AS ready",[storeId]);
    return rows.length===1&&rows[0]?.ready===true;
  }catch{return false;}
};
