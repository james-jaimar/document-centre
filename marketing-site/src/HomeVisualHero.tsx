import {ArrowDown,ArrowUpRight,Check,Upload} from 'lucide-react';
import {Link} from 'react-router-dom';
import {catalogue} from './DocumentCatalogue';
import {engine} from './config';

const assetRoot=import.meta.env.BASE_URL+'assets/catalogue/';

export function HomeVisualHero(){return <section className="home-visual-hero" aria-labelledby="home-visual-title">
  <div className="wrap home-visual-hero-inner">
    <div className="home-visual-copy">
      <span className="eyebrow">ONLINE DOCUMENT PRINTING · SOUTH AFRICA</span>
      <h1 id="home-visual-title">Manuals, workbooks &amp; business documents. <em>Printed.</em></h1>
      <p>Upload your files, choose your finish and see your price. We print, bind and deliver to your team, your customers or your next training venue.</p>
      <div className="home-visual-actions">
        <a className="button" href={engine.documents} target="_blank" rel="noreferrer"><Upload size={17}/>Upload your files<ArrowUpRight size={17}/></a>
        <Link className="button secondary" to="/printing">Explore what we print</Link>
      </div>
      <div className="home-visual-proof" aria-label="Ordering benefits">
        <span><Check size={15}/>Instant online pricing</span>
        <span><Check size={15}/>R200 free print credit</span>
        <span><Check size={15}/>Nationwide delivery</span>
      </div>
      <a className="home-visual-scroll" href="#print-solutions"><span>Discover a simpler print workflow</span><ArrowDown size={16}/></a>
    </div>
    <div className="home-product-picker">
      <div className="home-product-picker-heading">
        <div><span>START WITH WHAT YOU NEED</span><h2>What would you like to print?</h2></div>
        <small>16 popular<br/>document types</small>
      </div>
      <div className="home-product-picker-grid">
        {catalogue.map((product,index)=><Link to={'/'+product.route} className="home-product-choice" key={product.image} aria-label={`Explore ${product.name.toLowerCase()} printing`}>
          <span className="home-product-choice-image"><img src={assetRoot+product.image+'.png'} alt="" width="160" height="160" fetchPriority={index<4?'high':'auto'}/></span>
          <strong>{product.name}</strong>
          <ArrowUpRight className="home-product-choice-arrow" size={13} aria-hidden="true"/>
        </Link>)}
      </div>
      <Link className="home-product-picker-all" to="/printing">Not sure what to call it? Browse every document type <ArrowUpRight size={14}/></Link>
    </div>
  </div>
</section>}
