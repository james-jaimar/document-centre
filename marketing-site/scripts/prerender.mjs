import {readFile,writeFile,mkdir} from 'node:fs/promises';
const root=new URL('../',import.meta.url);
const source=await readFile(new URL('src/knowledgeContent.ts',root),'utf8');
const pages=JSON.parse(source.split(' = ')[1].trim().replace(/;$/,''));
const base=await readFile(new URL('../public/site-preview/index.html',root),'utf8');
const escape=value=>value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
for(const page of pages){
 const sections=page.sections.map(section=>`<section><h2>${escape(section.title)}</h2><p>${escape(section.text)}</p></section>`).join('');
 const content=`<main><nav><a href="/site-preview/">Home</a> / <a href="/site-preview/resources">Help and guides</a></nav><h1>${escape(page.title)}</h1><p>${escape(page.intro)}</p>${sections}<a href="/site-preview/how-it-works">How ordering works</a><p><a href="/site-preview/resources">All guides and document types</a></p></main>`;
 const output=base.replace(/<title>.*?<\/title>/,`<title>${escape(page.title)} | Document Centre</title>`).replace(/<meta name="description"[^>]*>/,`<meta name="description" content="${escape(page.intro)}">`).replace('<div id="root"></div>',`<div id="root">${content}</div>`);
 const directory=new URL(`../public/site-preview/${page.kind}/${page.slug}/`,root);
 await mkdir(directory,{recursive:true});
 await writeFile(new URL('index.html',directory),output);
}
console.log(`Generated ${pages.length} readable HTML pages with individual metadata.`);
