import { address, appendTransactionMessageInstructions, compileTransaction, createNoopSigner,
  createTransactionMessage, generateKeyPairSigner, getAddressEncoder, getProgramDerivedAddress,
  getBase58Decoder, getPublicKeyFromAddress, getTransactionDecoder, getTransactionEncoder, partiallySignTransactionWithSigners,
  setTransactionMessageFeePayerSigner, setTransactionMessageLifetimeUsingBlockhash,
  setTransactionMessageComputeUnitLimit, setTransactionMessageLoadedAccountsDataSizeLimit, verifySignature } from '@solana/kit';
import { getCreateAccountInstruction } from '@solana-program/system';
import { AuthorityType, getCreateAssociatedTokenInstructionAsync, getInitializeMint2Instruction,
  getMintToCheckedInstruction, getSetAuthorityInstruction, TOKEN_PROGRAM_ADDRESS } from '@solana-program/token';
import { getWallets } from '@wallet-standard/app';

const endpoint = '/api/telorith/issuance-review';
const submissionEndpoint = 'https://solana-rpc.publicnode.com';
const metadataProgram = address('metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s');
const system = address('11111111111111111111111111111111');
const sysvar = address('Sysvar1nstructions1111111111111111111111111');
const encodeAddress = getAddressEncoder();
const cap = 14_000_000;
const options = { commitment: 'confirmed' };
const chain = 'solana:mainnet';
const metaBeforeCreator = 'KgAIAAAAVEVMT1JJVEgFAAAAVExSVEiaAAAAaHR0cHM6Ly9yYXcuZ2l0aHVidXNlcmNvbnRlbnQuY29tL21vc3Vsb25zb2wtbWF4L01PU1VMLUhFUklUQUdFLVNUT1JFL2IzNmVhMmRhMWM3NTQxMmY4N2IwM2E4NDNiODZhMjMzNjk3ZTM0YmQvc3RhbXAtcHJvdG9jb2wvdGVsb3JpdGgtdG9rZW4tbWV0YWRhdGEuanNvbgAAAQEAAAA=';
const metaAfterCreator = 'AWQAAQIAAAAAAQYA';
const asBytes = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));
const base64 = value => btoa(String.fromCharCode(...value));

async function rpc(method, params = [], url = endpoint) {
  const response = await fetch(url, { method:'POST', headers:{'content-type':'application/json'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method,params}), signal:AbortSignal.timeout(12000),redirect:'error' });
  if (!response.ok) throw Error('Solana RPC unavailable. Try again.');
  const json = await response.json();
  if (json.id !== 1 || json.error || !Object.hasOwn(json,'result')) throw Error(method + ' failed.');
  return json.result;
}

