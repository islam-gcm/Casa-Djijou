import {createContext,useContext,useEffect,useRef,useState,type ReactNode} from 'react';
import {useLocation,useNavigate} from 'react-router-dom';
import {api,ApiError,useResource} from '../api/client';
import type {CartLine,CustomerSession,WishlistItem} from '../api/types';
import {useLocale} from './preferences';
const key='cdj.cart.v1';
export function readCart(raw:string|null):CartLine[]{
  try{
    const rows:unknown=JSON.parse(raw??'[]');
    if(!Array.isArray(rows))return [];
    const ids=new Set<string>();
    return rows.filter((v):v is CartLine=>{
      if(!v||typeof v!=='object'||!['productId','variantId','slug','name','variantLabel','priceDzd','stock'].every(k=>typeof v[k]==='string')||
        !/^[0-9]+(?:\.[0-9]{1,2})?$/.test(v.priceDzd)||!/^[0-9]+(?:\.[0-9]{1,3})?$/.test(v.stock)||
        !Number.isSafeInteger(v.quantity)||v.quantity<1||v.quantity>Math.floor(Number(v.stock))||ids.has(v.variantId))return false;
      ids.add(v.variantId);return true;
    }).slice(0,100);
  }catch{return [];}
}
export function combineCart(cart:CartLine[],line:CartLine){
  const max=Math.floor(Number(line.stock));
  if(!Number.isSafeInteger(line.quantity)||line.quantity<1||!Number.isFinite(max)||max<1)return cart;
  const old=cart.find(item=>item.variantId===line.variantId);
  const next={...line,quantity:Math.min(max,(old?.quantity??0)+line.quantity)};
  return old?cart.map(item=>item.variantId===line.variantId?next:item):cart.length<100?[...cart,next]:cart;
}
type ShopContext={
  cart:CartLine[];direct:CartLine|null;add:(line:CartLine)=>void;buy:(line:CartLine)=>void;remove:(id:string)=>void;
  setQuantity:(id:string,quantity:number)=>void;clearPurchased:(ids:string[],direct:boolean)=>void;
  session:CustomerSession|null;sessionLoading:boolean;sessionError:ApiError|null;refreshSession:()=>void;
  saved:string[];wishlist:WishlistItem[];wishlistLoading:boolean;wishlistError:ApiError|null;
  toggleFavorite:(productId:string)=>Promise<void>;notice:string;clearNotice:()=>void;
};
const Ctx=createContext<ShopContext|null>(null);
export function ShopProvider({children}:{children:ReactNode}){
  const {t}=useLocale();const navigate=useNavigate();const location=useLocation();
  const [cart,setCart]=useState<CartLine[]>(()=>{try{return readCart(localStorage.getItem(key));}catch{return [];}});
  const [direct,setDirect]=useState<CartLine|null>(null);
  const [notice,setNotice]=useState('');
  const sessionResource=useResource<{account:CustomerSession}>('/account/session');
  const session=sessionResource.data?.account??null;
  const wishlistResource=useResource<WishlistItem[]>(session?'/account/wishlist':null);
  const wishlist=wishlistResource.data??[];
  const saved=wishlist.map(v=>v.productId);
  const pendingFavorite=useRef(new Set<string>());
  useEffect(()=>{try{localStorage.setItem(key,JSON.stringify(cart));}catch{/* optional storage */}},[cart]);
  useEffect(()=>{if(!notice)return;const id=setTimeout(()=>setNotice(''),3500);return()=>clearTimeout(id);},[notice]);
  function add(line:CartLine){setCart(old=>combineCart(old,line));setNotice(t('Votre panier a été mis à jour.','تم تحديث سلة التسوق.','Your bag has been updated.'));}
  function buy(line:CartLine){setDirect(line);navigate('/checkout?mode=buy');}
  function remove(id:string){setCart(old=>old.filter(v=>v.variantId!==id));}
  function setQuantity(id:string,quantity:number){if(!Number.isInteger(quantity)||quantity<1)return;setCart(old=>old.map(v=>v.variantId===id?{...v,quantity:Math.min(quantity,Math.floor(Number(v.stock)))}:v));}
  function clearPurchased(ids:string[],directMode:boolean){if(directMode)setDirect(null);else setCart(old=>old.filter(v=>!ids.includes(v.variantId)));}
  async function toggleFavorite(productId:string){
    if(sessionResource.loading)return;
    if(sessionResource.error&&sessionResource.error.status!==401){setNotice(t('Favoris indisponibles. Réessayez.','المفضلة غير متاحة. حاول مجددًا.','Wishlist unavailable. Try again.'));return;}
    if(!session){navigate('/account/login',{state:{returnTo:location.pathname+location.search}});return;}
    if(wishlistResource.error){setNotice(t('Favoris indisponibles. Réessayez.','المفضلة غير متاحة. حاول مجددًا.','Wishlist unavailable. Try again.'));return;}
    if(wishlistResource.loading||pendingFavorite.current.has(productId))return;
    pendingFavorite.current.add(productId);
    try{await api('/account/wishlist/'+encodeURIComponent(productId),{method:'PUT',body:JSON.stringify({saved:!saved.includes(productId)})});wishlistResource.reload();}
    catch{setNotice(t('Favoris indisponibles. Réessayez.','المفضلة غير متاحة. حاول مجددًا.','Wishlist unavailable. Try again.'));}
    finally{pendingFavorite.current.delete(productId);}
  }
  return <Ctx.Provider value={{cart,direct,add,buy,remove,setQuantity,clearPurchased,session,sessionLoading:sessionResource.loading,sessionError:sessionResource.error?.status===401?null:sessionResource.error,refreshSession:sessionResource.reload,saved,wishlist,wishlistLoading:wishlistResource.loading,wishlistError:wishlistResource.error,toggleFavorite,notice,clearNotice:()=>setNotice('')}}>{children}</Ctx.Provider>;
}
export function useShop(){const ctx=useContext(Ctx);if(!ctx)throw new Error('Missing shop context');return ctx;}
