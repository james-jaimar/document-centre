import {useEffect,useState} from 'react';

/** Floating section dots for the snapped homepage; click glides to a section. */
export function HomeDots(){
  const [sections,setSections]=useState<HTMLElement[]>([]);
  const [active,setActive]=useState(0);
  useEffect(()=>{
    const list=Array.from(document.querySelectorAll<HTMLElement>('.home-page>section'));
    setSections(list);
    const io=new IntersectionObserver(entries=>{entries.forEach(e=>{if(e.isIntersecting)setActive(list.indexOf(e.target as HTMLElement))})},{rootMargin:'-45% 0px -45% 0px'});
    list.forEach(s=>io.observe(s));
    return()=>io.disconnect();
  },[]);
  const go=(i:number)=>{const reduce=window.matchMedia('(prefers-reduced-motion: reduce)').matches;sections[i]?.scrollIntoView({behavior:reduce?'auto':'smooth',block:'start'})};
  if(sections.length<2)return null;
  return <nav className="home-dots" aria-label="Homepage sections">{sections.map((s,i)=>{const label=s.querySelector('h1,h2')?.textContent?.trim()||`Section ${i+1}`;return <button key={i} type="button" title={label} aria-label={`Go to: ${label}`} aria-current={i===active} onClick={()=>go(i)}/>})}</nav>;
}