export async function prepare(founder, treasury, version = 0) {
  const [genesis,mintRent,ataRent,before] = await Promise.all([
    rpc('getGenesisHash'),rpc('getMinimumBalanceForRentExemption',[82,options]),
    rpc('getMinimumBalanceForRentExemption',[165,options]),rpc('getBalance',[treasury,options]),
  ]);
  if (genesis !== '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d') throw Error('Unexpected Solana network.');
  const payer = createNoopSigner(treasury);
  const mint = await generateKeyPairSigner();
  const [metadata] = await getProgramDerivedAddress({programAddress:metadataProgram,
    seeds:['metadata',encodeAddress.encode(metadataProgram),encodeAddress.encode(mint.address)]});
  const meta = (address, role) => ({ address, role });
  const data = Uint8Array.from([...asBytes(metaBeforeCreator),...encodeAddress.encode(treasury),...asBytes(metaAfterCreator)]);
  const ata = await Promise.all([founder,treasury].map(owner =>
    getCreateAssociatedTokenInstructionAsync({payer,owner,mint:mint.address,tokenProgram:TOKEN_PROGRAM_ADDRESS})));
  const instructions = [
    getCreateAccountInstruction({payer,newAccount:mint,lamports:BigInt(mintRent),space:82n,programAddress:TOKEN_PROGRAM_ADDRESS}),
    getInitializeMint2Instruction({mint:mint.address,decimals:6,mintAuthority:treasury}),
    {programAddress:metadataProgram,accounts:[
      meta(metadata,1),meta(metadataProgram,0),meta(mint.address,1),meta(treasury,2),meta(treasury,3),
      meta(treasury,2),meta(system,0),meta(sysvar,0),meta(metadataProgram,0)],data},
    ...ata,...[100_000_000_000n,900_000_000_000n].map((amount,index)=>getMintToCheckedInstruction({
      mint:mint.address,token:ata[index].accounts[1].address,mintAuthority:payer,amount,decimals:6})),
    getSetAuthorityInstruction({owned:mint.address,owner:payer,authorityType:AuthorityType.MintTokens,newAuthority:null}),
  ];
  const block = (await rpc('getLatestBlockhash',[options])).value;
  let message = createTransactionMessage({version});
  if (version === 1) {
    message = setTransactionMessageComputeUnitLimit(300_000, message);
    message = setTransactionMessageLoadedAccountsDataSizeLimit(16 * 1024 * 1024, message);
  }
  message = setTransactionMessageFeePayerSigner(payer,message);
  message = setTransactionMessageLifetimeUsingBlockhash({blockhash:block.blockhash,lastValidBlockHeight:BigInt(block.lastValidBlockHeight)},message);
  message = appendTransactionMessageInstructions(instructions,message);
  const unsigned = compileTransaction(message);
  const feeMessage = base64(unsigned.messageBytes);
  const [fee,sim] = await Promise.all([
    rpc('getFeeForMessage',[feeMessage,options]),
    rpc('simulateTransaction',[base64(getTransactionEncoder().encode(unsigned)),{...options,encoding:'base64',sigVerify:false,
      accounts:{encoding:'base64',addresses:[mint.address,...ata.map(ix=>ix.accounts[1].address),treasury,metadata]}}]),
  ]);
  if (sim.value.err !== null || !Number.isSafeInteger(fee.value)) throw Error('On-chain preview failed. No signing request was sent.');
  const accounts = sim.value.accounts;
  if (accounts?.length !== 5 || accounts[4]?.owner !== metadataProgram || accounts.slice(0,3).some(row=>row?.owner!==TOKEN_PROGRAM_ADDRESS) || !accounts[3]) {
    throw Error('Preview did not return the expected accounts.');
  }
  const after = await rpc('getBalance',[treasury,{...options,minContextSlot:sim.context.slot}]);
  const cost = after.value - accounts[3].lamports;
  if (before.value !== after.value || !Number.isSafeInteger(cost) || cost < fee.value+mintRent+2*ataRent || cost>cap) {
    throw Error('Unable to confirm cost within the approved 0.014 SOL ceiling.');
  }
  const buffers = accounts.slice(0,3).map(row=>asBytes(row.data[0]));
  const [mintData,founderData,treasuryData] = buffers.map(bytes=>new DataView(bytes.buffer));
  const matches = (bytes, offset, value) => base64(bytes.subarray(offset,offset+32))===base64(encodeAddress.encode(value));
  if (mintData.getBigUint64(36,true)!==1_000_000_000_000n || mintData.getUint8(44)!==6 ||
      mintData.getUint32(0,true)!==0 || mintData.getUint32(46,true)!==0 ||
      founderData.getBigUint64(64,true)!==100_000_000_000n || treasuryData.getBigUint64(64,true)!==900_000_000_000n ||
      !matches(buffers[1],32,founder)||!matches(buffers[2],32,treasury)) throw Error('Preview allocation mismatch.');
  const metaBytes=asBytes(accounts[4].data[0]);
  if (!matches(metaBytes,1,treasury) || !matches(metaBytes,33,mint.address)) throw Error('Preview metadata authority mismatch.');
  const metaView=new DataView(metaBytes.buffer);
  let offset=65;
  const readText=()=>{
    const size=metaView.getUint32(offset,true);
    offset+=4;
    if (size>200 || offset+size>metaBytes.length) throw Error('Invalid metadata text length.');
    const text=new TextDecoder().decode(metaBytes.subarray(offset,offset+size)).replace(/\0+$/, '');
    offset+=size;
    return text;
  };
  if (readText()!=='TELORITH' || readText()!=='TLRTH' ||
      readText()!=='https://raw.githubusercontent.com/mosulonsol-max/MOSUL-HERITAGE-STORE/b36ea2da1c75412f87b03a843b86a233697e34bd/stamp-protocol/telorith-token-metadata.json') {
    throw Error('Preview metadata identity mismatch.');
  }
  return { transaction:unsigned, wire:getTransactionEncoder().encode(unsigned), mint:mint.address, mintSigner:mint, cost,
    lastValidBlockHeight:block.lastValidBlockHeight };
}

