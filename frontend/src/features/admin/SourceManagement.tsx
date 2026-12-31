import {siteTestReadOnly} from './pilot-mode';
import {catalogueMutationUncertain,catalogueReconciliationMessage} from './catalogue-mutation-policy';
import {reportQuantity} from './dashboard-utils';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {PackageSearch,Search,RefreshCw,Plus,AlertCircle} from 'lucide-react';
import {Link} from 'react-router-dom';
import {useLocale} from '../../ui/preferences';
import {reportMoney} from './dashboard-utils';
import {saveCatalogueVisibility} from './visibility';

import {sourceImportable,sourcePageFromEnvelope,sourceQueryPath,type SourceRow,type SourcePage as Page,type SourceStatus,type SourceQuery as SearchQuery} from './source-management-utils';

const initial:SearchQuery={barcode:'',match:'prefix',status:'all',offset:0};
async function readSource(getToken:()=>Promise<string>,query:SearchQuery,signal:AbortSignal){
 const token=await getToken();
 const response=await fetch(sourceQueryPath(query),{headers:{Accept:'application/json',Authorization:`Bearer ${token}`},credentials:'same-origin',cache:'no-store',signal});
 return sourcePageFromEnvelope(await response.json(),response.status);
}
export function SourceManagement({getToken}:{getToken:()=>Promise<string>}){
 const {locale,t}=useLocale();const [draft,setDraft]=useState(initial);const [query,setQuery]=useState(initial);const [revision,setRevision]=useState(0);
 const [rows,setRows]=useState<SourceRow[]>([]),[page,setPage]=useState<Page|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState(false),[action,setAction]=useState<string|null>(null),[notice,setNotice]=useState('');
 const mutationLock=useRef(false);const mounted=useRef(false);useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useEffect(()=>{let active=true;const ctrl=new AbortController();setLoading(true);setError(false);setRows([]);setPage(null);readSource(getToken,query,ctrl.signal).then(result=>{if(active){setRows(result.rows);setPage(result.page);}}).catch(()=>{if(active)setError(true);}).finally(()=>{if(active)setLoading(false);});return()=>{active=false;ctrl.abort();};},[getToken,query,revision]);
 const update=(e:FormEvent)=>{e.preventDefault();if(draft.match==='exact'&&!draft.barcode.trim())return;setNotice('');setQuery({...draft,barcode:draft.barcode.trim(),offset:0});};
 const changeExclusion=async(row:SourceRow)=>{
  if(siteTestReadOnly||action||mutationLock.current||typeof row.excluded!=='boolean'||!row.sourceProductId||(!row.excluded&&row.mappedVariantId))return;
  const excluded=!row.excluded;
  if(!window.confirm(excluded?t(`Exclure « ${row.name} » des suggestions du site ?`,`استبعاد « ${row.name} » من اقتراحات الموقع؟`,`Exclude “${row.name}” from website suggestions?`):t(`Rétablir « ${row.name} » ?`,`استعادة « ${row.name} »؟`,`Restore “${row.name}”?`)))return;
  mutationLock.current=true;setAction(row.sourceProductId);setNotice('');
  try{await saveCatalogueVisibility(fetch,await getToken(),'source',row.sourceProductId,!excluded);if(mounted.current){setNotice(t('Préférence mise à jour.','تم تحديث التفضيل.','Preference updated.'));setRevision(v=>v+1);}}
  catch(e){if(mounted.current){setRows([]);setPage(null);setLoading(true);setNotice(catalogueMutationUncertain(e)?catalogueReconciliationMessage(t):t('Modification non confirmée. Actualisez avant de réessayer.','لم يتم تأكيد التعديل. حدّث قبل إعادة المحاولة.','Change not confirmed. Refresh before retrying.'));setRevision(v=>v+1);}}
  finally{mutationLock.current=false;if(mounted.current)setAction(null);}
 };
 const labels:Record<SourceStatus,string>={all:t('Tous','الكل','All'),mapped:t('Associés','مرتبطة','Mapped'),unmapped:t('Non associés','غير مرتبطة','Unmapped'),available:t('En stock','متوفر','In stock'),out_of_stock:t('Épuisés','نفد المخزون','Out of stock'),unavailable:t('Stock indisponible','المخزون غير متاح','Stock unavailable'),excluded:t('Exclus','مستبعدة','Excluded'),inactive:t('Inactifs','غير نشطة','Inactive'),archived:t('Archivés','مؤرشفة','Archived')};
 return <section className="admin-content owner-source"><div className="section-heading"><div><h2>{t('Produits Trackiha','منتجات Trackiha','Trackiha products')}</h2><p>{t('Les prix et le stock restent gérés dans Trackiha.','تبقى الأسعار والمخزون تحت إدارة Trackiha.','Prices and stock are managed in Trackiha.')}</p></div><button type="button" className="button secondary" disabled={loading||!!action} onClick={()=>setRevision(v=>v+1)}><RefreshCw size={16}/>{t('Actualiser','تحديث','Refresh')}</button></div>
  <form className="owner-source-filter" onSubmit={update}><label>{t('Code-barres','الباركود','Barcode')}<input type="text" value={draft.barcode} maxLength={48} placeholder={t('Rechercher par code-barres','البحث بالباركود','Search by barcode')} onChange={e=>setDraft({...draft,barcode:e.target.value})}/></label><label>{t('Correspondance','نوع البحث','Match')}<select value={draft.match} onChange={e=>setDraft({...draft,match:e.target.value as SearchQuery['match']})}><option value="prefix">{t('Préfixe','بادئة','Prefix')}</option><option value="exact">{t('Exacte','مطابقة تامة','Exact')}</option></select></label><label>{t('État','الحالة','Status')}<select value={draft.status} onChange={e=>setDraft({...draft,status:e.target.value as SourceStatus})}>{Object.entries(labels).map(([value,label])=><option value={value} key={value}>{label}</option>)}</select></label><button type="submit" className="button primary" disabled={loading||!!action||(draft.match==='exact'&&!draft.barcode.trim())}><Search size={16}/>{t('Rechercher','بحث','Search')}</button></form>
  {notice&&<div className="owner-inline-state" role="status">{notice}</div>}
  {loading?<div className="state-box" role="status">{t('Chargement…','جارٍ التحميل…','Loading…')}</div>:error?<div className="state-box error" role="alert"><AlertCircle size={18}/>{t('Catalogue source indisponible.','كتالوج المصدر غير متاح.','Source catalogue unavailable.')}<button type="button" className="button secondary" onClick={()=>setRevision(v=>v+1)}>{t('Réessayer','إعادة المحاولة','Retry')}</button></div>:<div className="owner-panel"><div className="table-wrap"><table className="admin-catalog-table"><thead><tr><th>{t('Produit','المنتج','Product')}</th><th>{t('Code-barres','الباركود','Barcode')}</th><th>{t('Prix de base','السعر الأساسي','Base price')}</th><th>{t('Stock disponible','المخزون المتاح','Available stock')}</th><th>{t('Catalogue du site','كتالوج الموقع','Website catalogue')}</th><th>{t('Actions','الإجراءات','Actions')}</th></tr></thead><tbody>{rows.map(row=>{
   const mapped=Boolean(row.mappedVariantId),known=typeof row.excluded==='boolean',excluded=row.excluded===true,stockKnown=row.availability?.status==='available',available=stockKnown&&row.availability?.inStock===true;
   const canImport=!siteTestReadOnly&&sourceImportable(row,query.status);
   return <tr key={row.sourceProductId}><td><b>{row.name}</b>{(query.status==='inactive'||query.status==='archived')&&<small>{labels[query.status]}</small>}</td><td className="barcode" dir="ltr">{row.barcode??'—'}</td><td>{reportMoney(row.basePriceDzd??undefined,locale)}</td><td>{stockKnown?<><span className={`status-tag ${available?'published':''}`}>{reportQuantity(row.availability?.totalQuantity,locale)}</span></>:<span className="status-tag">{labels.unavailable}</span>}</td><td><span className={`status-tag ${mapped?'published':''}`}>{row.mappingConflict?t('Conflit','تعارض','Conflict'):mapped?labels.mapped:excluded?labels.excluded:known?labels.unmapped:t('Indisponible','غير متاح','Unavailable')}</span></td><td><div className="owner-row-actions">{mapped?<Link className="button secondary" to={row.mappedProductId?`/admin/catalogue?product=${encodeURIComponent(row.mappedProductId)}`:'/admin/catalogue'}>{t('Gérer','إدارة','Manage')}</Link>:canImport?<Link className="button primary" to={`/admin/catalogue?barcode=${encodeURIComponent(row.barcode!)}`}><Plus size={14}/>{t('Importer','استيراد','Import')}</Link>:null}{known&&(!mapped||excluded)&&<button type="button" className="button secondary" disabled={siteTestReadOnly||Boolean(action)} onClick={()=>void changeExclusion(row)}>{action===row.sourceProductId?t('Enregistrement…','جارٍ الحفظ…','Saving…'):excluded?t('Rétablir','استعادة','Restore'):t('Exclure','استبعاد','Exclude')}</button>}</div></td></tr>;
  })}</tbody></table></div>{!rows.length&&<div className="empty-state"><PackageSearch size={22}/>{t('Aucun produit trouvé.','لا توجد منتجات.','No products found.')}</div>}{page&&<div className="pagination"><span>{rows.length?`${page.offset+1}–${page.offset+rows.length}`:t('Aucun résultat','لا توجد نتائج','No results')}</span><div><button type="button" className="button secondary" disabled={page.offset===0||!!action} onClick={()=>setQuery({...query,offset:Math.max(0,page.offset-page.limit)})}>{t('Précédent','السابق','Previous')}</button><button type="button" className="button secondary" disabled={!page.hasMore||page.nextOffset===null||!!action} onClick={()=>page.nextOffset!==null&&setQuery({...query,offset:page.nextOffset})}>{t('Suivant','التالي','Next')}</button></div></div>}</div>}
 </section>;
}


