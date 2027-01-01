import {createContext,useContext,useEffect,useState,type ReactNode} from 'react';
import type {Locale} from '../api/types';
type Theme='light'|'dark';
type Translation=(fr:string,ar:string,en:string)=>string;
type Preferences={locale:Locale;t:Translation;setLocale:(locale:Locale)=>void;theme:Theme;toggleTheme:(event?:React.MouseEvent)=>void};
const Ctx=createContext<Preferences|null>(null);
const read=(key:string)=>{try{return localStorage.getItem(key);}catch{return null;}};
const store=(key:string,value:string)=>{try{localStorage.setItem(key,value);}catch{/* storage may be unavailable */}};
export const initialLocale=(value:string|null):Locale=>value==='ar'||value==='en'?value:'fr';
export const initialTheme=(value:string|null):Theme=>value==='dark'?'dark':'light';
export function PreferenceProvider({children}:{children:ReactNode}){
  const [locale,setLocaleState]=useState<Locale>(()=>initialLocale(read('cdj.locale')));
  const [theme,setTheme]=useState<Theme>(()=>initialTheme(read('cdj.theme')));
  const t:Translation=(fr,ar,en)=>locale==='ar'?ar:locale==='en'?en:fr;
  useEffect(()=>{document.documentElement.lang=locale;document.documentElement.dir=locale==='ar'?'rtl':'ltr';},[locale]);
  useEffect(()=>{document.documentElement.dataset.theme=theme;document.querySelector('meta[name="theme-color"]')?.setAttribute('content',theme==='dark'?'#1d1c19':'#f7f3ec');},[theme]);
  function setLocale(v:Locale){setLocaleState(v);store('cdj.locale',v);}
  function toggleTheme(event?:React.MouseEvent){
    const next=theme==='dark'?'light':'dark';
    const root=document.documentElement;
    const rect=event?.currentTarget.getBoundingClientRect();
    const x=rect?rect.x+rect.width/2:innerWidth/2,y=rect?rect.y+rect.height/2:innerHeight/2;
    root.style.setProperty('--theme-x',x+'px');root.style.setProperty('--theme-y',y+'px');
    root.style.setProperty('--theme-r',Math.hypot(Math.max(x,innerWidth-x),Math.max(y,innerHeight-y))+'px');
    const doc=document as Document&{startViewTransition?:(fn:()=>void)=>unknown};
    const change=()=>{root.dataset.theme=next;setTheme(next);store('cdj.theme',next);};
    if(doc.startViewTransition&&!matchMedia('(prefers-reduced-motion: reduce)').matches)doc.startViewTransition(change);else change();
  }
  return <Ctx.Provider value={{locale,t,setLocale,theme,toggleTheme}}>{children}</Ctx.Provider>;
}
export function useLocale(){const ctx=useContext(Ctx);if(!ctx)throw new Error('Missing preferences');return ctx;}