export async function completeWalletSignature(pending, signedTransaction, treasury) {
  const signed = getTransactionDecoder().decode(signedTransaction);
  if (base64(signed.messageBytes) !== base64(pending.transaction.messageBytes)) {
    throw Error('Phantom returned a different message. Nothing was submitted.');
  }
  const signature = signed.signatures[treasury];
  if (!signature || !await verifySignature(await getPublicKeyFromAddress(treasury), signature, signed.messageBytes)) {
    throw Error('Missing or invalid treasury signature. Nothing was submitted.');
  }
  const complete = await partiallySignTransactionWithSigners([pending.mintSigner], signed);
  return { txid:getBase58Decoder().decode(signature), wire:getTransactionEncoder().encode(complete) };
}

export async function checkPreviousAttempt(proof, request = rpc) {
  if (proof?.signature) return 'signature-recorded';
  if (!Number.isSafeInteger(proof?.lastValidBlockHeight) || proof.lastValidBlockHeight < 0) {
    throw Error('Missing previous transaction expiry.');
  }
  const mint = address(proof.mint);
  const finalized = await request('getEpochInfo');
  if (!Number.isSafeInteger(finalized?.blockHeight) || !Number.isSafeInteger(finalized?.absoluteSlot)) {
    throw Error('Invalid finalized Mainnet response.');
  }
  if (finalized.blockHeight <= proof.lastValidBlockHeight) return 'still-live';
  const account = await request('getAccountInfo',[mint,{minContextSlot:finalized.absoluteSlot}]);
  if (!Number.isSafeInteger(account?.context?.slot) || account.context.slot < finalized.absoluteSlot ||
      !Object.hasOwn(account,'value')) throw Error('Stale finalized account check.');
  return account.value === null ? 'safe-to-prepare' : 'mint-exists';
}

