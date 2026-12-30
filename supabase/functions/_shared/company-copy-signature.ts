const encoder = new TextEncoder();
async function key(secret: string) {
  if (!secret) throw new Error('Copy signing is unavailable');
  return crypto.subtle.importKey('raw', encoder.encode(secret), {name:'HMAC',hash:'SHA-256'}, false, ['sign','verify']);
}
function message(actor: string, body: any, timestamp: string) {
  return encoder.encode(JSON.stringify(['company-copy-v1', actor, body.action, body.source_path, body.dest_path, timestamp]));
}
export async function copySignature(secret: string, actor: string, body: any, timestamp: string) {
  const signature = await crypto.subtle.sign('HMAC', await key(secret), message(actor,body,timestamp));
  return Array.from(new Uint8Array(signature), b => b.toString(16).padStart(2,'0')).join('');
}
export async function verifyCopySignature(secret: string, actor: string, body: any, timestamp: string|null, signature: string|null, now=Date.now()) {
  if (!secret || body.action !== 'copy' || !timestamp || !signature || !/^\d+$/.test(timestamp) || !/^[a-f0-9]{64}$/.test(signature) || Math.abs(now-Number(timestamp))>60000) return false;
  const bytes = Uint8Array.from(signature.match(/../g)!, hex => parseInt(hex,16));
  return crypto.subtle.verify('HMAC', await key(secret), bytes, message(actor,body,timestamp));
}
export async function copyHeaders(secret: string, actor: string, body: any) {
  const timestamp=String(Date.now());
  return {'X-Company-Copy-Time':timestamp,'X-Company-Copy-Signature':await copySignature(secret,actor,body,timestamp)};
}
