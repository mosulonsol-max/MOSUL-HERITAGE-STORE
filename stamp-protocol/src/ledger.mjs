// Independent domain model. Inputs must be authenticated by chain adapters before use.
export const MAX_SUPPLY = 1000000n;
export function createLedger({mint,network,minBurnRaw,maxSupplyRaw}) {
 if(!mint || !['test','main'].includes(network) || typeof minBurnRaw !== 'bigint' || minBurnRaw<=0n || typeof maxSupplyRaw !== 'bigint' || maxSupplyRaw<minBurnRaw) throw Error('invalid configuration');
 const burns=new Map(), certificates=new Map(); let total=0n;
 return {
 recordBurn(b) {
  if(!b || b.mint!==mint || b.network!==network || b.finalized!==true || b.success!==true || b.ownerSigned!==true || typeof b.signature!=='string' || !b.signature || typeof b.recipient!=='string' || !b.recipient || typeof b.amount!=='bigint' || b.amount<minBurnRaw || b.balanceDelta!==b.amount) throw Error('invalid burn evidence');
  if(burns.has(b.signature)) throw Error('duplicate burn');
  if(total+b.amount>maxSupplyRaw) throw Error('supply exceeded');
  burns.set(b.signature,Object.freeze({...b})); total+=b.amount;
 },
 recordCertificate(c) {
  const b=burns.get(c?.burn);
  if(!b || c.finalized!==true || c.amount!==b.amount || c.recipient!==b.recipient || typeof c.id!=='string' || !c.id || certificates.has(c.burn) || [...certificates.values()].some(x=>x.id===c.id)) throw Error('invalid certificate');
  certificates.set(c.burn,Object.freeze({...c}));
 },
 snapshot(){return {burned:total,certified:[...certificates.values()].reduce((a,c)=>a+c.amount,0n),pending:burns.size-certificates.size};}
 };
}
