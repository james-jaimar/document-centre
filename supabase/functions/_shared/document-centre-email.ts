// Presentation only: never change sender selection, recipients or workflow rules.
export const DOCUMENT_CENTRE_TENANT_ID = '6532059c-3f63-4485-a351-d2e82c3ecffd';
export const isDocumentCentreTenant = (id?: string | null) => id === DOCUMENT_CENTRE_TENANT_ID;
export const emailEscape = (value: string) => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));

export interface DocumentCentreEmailOptions {
  heading: string;
  bodyHtml: string;
  preheader?: string;
  ctaLabel?: string;
  ctaUrl?: string;
  footerHtml?: string;
  logoUrl?: string;
}

export function renderDocumentCentreEmail(o: DocumentCentreEmailOptions): string {
  const e = emailEscape;
  const button = o.ctaUrl && o.ctaLabel ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:26px 0 8px"><tr><td bgcolor="#1565D8" style="border-radius:6px"><a href="${e(o.ctaUrl)}" style="display:inline-block;padding:14px 24px;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;border:1px solid #1565D8;border-radius:6px">${e(o.ctaLabel)}</a></td></tr></table>` : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${e(o.heading)}</title><style>@media only screen and (max-width:620px){.dc-email-outer{padding:16px 8px!important}.dc-email-cell{padding:24px 20px!important}} a{color:#1565D8} p{margin:0 0 16px} img{max-width:100%}</style></head>
<body style="margin:0;padding:0;background:#F5F8FC;color:#334155;font-family:Arial,Helvetica,sans-serif">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all">${e(o.preheader || o.heading)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#F5F8FC"><tr><td class="dc-email-outer" align="center" style="padding:36px 16px">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border:1px solid #DCE4EE">
<tr><td class="dc-email-cell" bgcolor="#0B2A66" style="padding:26px 32px;color:#ffffff">${o.logoUrl ? `<img src="${e(o.logoUrl)}" alt="Document Centre" width="160" style="display:block;width:160px;height:auto;border:0;background:#ffffff;padding:8px">` : '<span style="font-size:23px;line-height:1.3;font-weight:700;letter-spacing:-0.5px">Document Centre<span style="color:#F7A81B">.</span></span>'}<div style="margin-top:8px;font-size:11px;letter-spacing:1.5px;color:#C9D9F0">PRINTING, MADE SIMPLE</div></td></tr>
<tr><td height="3" bgcolor="#F7A81B" style="height:3px;font-size:0;line-height:0">&nbsp;</td></tr>
<tr><td class="dc-email-cell" style="padding:32px;font-size:15px;line-height:1.7;overflow-wrap:anywhere;word-break:break-word"><h1 style="margin:0 0 20px;color:#0B2A66;font-size:26px;font-weight:700;line-height:1.25;letter-spacing:-0.5px">${e(o.heading)}</h1>${o.bodyHtml}${button}</td></tr>
<tr><td class="dc-email-cell" style="padding:22px 32px;background:#FAFBFD;border-top:1px solid #DCE4EE;font-size:12px;line-height:1.7;color:#5F6E85">${o.footerHtml ? `<div style="margin-bottom:12px">${o.footerHtml}</div>` : ''}<strong style="color:#0B2A66">Document Centre</strong><br><a href="https://document-centre.com" style="color:#1565D8;text-decoration:none">Website</a> &nbsp;·&nbsp; <a href="https://document-centre.com/guides" style="color:#1565D8;text-decoration:none">Printing guides</a> &nbsp;·&nbsp; <a href="https://document-centre.com/contact" style="color:#1565D8;text-decoration:none">Get in touch</a><br><a href="https://document-centre.com/privacy" style="color:#5F6E85">Privacy</a> &nbsp;·&nbsp; <a href="https://document-centre.com/terms" style="color:#5F6E85">Terms</a></td></tr></table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`;
}

/** Preserve complete authored emails. Give fragments and text-only notices a shell. */
export function presentDocumentCentreMessage(input: {tenant_id?: string | null; subject: string; html?: string | null; text?: string | null}): string | null {
  if (!isDocumentCentreTenant(input.tenant_id)) return input.html ?? null;
  if (input.html && /<!doctype\s+html|<html[\s>]/i.test(input.html)) return input.html;
  const bodyHtml = input.html || (input.text || '').split(/\n\s*\n/).map(p => `<p>${emailEscape(p).replace(/https?:\/\/[^\s<]+/g, url => `<a href="${url}" style="color:#1565D8;word-break:break-all">${url}</a>`).replace(/\n/g, '<br>')}</p>`).join('');
  return renderDocumentCentreEmail({heading: input.subject, bodyHtml});
}
