import {useState} from 'react';
import './proof.css';

const views = [
  {id:'preview',label:'Print preview',file:'document-preview.jpg',alt:'Actual Document Centre configurator showing paper, covers and wire binding alongside the uploaded company profile',title:'Your content. Your print choices.',text:'Paper, cover and binding choices sit beside the document preview. This is the working interface, using sample artwork.'},
  {id:'shelf',label:'Bookshelf',file:'bookshelf-detail.jpg',alt:'Actual Document Centre bookshelf with saved documents, revisions, search and category selection',title:'Find the document. Keep the setup.',text:'Saved documents have a visible revision and page count. Search by name or SKU, or browse your shelves.'},
  {id:'order',label:'Order copies',file:'bookshelf-order.jpg',alt:'Saved company profile showing revision, binding, paper, size and a quantity field with Order copies',title:'Choose how many. Order copies.',text:'Open a saved document to see its print settings and choose a quantity, without assembling the files again.'},
];
export function ProductProof({initial='preview',compact=false}:{initial?:string;compact?:boolean}){
  const [selected,setSelected]=useState(initial);
  const view=views.find(v=>v.id===selected)||views[0];
  return <figure className={`product-proof ${compact?'proof-compact':''}`}>
    <div className="proof-switch" aria-label="Choose a product screenshot">{views.map(v=><button key={v.id} aria-pressed={selected===v.id} onClick={()=>setSelected(v.id)}>{v.label}</button>)}</div>
    <a className={`proof-image proof-${view.id}`} href={import.meta.env.BASE_URL+'assets/screens/'+view.file} target="_blank" rel="noreferrer" aria-label={'Enlarge screenshot: '+view.label}><img src={import.meta.env.BASE_URL+'assets/screens/'+view.file} alt={view.alt} loading="lazy"/></a>
    <figcaption><strong>{view.title}</strong><p>{view.text}</p><span>Actual demo interface · sample documents · open image to enlarge</span></figcaption>
  </figure>;
}

