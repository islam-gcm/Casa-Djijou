import {useState} from 'react';
import {ShieldCheck} from 'lucide-react';
import {api,ApiError} from '../../api/client';
import {useLocale} from '../../ui/preferences';

type Check={key:string;status:'passed'|'skipped'};
export function SiteTestRollback({getToken}:{getToken:()=>Promise<string>}) {
 const {t}=useLocale();
 const [running,setRunning]=useState(false);
 const [result,setResult]=useState<Check[]|null>(null);
 const [error,setError]=useState('');
 const labels:Record<string,string>={
  category_create:t('Création de catégorie','إنشاء فئة','Create category'),
  category_edit:t('Modification de catégorie','تعديل فئة','Edit category'),
  source_exclusion:t('Exclusion et réintégration','استبعاد وإعادة إدراج','Exclude and restore source'),
  barcode_import:t('Import par code-barres, prix et stock inchangés','استيراد بالباركود دون تغيير السعر والمخزون','Barcode import, unchanged price and stock'),
  draft_edit:t('Modification du brouillon et de la variante','تعديل المسودة والمتغير','Edit draft and variant'),
  rollback_verified:t('Annulation et absence de données résiduelles vérifiées','تم التحقق من التراجع وعدم بقاء بيانات','Rollback and absence of residual records verified'),
 };
 async function run(){
  setRunning(true);setResult(null);setError('');
  try{
   const token=await getToken();
   const data=await api<{checks:Check[]}>('/admin/site-test/rollback-check',{method:'POST',headers:{Authorization:'Bearer '+token}});
   setResult(data.checks);
  }catch(e){setError(e instanceof ApiError?e.code:'TEST_UNAVAILABLE');}
  finally{setRunning(false);}
 }
 return <section className="admin-content"><div className="owner-panel" style={{padding:'1.25rem',marginBottom:'1rem'}}>
  <div className="section-heading"><div><h2><ShieldCheck size={19}/> {t('Tests contrôlés · Site Test','اختبارات محكومة · Site Test','Controlled tests · Site Test')}</h2><p>{t('Catalogue uniquement. Aucune transaction validée, aucun envoi ni appel de livraison.','الكتالوج فقط. لا حفظ للمعاملات ولا إرسال أو طلب توصيل.','Catalogue only. No committed transactions, sends or delivery calls.')}</p></div><button type="button" className="button secondary" disabled={running} onClick={()=>void run()}>{running?t('Vérification…','جار التحقق…','Checking…'):t('Lancer les tests','تشغيل الاختبارات','Run checks')}</button></div>
  {error&&<p role="alert" className="state-box error">{t('Test non validé. Vérifiez le serveur de test et ne poursuivez pas la mise en production.','لم يتم اعتماد الاختبار. تحقق من خادم الاختبار ولا تبدأ النشر.','Test not accepted. Check the test server; do not proceed to production.')} <code>{error}</code></p>}
  {result&&<div role="status" aria-live="polite"><ul>{result.map(c=><li key={c.key}>{labels[c.key]??c.key} — <strong>{c.status==='passed'?t('Validé','نجح','Passed'):t('Non exécuté','لم ينفذ','Skipped')}</strong></li>)}</ul></div>}
 </div></section>;
}
