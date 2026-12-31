import { describe, expect, it } from 'vitest';
import { DOCUMENT_CENTRE_TENANT_ID as tenant_id, presentDocumentCentreMessage, renderDocumentCentreEmail } from '../../supabase/functions/_shared/document-centre-email';
import { enqueueEmail } from '../../supabase/functions/_shared/email-queue';

describe('Document Centre email presentation', () => {
  it('keeps another shop’s message untouched', () => {
    expect(presentDocumentCentreMessage({tenant_id:'another-shop',subject:'Update',html:'<p>Other brand</p>'})).toBe('<p>Other brand</p>');
    expect(presentDocumentCentreMessage({tenant_id:null,subject:'Update',text:'Platform notice'})).toBeNull();
  });
  it('preserves complete authored marketing documents without a second shell', () => {
    const html = '<!doctype html><html><body>Campaign {{unsubscribe_url}}</body></html>';
    expect(presentDocumentCentreMessage({tenant_id,subject:'News',html})).toBe(html);
  });
  it('escapes company text while preserving the invitation link and expiry', () => {
    const html = presentDocumentCentreMessage({tenant_id,subject:'Join A & B',text:'Join <A & B>\n\nhttps://document-centre.com/t/document-centre/invite?token=sample&next=accept\n\nExpires in seven days.'})!;
    expect(html).toContain('Join &lt;A &amp; B&gt;');
    expect(html).toContain('href="https://document-centre.com/t/document-centre/invite?token=sample&amp;next=accept"');
    expect(html).toContain('Expires in seven days.');
    expect(html).not.toContain('Join <A & B>');
  });
  it('retains payment information, attachments and recipients when queued', async () => {
    let row:any;
    const admin = {from:(table:string) => {
      if(table==='email_accounts') return {select:()=>({eq:()=>({is:()=>({eq:()=>({eq:()=>({maybeSingle:async()=>({data:{id:'mailbox'}})})})})})})};
      return {insert:(value:any)=>{row=value;return {select:()=>({single:async()=>({data:{id:'queued',status:'queued',email_account_id:'mailbox'}})})}}};
    }};
    await enqueueEmail(admin,{tenant_id,to:'sample@example.com',subject:'Approved',text:'Pay upfront. Printing starts once payment is received.',attachments:[{filename:'Proforma.pdf',storage_bucket:'documents',storage_path:'private/proforma.pdf'}]});
    expect(row.to_email).toBe('sample@example.com');
    expect(row.email_account_id).toBe('mailbox');
    expect(row.html).toContain('Printing starts once payment is received.');
    expect(row.text_body).toBe('Pay upfront. Printing starts once payment is received.');
    expect(row.attachments[0].storage_path).toBe('private/proforma.pdf');
  });
  it('escapes heading and button attributes, preserves inline logos and banking HTML', () => {
    const html=renderDocumentCentreEmail({heading:'Order <1010>',bodyHtml:'<p>Reference: 1010</p>',logoUrl:'cid:tenant-logo',ctaLabel:'Review your proof',ctaUrl:'https://document-centre.com/order?a=1&b=2'});
    expect(html).toContain('Order &lt;1010&gt;');
    expect(html).toContain('src="cid:tenant-logo"');
    expect(html).toContain('href="https://document-centre.com/order?a=1&amp;b=2"');
    expect(html).toContain('<p>Reference: 1010</p>');
  });
});
