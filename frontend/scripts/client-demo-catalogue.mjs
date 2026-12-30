// Private demonstration, synthetic storefront only. No database, provider or
// Trackiha data. Never imported into the production client bundle.
const categories=[
 {slug:'linge-de-lit',names:{fr:'Linge de lit',ar:'مفروشات السرير',en:'Bed linen'}},
 {slug:'linge-de-bain',names:{fr:'Linge de bain',ar:'مناشف الحمام',en:'Bath linen'}},
 {slug:'maison',names:{fr:'Maison',ar:'المنزل',en:'Home'}},
];
const samples=[
 ['parure-lin-sable','linge-de-lit',{fr:'Parure en lin sable',ar:'طقم كتان رملي',en:'Sand linen bedding'},7900,'/hero-still.png'],
 ['housse-coton-ecru','linge-de-lit',{fr:'Housse de couette écrue',ar:'غطاء لحاف عاجي',en:'Ecru duvet cover'},5600,null],
 ['serviette-coton','linge-de-bain',{fr:'Serviette de bain coton',ar:'منشفة حمام قطنية',en:'Cotton bath towel'},1800,null],
 ['plaid-douceur','maison',{fr:'Plaid douceur',ar:'غطاء ناعم',en:'Soft woven throw'},3900,null],
 ['drap-housse-ivoire','linge-de-lit',{fr:'Drap-housse ivoire',ar:'ملاءة عاجية',en:'Ivory fitted sheet'},3200,null],
 ['lot-serviettes','linge-de-bain',{fr:'Lot de serviettes',ar:'مجموعة مناشف',en:'Towel set'},3500,null],
];
const localReads=new Set(['/api/v1/health','/api/v1/locales','/api/v1/admin/session','/api/v1/admin/catalog/source-products']);
const fail=(status,code)=>({status,body:{error:{code,message:'Private demonstration — read only'}}});
const ok=data=>({status:200,body:{data}});
const pathValid=p=>!/[\\%#\u0000-\u0020]/.test(p)&&!p.includes('//')&&!p.includes('/../')&&!p.includes('/./');
export function clientDemoResponse(method,raw){
 if(typeof raw!=='string'||!raw.startsWith('/')||raw.length>4096)return fail(400,'INVALID_INPUT');
 const path=raw.split('?')[0];
 if(!pathValid(path)||method!=='GET')return fail(403,'PRIVATE_DEMO_READ_ONLY');
 if(localReads.has(path))return null; // only these GET requests may reach the source-only backend
 if(!path.startsWith('/api/v1/catalog/'))return fail(403,'PRIVATE_DEMO_READ_ONLY');
 const q=new URL(raw,'http://127.0.0.1').searchParams;
 const locale=q.get('locale')??'fr';if(!['fr','ar','en'].includes(locale))return fail(400,'INVALID_INPUT');
 const cats=categories.map((c,i)=>({slug:c.slug,name:c.names[locale],parentSlug:null,sortOrder:i}));
 if(path==='/api/v1/catalog/categories')return ok(cats);
 if(path.startsWith('/api/v1/catalog/categories/')){const c=cats.find(x=>x.slug===path.split('/').at(-1));return c?ok(c):fail(404,'NOT_FOUND');}
 const detail=path.startsWith('/api/v1/catalog/products/')?path.split('/').at(-1):null;
 if(!detail&&path!=='/api/v1/catalog/products')return fail(404,'NOT_FOUND');
 const limit=Number(q.get('limit')??24),offset=Number(q.get('offset')??0);
 if(!Number.isInteger(limit)||limit<1||limit>100||!Number.isInteger(offset)||offset<0||offset>10000)return fail(400,'INVALID_INPUT');
 const description={fr:'Produit fictif de démonstration. Ni prix ni stock réels.',ar:'منتج تجريبي فقط. السعر والمخزون غير حقيقيين.',en:'Illustrative demonstration product. Price and stock are not real.'}[locale];
 const all=samples.map(([slug,category,names,price,image],i)=>({
  id:'00000000-0000-4000-8000-'+String(i+1).padStart(12,'0'),slug:'demo-'+slug,locale,name:names[locale],description,
  categories:cats.filter(c=>c.slug===category).map(({slug,name})=>({slug,name})),
  images:image?[{url:image,alt_text:names[locale],sort_order:0}]:[],
  variants:[{id:'00000000-0000-4001-8000-'+String(i+1).padStart(12,'0'),options:[],sell_price_dzd:String(price),base_sell_price_dzd:String(price),sale_discount_dzd:'0',on_sale:false,availability:{in_stock:true,total_quantity:'5'},observed_at:'2026-01-01T00:00:00.000Z'}]
 }));
 let items=all.filter(p=>(!detail||p.slug===detail)&&(!q.has('category')||p.categories.some(c=>c.slug===q.get('category')))&&(!q.has('q')||p.name.toLocaleLowerCase().includes(q.get('q').toLocaleLowerCase()))&&(!q.has('available')||q.get('available')==='true')&&(!q.has('sale')||q.get('sale')==='false')&&(!q.has('minPrice')||Number(p.variants[0].sell_price_dzd)>=Number(q.get('minPrice')))&&(!q.has('maxPrice')||Number(p.variants[0].sell_price_dzd)<=Number(q.get('maxPrice'))));
 if(q.has('options')&&q.get('options')!=='[]')items=[];
 const sort=q.get('sort');if(sort==='name')items.sort((a,b)=>a.name.localeCompare(b.name));if(sort==='price_asc'||sort==='price_desc')items.sort((a,b)=>(Number(a.variants[0].sell_price_dzd)-Number(b.variants[0].sell_price_dzd))*(sort==='price_desc'?-1:1));
 if(detail&&!items.length)return fail(404,'NOT_FOUND');
 const total=items.length;items=items.slice(offset,offset+limit);const hasMore=offset+limit<total;
 return ok({items,page:{limit,offset,total,hasMore,nextOffset:hasMore?offset+limit:null}});
}
