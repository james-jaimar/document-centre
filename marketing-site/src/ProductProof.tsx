import {useState} from 'react';
import './proof.css';
import {FeatureVideo,featureClips,type FeatureClip} from './FeatureVideo';

const views = [
  {id:'preview',label:'Print preview',file:'print-preview-safety-field-guide.jpg',alt:'Document Centre print preview showing the Safety Field Guide with wire binding',title:'Your content. Your print choices.',text:'Paper, cover and binding choices sit beside the document preview. Watch the assembled document being reviewed before ordering.'},
  {id:'shelf',label:'Bookshelf',file:'bookshelf-safety-field-guide.png',alt:'Actual Document Centre bookshelf with saved documents, revisions, search and category selection',title:'Find the document. Keep the setup.',text:'Saved documents have a visible revision and page count. Search by name or SKU, or browse your shelves.'},
  {id:'order',label:'Order copies',file:'order-copies-safety-field-guide.png',alt:'Saved Safety Field Guide showing its revision, binding, paper, size and a quantity field with Order copies',title:'Choose how many. Order copies.',text:'Open a saved document to see its print settings and choose a quantity, without assembling the files again.'},
  ...Object.entries(featureClips).map(([id,clip])=>({id,label:clip.label,file:clip.file+'-poster.jpg',alt:clip.label+' recorded walkthrough',title:clip.title,text:clip.text})),
];
export function ProductProof({initial='preview',compact=false}:{initial?:string;compact?:boolean}){
  const [selected,setSelected]=useState(initial);
  const view=views.find(v=>v.id===selected)||views[0];
  const feature=view.id in featureClips ? view.id as FeatureClip : null;
  return <figure className={`product-proof ${compact?'proof-compact':''}`}>
    <div className="proof-switch" aria-label="Choose a product preview">{views.map(v=><button type="button" key={v.id} aria-pressed={selected===v.id} onClick={()=>setSelected(v.id)}>{v.label}</button>)}</div>
    <div className={`proof-image proof-${view.id}`}>
      {feature ? <FeatureVideo clip={feature} autoPlay/> : view.id==='preview'
        ? <video controls autoPlay muted loop playsInline preload="metadata" poster={import.meta.env.BASE_URL+'assets/screens/'+view.file} aria-label="Video walkthrough of the Document Centre print preview"><source src={import.meta.env.BASE_URL+'assets/clips/print-preview-safety-field-guide.mp4'} type="video/mp4"/></video>
        : <img src={import.meta.env.BASE_URL+'assets/screens/'+view.file} alt={view.alt} loading="lazy"/>}
    </div>
    <figcaption><strong>{view.title}</strong><p>{view.text}</p><span>Actual product interface · sample documents{view.id==='preview'||feature?' · video walkthrough':''}</span></figcaption>
  </figure>;
}

