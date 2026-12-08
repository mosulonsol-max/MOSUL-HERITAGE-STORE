import {supplyCapRaw} from './supply.mjs';
const MEMO_PROGRAM='MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
const TOKEN_PROGRAMS=new Set(['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA','TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb']);
const uint=x=>{if(typeof x!=='string'||!/^\d{1,20}$/.test(x))throw Error('invalid raw amount');const n=BigInt(x);if(n>18446744073709551615n)throw Error('raw amount overflow');return n;};
export async function readFinalizedBurn({rpc,signature,mint,program,decimals,network,minBurnRaw,startSlot=0,validateRecipient,expectedGenesisHash}) {
 const cap=supplyCapRaw(decimals);
 if(network!=='test'||typeof rpc!=='function'||typeof validateRecipient!=='function'||!TOKEN_PROGRAMS.has(program)||typeof mint!=='string'||!mint||typeof signature!=='string'||!signature||typeof expectedGenesisHash!=='string'||!expectedGenesisHash||typeof minBurnRaw!=='bigint'||minBurnRaw<=0n||minBurnRaw>cap||!Number.isSafeInteger(startSlot)||startSlot<0)throw Error('invalid test configuration');
 if(await rpc('getGenesisHash')!==expectedGenesisHash)throw Error('chain mismatch');
 const status=(await rpc('getSignatureStatuses',[[signature],{searchTransactionHistory:true}]))?.value?.[0];
 if(!status||status.confirmationStatus!=='finalized'||status.err!==null||!Number.isSafeInteger(status.slot)||status.slot<startSlot)throw Error('not finalized');
 const tx=await rpc('getTransaction',[signature,{encoding:'jsonParsed',commitment:'finalized',maxSupportedTransactionVersion:0}]);
 if(!tx||!tx.meta||tx.meta.err!==null||tx.slot!==status.slot||tx.transaction?.signatures?.[0]!==signature)throw Error('missing or failed transaction');
 const msg=tx.transaction.message,top=msg.instructions,inner=(tx.meta.innerInstructions??[]).flatMap(x=>x.instructions);
 const burns=[...top,...inner].filter(x=>['burn','burnChecked'].includes(x.parsed?.type)&&x.parsed.info?.mint===mint);
 if(burns.length!==1||!top.includes(burns[0])||burns[0].programId!==program)throw Error('ambiguous burn');
 const info=burns[0].parsed.info,amount=uint(info.tokenAmount?.amount??info.amount);
 if(amount<minBurnRaw||amount>cap||(info.tokenAmount&&info.tokenAmount.decimals!==decimals))throw Error('invalid burn amount');
 const idx=msg.accountKeys.findIndex(k=>k.pubkey===info.account);
 if(idx<0)throw Error('missing account');
 const pre=tx.meta.preTokenBalances?.filter(x=>x.accountIndex===idx&&x.mint===mint),post=tx.meta.postTokenBalances?.filter(x=>x.accountIndex===idx&&x.mint===mint);
 if(pre?.length!==1||post?.length!==1)throw Error('ambiguous balances');
 const a=pre[0],b=post[0];
 if(!a.owner||a.owner!==info.authority||b.owner!==a.owner||a.programId!==program||b.programId!==program||a.uiTokenAmount.decimals!==decimals||b.uiTokenAmount.decimals!==decimals||!msg.accountKeys.some(k=>k.pubkey===a.owner&&k.signer===true))throw Error('owner evidence missing');
 const delta=uint(a.uiTokenAmount.amount)-uint(b.uiTokenAmount.amount);
 if(delta!==amount)throw Error('balance mismatch');
 const memos=[...top,...inner].filter(x=>x.program==='spl-memo'||x.programId===MEMO_PROGRAM);
 if(memos.length!==1||!top.includes(memos[0])||memos[0].programId!==MEMO_PROGRAM||typeof memos[0].parsed!=='string'||await validateRecipient(memos[0].parsed,network)!==true)throw Error('invalid recipient');
 return {mint,network,signature,amount,balanceDelta:delta,recipient:memos[0].parsed,finalized:true,success:true,ownerSigned:true};
}
