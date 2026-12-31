import {siteTestReadOnly,hostedPublicPreview} from './pilot-mode';
import {useEffect,useState,type FormEvent} from 'react';
import {BarChart3,RefreshCw,ShoppingBag,Store,Globe,ArrowUpRight,AlertCircle} from 'lucide-react';
import {Link} from 'react-router-dom';
import {api} from '../../api/client';
import {useLocale} from '../../ui/preferences';
import {activityPercent,algeriaDate,reportCount,reportMoney,reportingRange} from './dashboard-utils';

type Channel={sale_count:string;return_receipt_count:string;net_merchandise_dzd:string;net_cogs_dzd:string;gross_profit_dzd:string;correction_count?:string;online_stock_loss_dzd?:string;profit_after_online_stock_loss_dzd?:string};
type ChannelReport={retail:Channel;online:Channel;combined:Channel;period:{from:string;to:string}};
type Activity={placedOrderCount:string;placedMerchandiseMinor:string;placedDiscountMinor:string;placedDeliveryFeeMinor:string;placedCodMinor:string;byStatus:{status:string;count:string}[]};
type Reports={loading:boolean;finance:ChannelReport|null;activity:Activity|null;financeError:boolean;activityError:boolean};

export function DashboardOverview({getToken}:{getToken:()=>Promise<string>}){
 const {locale,t}=useLocale();
 const dateToday=()=>algeriaDate(new Date());
 const [from,setFrom]=useState(()=>algeriaDate(new Date(Date.now()-29*86400000)));
 const [to,setTo]=useState(dateToday);
 const [applied,setApplied]=useState(()=>({from,to}));
 const [refresh,setRefresh]=useState(0);
 const [rangeError,setRangeError]=useState(false);
 const [reports,setReports]=useState<Reports>({loading:true,finance:null,activity:null,financeError:false,activityError:false});
 useEffect(()=>{
  let active=true;const ctrl=new AbortController();
  setReports({loading:true,finance:null,activity:null,financeError:false,activityError:false});
  const load=async()=>{try{
   const range=reportingRange(applied.from,applied.to);if(!range)throw new Error('invalid range');
   const token=await getToken();if(!active)return;
   const query=new URLSearchParams(range),init={headers:{Authorization:`Bearer ${token}`},signal:ctrl.signal};
   const [f,a]=await Promise.allSettled([hostedPublicPreview?Promise.reject(new Error('FINANCIAL_INTEGRATION_UNAVAILABLE')):api<ChannelReport>(`/admin/finance/channel-merchandise?${query}`,init),api<Activity>(`/admin/dashboard/order-activity?${query}`,init)]);
   if(active)setReports({loading:false,finance:f.status==='fulfilled'?f.value:null,activity:a.status==='fulfilled'?a.value:null,financeError:f.status==='rejected',activityError:a.status==='rejected'});
  }catch{if(active)setReports({loading:false,finance:null,activity:null,financeError:true,activityError:true});}};
  void load();return()=>{active=false;ctrl.abort();};
 },[getToken,applied,refresh]);
 const apply=(e:FormEvent)=>{e.preventDefault();if(!reportingRange(from,to)){setRangeError(true);return;}setRangeError(false);setApplied({from,to});};
 const preset=(days:number)=>{const end=dateToday(),start=algeriaDate(new Date(Date.now()-(days-1)*86400000));setFrom(start);setTo(end);setRangeError(false);setApplied({from:start,to:end});};
 const statusLabels:Record<string,string>={pending_confirmation:t('À confirmer','في انتظار التأكيد','Pending confirmation'),confirmed:t('Confirmées','مؤكدة','Confirmed'),refused:t('Refusées','مرفوضة','Refused'),preparing:t('En préparation','قيد التحضير','Preparing'),dispatched:t('Expédiées','تم الشحن','Dispatched'),delivered:t('Livrées','تم التسليم','Delivered'),canceled:t('Annulées','ملغاة','Cancelled'),delivery_failed:t('Échec de livraison','فشل التسليم','Delivery failed'),returned:t('Retournées','مرتجعة','Returned')};
 const c=reports.finance;
 const channels=[{label:t('Magasin','المتجر','Retail'),icon:Store,data:c?.retail},{label:t('En ligne','عبر الإنترنت','Online'),icon:Globe,data:c?.online},{label:t('Total marchandises','إجمالي البضائع','Combined merchandise'),icon:BarChart3,data:c?.combined}];
 const activity=reports.activity;
 const unavailable=t('Indisponible','غير متاح','Unavailable');
 return <section className="admin-content dashboard-overview">
  <div className="section-heading"><div><h2>{t('Performance commerciale','الأداء التجاري','Business performance')}</h2><p>{t('Ventes reconnues · Trackiha','المبيعات المعترف بها · Trackiha','Recognized sales · Trackiha')}</p></div><button type="button" onClick={()=>setRefresh(v=>v+1)} disabled={reports.loading} className="button secondary"><RefreshCw size={16}/>{t('Actualiser','تحديث','Refresh')}</button></div>
  <form onSubmit={apply} className="owner-date-filter"><div className="owner-date-presets"><button type="button" onClick={()=>preset(1)}>{t('Aujourd’hui','اليوم','Today')}</button><button type="button" onClick={()=>preset(7)}>{t('7 jours','7 أيام','7 days')}</button><button type="button" onClick={()=>preset(30)}>{t('30 jours','30 يوماً','30 days')}</button></div><label>{t('Du','من','From')}<input type="date" required value={from} onChange={e=>setFrom(e.target.value)}/></label><label>{t('Au','إلى','To')}<input type="date" required value={to} onChange={e=>setTo(e.target.value)}/></label><button className="button primary" type="submit" disabled={reports.loading}>{t('Appliquer','تطبيق','Apply')}</button></form>
  {rangeError&&<div className="state-box error" role="alert">{t('Période invalide (366 jours maximum).','فترة غير صالحة (366 يوماً كحد أقصى).','Invalid period (366 days maximum).')}</div>}
  <div className="admin-report-period">{applied.from} — {applied.to} · {t('Heure d’Alger','بتوقيت الجزائر','Algiers time')}</div>
  <div className="owner-metrics">{channels.map(({label,icon:Icon,data},i)=><article className={`owner-metric owner-metric-${i}`} key={label}><div className="owner-metric-head"><span>{label}</span><Icon size={20}/></div><strong>{reports.loading?'…':data?reportMoney(data.net_merchandise_dzd,locale):unavailable}</strong><dl><div><dt>{t('Bénéfice brut','الربح الإجمالي','Gross profit')}</dt><dd>{data?reportMoney(data.gross_profit_dzd,locale):'—'}</dd></div><div><dt>{t('Coût des marchandises','تكلفة البضائع','Cost of goods')}</dt><dd>{data?reportMoney(data.net_cogs_dzd,locale):'—'}</dd></div><div><dt>{t('Ventes / retours','المبيعات / المرتجعات','Sales / returns')}</dt><dd>{data?`${reportCount(data.sale_count,locale)} / ${reportCount(data.return_receipt_count,locale)}`:'—'}</dd></div>{data?.profit_after_online_stock_loss_dzd!==undefined&&<div><dt>{t('Profit après perte de stock','الربح بعد خسارة المخزون','Profit after stock loss')}</dt><dd>{reportMoney(data.profit_after_online_stock_loss_dzd,locale)}</dd></div>}{data?.correction_count!==undefined&&<div><dt>{t('Corrections','التصحيحات','Corrections')}</dt><dd>{reportCount(data.correction_count,locale)}</dd></div>}</dl></article>)}</div>
  {reports.financeError?<div className="owner-inline-state" role="alert"><AlertCircle size={17}/>{hostedPublicPreview?t('Rapports financiers indisponibles jusqu’à la validation de l’intégration.','التقارير المالية غير متاحة حتى اعتماد التكامل.','Financial reports are unavailable until integration is approved.'):siteTestReadOnly?t('Rapports financiers non disponibles dans ce test. Ils nécessitent les intégrations financières validées.','التقارير المالية غير متاحة في هذا الاختبار. تتطلب التكاملات المالية المعتمدة.','Financial reports are unavailable in this test; they require reviewed financial integrations.'):t('Rapports Trackiha momentanément indisponibles.','تقارير Trackiha غير متاحة مؤقتاً.','Trackiha reports temporarily unavailable.')}</div>:<p className="owner-muted-note">{t('Montants hors frais de livraison, affichés au centime de DA.','المبالغ دون رسوم التوصيل، معروضة بالسنتيم.','Amounts exclude delivery fees, displayed to the centime.')}</p>}
  <section className="owner-panel owner-activity"><div className="owner-panel-head"><div><h2>{t('Activité des commandes','نشاط الطلبات','Order activity')}</h2><p>{t('Commandes passées durant la période, statut actuel.','الطلبات المقدمة خلال الفترة، حسب حالتها الحالية.','Orders placed in the period, by current status.')}</p></div><Link to="/admin/orders" className="button secondary">{t('Commandes','الطلبات','Orders')}<ArrowUpRight size={16}/></Link></div>
   {reports.loading?<div className="state-box" role="status">{t('Chargement…','جارٍ التحميل…','Loading…')}</div>:reports.activityError||!activity?<div className="state-box" role="alert">{t('Activité indisponible.','النشاط غير متاح.','Order activity unavailable.')}</div>:<>
    <div className="owner-activity-stats"><article><ShoppingBag size={19}/><span>{t('Commandes','الطلبات','Orders')}</span><strong>{reportCount(activity.placedOrderCount,locale)}</strong></article><article><span>{t('Marchandises','البضائع','Merchandise')}</span><strong>{reportMoney(activity.placedMerchandiseMinor,locale,true)}</strong></article><article><span>{t('Remises','التخفيضات','Discounts')}</span><strong>{reportMoney(activity.placedDiscountMinor,locale,true)}</strong></article><article><span>{t('Livraison','التوصيل','Delivery')}</span><strong>{reportMoney(activity.placedDeliveryFeeMinor,locale,true)}</strong></article><article><span>{t('Total COD','إجمالي الدفع عند الاستلام','Total COD')}</span><strong>{reportMoney(activity.placedCodMinor,locale,true)}</strong></article></div>
    <div className="owner-status-bars">{activity.byStatus.filter(item=>/^\d+$/.test(item.count)&&BigInt(item.count)>0n).map(item=>{const portion=activityPercent(item.count,activity.placedOrderCount);return <div className="owner-status-row" key={item.status}><span>{statusLabels[item.status]??item.status}</span><div className="owner-status-track" aria-hidden="true"><i style={{width:`${portion??0}%`}}/></div><strong>{reportCount(item.count,locale)}</strong></div>;})}{activity.placedOrderCount==='0'&&<p>{t('Aucune commande sur cette période.','لا توجد طلبات خلال هذه الفترة.','No orders in this period.')}</p>}</div><p className="owner-muted-note">{t('Valeurs des commandes, pas du chiffre d’affaires reconnu.','قيم الطلبات وليست إيرادات معترف بها.','Order values, not recognized revenue.')}</p>
   </>}
  </section>
 </section>;
}