if (typeof document !== 'undefined') {
  const wallets = getWallets();
  const status = document.getElementById('status');
  const prepareButton = document.getElementById('prepare');
  const signButton = document.getElementById('sign');
  const output = document.getElementById('review');
  const receipt = document.getElementById('receipt');
  const recover = document.getElementById('check-previous');
  const attemptKey = 'telorith-mainnet-issuance-v1';
  const params = new URLSearchParams(location.hash.slice(1));
  let pending;
  let chosen;
  try {
    const founder = address(params.get('founder'));
    const treasury = address(params.get('treasury'));
    if (founder===treasury) throw Error('The founder and treasury must be distinct.');
    const previous = JSON.parse(localStorage.getItem(attemptKey) ?? 'null');
    if (previous) {
      status.textContent = 'An issuance attempt is already recorded. Check the saved mint before trying again.';
      output.textContent = 'Mint: ' + previous.mint + (previous.signature ? '\nTransaction: ' + previous.signature : '');
      if (previous.signature) {
        receipt.href='https://explorer.solana.com/tx/'+previous.signature;
        receipt.hidden=false;
      }
    }
    prepareButton.disabled = Boolean(previous);
    recover.hidden = !previous || Boolean(previous.signature);
    recover.onclick = async () => {
      recover.disabled = true;
      try {
        const saved = localStorage.getItem(attemptKey);
        const result = await checkPreviousAttempt(JSON.parse(saved ?? 'null'));
        if (result === 'safe-to-prepare') {
          if (localStorage.getItem(attemptKey) !== saved) throw Error('Attempt changed. Reload this page.');
          localStorage.removeItem(attemptKey);
          pending = undefined;
          signButton.disabled = true;
          prepareButton.disabled = false;
          recover.hidden = true;
          status.textContent = 'The previous transaction expired and its mint does not exist. You may prepare a new review.';
        } else if (result === 'still-live') {
          status.textContent = 'The previous transaction can still land. Check again after expiration.';
        } else {
          status.textContent = 'A mint or transaction was found. Verify it before doing anything else.';
        }
      } catch(error) {
        status.textContent = error.message;
      } finally {
        recover.disabled = false;
      }
    };
    prepareButton.onclick = async () => {
      prepareButton.disabled = true;
      try {
        const wallet = wallets.get().find(wallet=>wallet.name==='Phantom' &&
          wallet.features['standard:connect'] && wallet.features['solana:signTransaction']);
        if (!wallet) throw Error('Open this page inside a Phantom browser with Solana Wallet Standard signing.');
        const connected = await wallet.features['standard:connect'].connect();
        const account = connected.accounts.find(account=>account.address===treasury && account.chains.includes(chain));
        if (!account) throw Error('Switch Phantom to the authorized treasury wallet.');
        chosen = { wallet,account };
        status.textContent = 'Checking the exact message on Solana Mainnet.';
        const versions = wallet.features['solana:signTransaction'].supportedTransactionVersions;
        const version = versions?.includes(1) ? 1 : 0;
        if (!versions?.includes(version)) throw Error('This wallet does not advertise a supported Solana transaction version.');
        pending = await prepare(founder,treasury,version);
        output.textContent = [
          'TELORITH / TLRTH · Solana Mainnet','Proposed mint: '+pending.mint,
          '100,000 TLRTH → '+founder,'900,000 TLRTH → '+treasury,
          'Simulated debit: '+(pending.cost/1e9).toFixed(9)+' SOL',
          'No freeze authority. Mint authority permanently revoked on execution.',
          'Metadata stays editable by the treasury.',
        ].join('\n');
        status.textContent = 'Review the exact transaction. The Issue button requests Phantom approval, then submits to Mainnet if approved.';
        signButton.disabled = false;
      } catch(error) {
        status.textContent = error.message;
        prepareButton.disabled = false;
      }
    };
    signButton.onclick = async () => {
      signButton.disabled = true;
      try {
        const height = await rpc('getBlockHeight',[options]);
        if (height+10>=pending.lastValidBlockHeight) throw Error('Blockhash is expiring. Prepare a fresh review.');
        if (localStorage.getItem(attemptKey)) throw Error('An issuance attempt is already recorded.');
        localStorage.setItem(attemptKey,JSON.stringify({mint:pending.mint,lastValidBlockHeight:pending.lastValidBlockHeight}));
        const [{ signedTransaction }] = await chosen.wallet.features['solana:signTransaction'].signTransaction({
          account:chosen.account,chain,transaction:pending.wire,
        });
        const { txid, wire } = await completeWalletSignature(pending,signedTransaction,treasury);
        localStorage.setItem(attemptKey,JSON.stringify({mint:pending.mint,signature:txid}));
        receipt.href='https://explorer.solana.com/tx/'+txid;
        receipt.hidden=false;
        output.textContent += '\nTransaction: '+txid;
        const submitted = await rpc('sendTransaction', [base64(wire), {
          encoding:'base64',skipPreflight:false,preflightCommitment:'confirmed',maxRetries:0,
        }], submissionEndpoint);
        if (submitted !== txid) throw Error('RPC returned an unexpected transaction signature.');
        status.textContent = 'Submitted to Mainnet. Confirm finalization in the explorer.';
      } catch(error) {
        status.textContent = error.message;
        if (localStorage.getItem(attemptKey)) {
          status.textContent += ' Check the saved mint before any retry.';
            recover.hidden = false;
        } else {
          prepareButton.disabled=false;
        }
      }
    };
  } catch {
    status.textContent = 'Open the private review link supplied for this issuance.';
  }
}
