import {useState} from 'react';
import './studio.css';
import {Check, FileText, Image, Layers, Eye, Plus, GripVertical} from 'lucide-react';

const sections = [
  {name:'Welcome & introduction',file:'Course introduction.docx',type:'W',tone:'word',pages:'01–04',heading:'A confident start.',chapter:'WELCOME TO THE COURSE',body:'Knowledge is only the beginning. This is where you put it into practice.'},
  {name:'Practical learning',file:'Workshop slides.pptx',type:'P',tone:'powerpoint',pages:'05–18',heading:'Learn it. Apply it.',chapter:'PRACTICAL LEARNING',body:'Ideas become useful when you can see them clearly. Work through the examples, one step at a time.'},
  {name:'Reference & resources',file:'Reference guide.pdf',type:'PDF',tone:'pdf',pages:'19–24',heading:'Keep the useful bits.',chapter:'REFERENCE & RESOURCES',body:'A reference you can return to. The essentials, organised and ready when you need them.'},
];

export function DocumentStudio({large=false}:{large?:boolean}) {
  const [active,setActive]=useState(1);
  const [colour,setColour]=useState(true);
  const [tabs,setTabs]=useState(true);
  const item=sections[active];
  return <div className={`studio-scene ${large?'studio-large':''}`}>
    <div className="studio-orbit"/>
    <div className="studio-card">
      <div className="studio-bar"><span className="studio-symbol"><Layers size={16}/></span><strong>Your document, coming together.</strong><span className="studio-status"><Check size={13}/> Interactive example</span></div>
      <div className="studio-workspace">
        <div className="studio-files"><div className="studio-label">YOUR FILES, ONE DOCUMENT</div>{sections.map((s,i)=><button key={s.name} className={`source-file ${i===active?'is-active':''}`} onClick={()=>setActive(i)} aria-pressed={i===active}><span className={`file-badge ${s.tone}`}>{s.type}</span><span><strong>{s.name}</strong><small>{s.file}</small></span><GripVertical size={13}/></button>)}<div className="image-source"><Image size={15}/><span>Cover-photo.jpg</span><Check size={13}/></div><div className="studio-controls"><span>Selected section</span><button className={colour?'control-on':''} onClick={()=>setColour(!colour)} aria-pressed={colour}><i className={colour?'colour-dot':'mono-dot'}/>{colour?'Colour':'Black & white'}</button><button className={tabs?'control-on':''} onClick={()=>setTabs(!tabs)} aria-pressed={tabs}><Plus size={13}/>{tabs?'Section tabs on':'Section tabs off'}</button></div></div>
        <div className={`studio-preview ${colour?'':'monochrome'}`}>
          <div className="paper-stack"><div className="paper-leaf leaf-back"/><div className="paper-leaf leaf-middle"/><div className="paper-document"><div className="paper-running">ACME TRAINING <span>PARTICIPANT WORKBOOK</span></div><div className="paper-chapter">{item.chapter}</div><h3>{item.heading}</h3><div className="paper-rule"/><p>{item.body}</p><div className="paper-chart"><span/><span/><span/><span/><span/><span/></div><div className="paper-lines"><i/><i/><i/></div><div className="paper-footer"><span>MAKE KNOWLEDGE PRACTICAL.</span><span>{item.pages}</span></div><div className="paper-wire"/></div>{tabs&&<div className="paper-tabs"><span>START</span><span>LEARN</span><span>KEEP</span></div>}</div>
          <div className="preview-caption"><Eye size={13}/><span>Assembled. Checked. Ready to print.</span></div>
        </div>
      </div>
      <div className="studio-bottom"><span><FileText size={13}/> Word + PowerPoint + PDF + images</span><span>One finished document</span></div>
    </div>
    <span className="studio-disclaimer">Interactive illustration of the document-building workflow</span>
  </div>
}
