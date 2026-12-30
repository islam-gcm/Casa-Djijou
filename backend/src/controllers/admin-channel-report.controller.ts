import type { Request,Response } from "express";
import type { TrackihaOwnerPrincipal } from "../models/identity/trackiha-owner.model.js";
import {channelReportRange,type ChannelReportRepository} from "../models/channel-report-repository.model.js";
export const getAdminChannelReport=async(req:Request,res:Response):Promise<void>=>{
 const range=channelReportRange.safeParse(req.query);
 if(!range.success){res.status(400).json({error:{code:"INVALID_INPUT",message:"Valid UTC start and exclusive end required",details:[]},request_id:res.locals.requestId});return;}
 const repo=req.app.locals.adminChannelReportRepository as ChannelReportRepository|undefined;
 try{
  if(!repo)throw new Error();
  const data=await repo.read(res.locals.trackihaOwner as TrackihaOwnerPrincipal,range.data);
  res.json({data,request_id:res.locals.requestId});
 }catch{res.status(503).json({error:{code:"CHANNEL_REPORT_UNAVAILABLE",message:"Reviewed channel totals are unavailable",details:[]},request_id:res.locals.requestId});}
};
