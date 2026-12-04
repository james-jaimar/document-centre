import {ArrowDown,ArrowUpRight,Check,Upload} from 'lucide-react';
import {Link} from 'react-router-dom';
import {catalogue} from './DocumentCatalogue';
import {engine} from './config';

const assetRoot=import.meta.env.BASE_URL+'assets/catalogue/';
const tones=['orange','green','sky','gold','lime','blue'];

export function HomeVisualHero(){return <section className="home-visual-hero" aria-labelledby="home-visual-title">
  <div className="wrap home-visual-hero-inner">
    <div className="home-visual-top">
      <h1 id="home-visual-title">Manuals, workbooks &amp; business documents. <em>Printed to order across South Africa.</em></h1>
      <div className="home-visual-actions">
        <a className="button home-visual-upload" href={engine.documents} target="_blank" rel="noreferrer"><Upload size={16}/>Upload your files</a>
        <Link className="button secondary" to="/printing">Browse all</Link>
      </div>
    </div>
    <div className="home-product-picker-grid">
      {catalogue.map((product,index)=><Link to={'/'+product.route} className={'home-product-choice tone-'+tones[index%tones.length]} key={product.image} aria-label={`Explore ${product.name.toLowerCase()} printing`}>
        <span className="home-product-choice-image"><img src={assetRoot+product.image+'.png'} alt="" width="160" height="160" fetchPriority={index<6?'high':'auto'}/></span>
        <strong>{product.name}</strong>
        <ArrowUpRight className="home-product-choice-arrow" size={14} aria-hidden="true"/>
      </Link>)}
    </div>
    <div className="home-visual-foot">
      <div className="home-visual-proof" aria-label="Ordering benefits">
        <span><Check size={14}/>Instant online pricing</span>
        <span><Check size={14}/>R200 free print credit</span>
        <span><Check size={14}/>Nationwide delivery</span>
      </div>
      <a className="home-visual-scroll" href="#document-builder" onClick={event=>{event.preventDefault();document.getElementById('document-builder')?.scrollIntoView({behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'start'})}}>See how it works<ArrowDown size={15}/></a>
    </div>
  </div>
</section>}
