import {useEffect,useRef,useState,type FormEvent} from 'react';
import {useLocation} from 'react-router-dom';
import {SB_URL,SB_KEY} from './config';

const SITE_KEY='0x4AAAAAAEHsKgbhPAPt2ztL';
const empty={name:'',email:'',company:'',phone:'',subject:'',message:'',website:''};

/** Enquiry form posting to the shared submit-contact function (stored + emailed server-side). */
export function ContactForm(){
  const loc=useLocation();
  const [form,setForm]=useState(empty);
  const [status,setStatus]=useState<'idle'|'sending'|'done'|'error'>('idle');
  const [error,setError]=useState('');
  const started=useRef(Date.now());
  const token=useRef<string|null>(null);
  const box=useRef<HTMLDivElement>(null);
  useEffect(()=>{const s=new URLSearchParams(loc.search).get('subject');if(s){setForm(f=>({...f,subject:s.slice(0,200)}));document.getElementById('enquiry')?.scrollIntoView()}},[loc.search]);
  useEffect(()=>{
    const w=window as any;let id:any;
    const render=()=>{try{if(box.current&&w.turnstile)id=w.turnstile.render(box.current,{sitekey:SITE_KEY,size:'flexible',callback:(t:string)=>{token.current=t}})}catch{/* form still works without it */}};
    if(w.turnstile)render();else{const el=document.createElement('script');el.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';el.async=true;el.onload=render;document.head.appendChild(el)}
    return()=>{try{if(id!==undefined)w.turnstile?.remove(id)}catch{}};
  },[]);
  const set=(k:keyof typeof empty)=>(e:{target:{value:string}})=>setForm(f=>({...f,[k]:e.target.value}));
  async function submit(e:FormEvent){
    e.preventDefault();setError('');
    if(!form.name.trim()||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())||form.message.trim().length<5){setError('Please add your name, a valid email address and a short message.');return}
    setStatus('sending');
    try{
      const res=await fetch(`${SB_URL}/functions/v1/submit-contact`,{method:'POST',headers:{'Content-Type':'application/json',apikey:SB_KEY,Authorization:`Bearer ${SB_KEY}`},body:JSON.stringify({...form,source:'marketing_site_contact',elapsed_ms:Date.now()-started.current,turnstile_token:token.current})});
      const data=await res.json().catch(()=>({}));
      if(!res.ok||data.error)throw new Error(data.error||'Something went wrong');
      setStatus('done');
    }catch(err:any){setStatus('error');setError(err?.message||'We could not send your message. Please try again.')}
  }
  if(status==='done')return <div className="contact-done"><h3>Thanks, {form.name.split(' ')[0]}. Your message is with us.</h3><p>We’ll reply to {form.email}.</p><button className="button secondary" type="button" onClick={()=>{setForm(empty);setStatus('idle');started.current=Date.now()}}>Send another message</button></div>;
  return <form className="contact-form" onSubmit={submit} noValidate>
    <label>Name *<input value={form.name} onChange={set('name')} maxLength={120} autoComplete="name" required/></label>
    <label>Email *<input type="email" value={form.email} onChange={set('email')} maxLength={200} autoComplete="email" required/></label>
    <label>Company<input value={form.company} onChange={set('company')} maxLength={200} autoComplete="organization"/></label>
    <label>Phone<input value={form.phone} onChange={set('phone')} maxLength={60} autoComplete="tel"/></label>
    <label className="full">Subject<input value={form.subject} onChange={set('subject')} maxLength={200} placeholder="e.g. Training manuals for 40 learners"/></label>
    <label className="full">Message *<textarea rows={6} value={form.message} onChange={set('message')} maxLength={4000} required placeholder="What would you like printed, how many copies, and when do you need it?"/></label>
    <input className="hp" tabIndex={-1} autoComplete="off" aria-hidden="true" value={form.website} onChange={set('website')}/>
    <div className="full" ref={box}/>
    {error&&<p className="form-error full" role="alert">{error}</p>}
    <div className="full"><button className="button" type="submit" disabled={status==='sending'}>{status==='sending'?'Sending…':'Send message'}</button></div>
  </form>;
}
