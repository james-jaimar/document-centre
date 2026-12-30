export const featureClips = {
  folded: {label:'Folded leaflets',file:'folded-leaflet',title:'See the leaflet fold.',text:'Watch the recorded leaflet workflow, including the outside and inside artwork and folding preview.'},
  perfect: {label:'Perfect-bound books',file:'perf-bound',title:'Build your perfect-bound book.',text:'Watch the recorded book workflow, from inner pages through paper and cover choices.'},
  multi: {label:'Multi-file documents',file:'multi-doc',title:'Bring your files together.',text:'Watch multiple source files being prepared and assembled into one bound document.'},
  tabs: {label:'Tabs & insert sheets',file:'tabs_insert-sheet',title:'Put each divider in its place.',text:'Watch tab dividers and a coloured insert sheet being added to a bound document.'},
} as const;
export type FeatureClip = keyof typeof featureClips;

export function FeatureVideo({clip,autoPlay=false}:{clip:FeatureClip;autoPlay?:boolean}){
  const media=featureClips[clip];
  return <video key={clip} controls muted playsInline loop={autoPlay} autoPlay={autoPlay} preload="metadata"
    poster={import.meta.env.BASE_URL+'assets/screens/'+media.file+'-poster.jpg'} aria-label={media.label+' video walkthrough'}>
    <source src={import.meta.env.BASE_URL+'assets/clips/'+media.file+'.mp4'} type="video/mp4"/>
  </video>;
}

export function FeatureProof({clip}:{clip:FeatureClip}){
  const media=featureClips[clip];
  return <section className="wrap knowledge-proof"><div><h2>{media.title}</h2><p>{media.text}</p><p>Actual product interface · recorded walkthrough</p></div><FeatureVideo clip={clip}/></section>;
}