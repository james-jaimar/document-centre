import {describe,it,expect,vi} from 'vitest';
import {webcrypto} from 'node:crypto';
import {copySignature,verifyCopySignature} from '../../supabase/functions/_shared/company-copy-signature';
vi.stubGlobal('crypto',webcrypto);
const body={action:'copy',source_path:'private/source.pdf',dest_path:'private/dest.pdf'};
describe('Company file copy signatures',()=>{
 it('authorises only the signed actor, paths and copy action',async()=>{
  const time=String(Date.now()),signature=await copySignature('test-only-key','member',body,time);
  expect(await verifyCopySignature('test-only-key','member',body,time,signature)).toBe(true);
  expect(await verifyCopySignature('test-only-key','other',body,time,signature)).toBe(false);
  expect(await verifyCopySignature('test-only-key','member',{...body,dest_path:'other.pdf'},time,signature)).toBe(false);
  expect(await verifyCopySignature('test-only-key','member',{...body,action:'delete'},time,signature)).toBe(false);
 });
 it('refuses expired, malformed and unsigned requests',async()=>{
  const time=String(Date.now()-61000),signature=await copySignature('test-only-key','member',body,time);
  expect(await verifyCopySignature('test-only-key','member',body,time,signature)).toBe(false);
  expect(await verifyCopySignature('test-only-key','member',body,'invalid',signature)).toBe(false);
  expect(await verifyCopySignature('test-only-key','member',body,null,null)).toBe(false);
 });
});
