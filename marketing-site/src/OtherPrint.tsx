import {Link} from 'react-router-dom';
import {ArrowUpRight,MessageCircle} from 'lucide-react';
import {engine} from './config';
import './other-print.css';

const A=(import.meta as any).env.BASE_URL+'assets/products/';
const items=[
  {slug:'business-cards',name:'Business cards',line:'Crisp cards for every person on the team, ready for the next meeting.',tone:'orange'},
  {slug:'flyers',name:'Flyers',line:'Single sheets for promotions, events, menus and handouts.',tone:'green'},
  {slug:'folded-leaflets',name:'Folded leaflets',line:'Bi-fold and tri-fold leaflets that guide a reader panel by panel.',tone:'sky'},
  {slug:'posters',name:'Posters',line:'Large-format prints for walls, notice boards, launches and sites.',tone:'gold'},
  {slug:'pull-up-banners',name:'Pull-up banners',line:'Freestanding banners for exhibitions, receptions and training days.',tone:'blue'},
];

export function OtherPrint(){return <>
  <section className="page-band"><div className="intro wrap"><span className="eyebrow">WHAT ELSE DO WE PRINT?</span><h1>Documents are our speciality. They’re not all we print.</h1><p>The same team that prints your manuals and workbooks can produce the marketing and event print around them, ordered in the same place.</p></div></section>
  <section className="section wrap"><div className="other-grid">{items.map(i=><a key={i.slug} className={'other-card tone-'+i.tone} href={engine.shop} target="_blank" rel="noreferrer"><div className="other-img"><img src={A+i.slug+'.jpg'} alt={i.name} loading="lazy"/></div><div className="other-copy"><h2>{i.name}</h2><p>{i.line}</p><span className="other-link">See options <ArrowUpRight size={16}/></span></div></a>)}
    <Link to="/contact?subject=Custom%20print%20enquiry" className="other-card other-ask"><MessageCircle size={40}/><h2>Don’t see it here?</h2><p>We can produce any standard commercial print product. Tell us what you need and we’ll quote and arrange it.</p><span className="other-link">Tell us what you need <ArrowUpRight size={16}/></span></Link>
  </div></section>
  <section className="closing-band"><div className="cta wrap"><div><span className="eyebrow">BACK TO DOCUMENTS</span><h2>Need the training manual to go with the banner?</h2><p>Browse the 18 document types we print every day.</p></div><div className="button-row"><Link className="button" to="/printing">What we print</Link><Link className="button secondary" to="/contact">Talk to us</Link></div></div></section>
</>}

export function MorePrintBanner(){return <section className="more-print-banner wrap"><div><span className="eyebrow">MORE THAN DOCUMENTS</span><h2>Need cards, flyers, posters or banners too?</h2><p>Order the marketing and event print around your manuals from the same team, in the same place.</p><Link className="button" to="/other-printing">Explore what else we print <ArrowUpRight size={16}/></Link></div><div className="more-print-strip">{items.map(i=><figure key={i.slug}><img src={A+i.slug+'.jpg'} alt=""/><figcaption>{i.name}</figcaption></figure>)}</div></section>}
