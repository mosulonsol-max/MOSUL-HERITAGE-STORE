import {MAX_SUPPLY,validateSupply} from './supply.mjs';
export {MAX_SUPPLY};
export function createLedger({mint,network,minBurnRaw,maxSupplyRaw,decimals}) {
 if(typeof mint!=='string'||!mint||network!=='test') throw Error('invalid configuration or mainnet disabled');
 const cap=validateSupply({decimals,maxSupplyRaw,minBurnRaw});
 const burns=new Map(), certificates=new Map(), ids=new Set(); let total=0n;
 return {
 recordBurn(b) {
  if(!b || b.mint!==mint || b.network!==network || b.finalized!==true || b.success!==true || b.ownerSigned!==true || typeof b.signature!=='string' || !b.signature || typeof b.recipient!=='string' || !b.recipient || typeof b.amount!=='bigint' || b.amount<minBurnRaw || b.balanceDelta!==b.amount) throw Error('invalid burn evidence');
  if(burns.has(b.signature)) throw Error('duplicate burn');
  if(total+b.amount>cap) throw Error('supply exceeded');
  burns.set(b.signature,Object.freeze({...b})); total+=b.amount;
 },
 recordCertificate(c) {
  const b=burns.get(c?.burn);
  if(!b || c.finalized!==true || c.amount!==b.amount || c.recipient!==b.recipient || typeof c.id!=='string' || !c.id || certificates.has(c.burn) || ids.has(c.id)) throw Error('invalid certificate');
  certificates.set(c.burn,Object.freeze({...c})); ids.add(c.id);
 },
 snapshot(){return {burned:total,certified:[...certificates.values()].reduce((a,c)=>a+c.amount,0n),pending:burns.size-certificates.size};}
 };
}
