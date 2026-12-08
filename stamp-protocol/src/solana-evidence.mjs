// Fail closed: RPC evidence is accepted only from a configured trusted endpoint.
export async function readFinalizedBurn({rpc,signature,mint,program,decimals,network,minBurnRaw,startSlot=0,validateRecipient}) {
 if(typeof validateRecipient!=='function') throw Error('recipient validator required');
 const tx=await rpc('getTransaction',[signature,{encoding:'jsonParsed',commitment:'finalized',maxSupportedTransactionVersion:0}]);
 if(!tx || !tx.meta || tx.meta.err!==null || tx.slot<startSlot || tx.transaction.signatures[0]!==signature) throw Error('missing or failed transaction');
 const msg=tx.transaction.message, top=msg.instructions, inner=(tx.meta.innerInstructions??[]).flatMap(x=>x.instructions);
 const isBurn=x=>['burn','burnChecked'].includes(x.parsed?.type)&&x.parsed.info?.mint===mint;
 const burns=[...top,...inner].filter(isBurn);
 if(burns.length!==1 || !top.includes(burns[0]) || burns[0].programId!==program) throw Error('ambiguous burn');
 const info=burns[0].parsed.info;
 const raw=info.tokenAmount?.amount??info.amount;
 if(typeof raw!=='string'||!/^[0-9]+$/.test(raw)) throw Error('invalid amount');
 const amount=BigInt(raw);
 if(amount<minBurnRaw || (info.tokenAmount && info.tokenAmount.decimals!==decimals)) throw Error('invalid burn amount');
 const idx=msg.accountKeys.findIndex(k=>k.pubkey===info.account);
 const pre=tx.meta.preTokenBalances?.find(x=>x.accountIndex===idx&&x.mint===mint);
 const post=tx.meta.postTokenBalances?.find(x=>x.accountIndex===idx&&x.mint===mint);
 if(!pre || !post || pre.owner!==info.authority || pre.uiTokenAmount.decimals!==decimals || post.uiTokenAmount.decimals!==decimals || !msg.accountKeys.some(k=>k.pubkey===pre.owner&&k.signer===true)) throw Error('owner evidence missing');
 const delta=BigInt(pre.uiTokenAmount.amount)-BigInt(post.uiTokenAmount.amount);
 if(delta!==amount) throw Error('balance mismatch');
 const memos=[...top,...inner].filter(x=>x.program==='spl-memo');
 if(memos.length!==1 || typeof memos[0].parsed!=='string' || !validateRecipient(memos[0].parsed,network)) throw Error('invalid recipient');
 return {mint,network,signature,amount,balanceDelta:delta,recipient:memos[0].parsed,finalized:true,success:true,ownerSigned:true};
}
