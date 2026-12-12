const integer = /^(0|[1-9][0-9]{0,19})$/;
const u64Max = 18_446_744_073_709_551_615n;
const validAmount = value => typeof value === 'string' && integer.test(value) && BigInt(value) <= u64Max;

export async function choosePaymentRoute({ invoice, quotes, suggest, clock = Date.now, limitMs = 250 }) {
  if (!Number.isSafeInteger(limitMs) || limitMs < 1 || limitMs > 1000) throw Error('Invalid routing deadline');
  if (![invoice.net, invoice.fee, invoice.maxInput].every(validAmount) ||
      BigInt(invoice.net) === 0n || BigInt(invoice.maxInput) === 0n ||
      typeof invoice.destination !== 'string' || typeof invoice.outputMint !== 'string') throw Error('Invalid invoice terms');
  const candidates = quotes.filter(quote=> quote && [quote.input,quote.minOutput,quote.net,quote.fee].every(validAmount) &&
    BigInt(quote.input) > 0n && BigInt(quote.input) <= BigInt(invoice.maxInput) &&
    BigInt(quote.minOutput) >= BigInt(invoice.net)+BigInt(invoice.fee) &&
    quote.net === invoice.net && quote.fee === invoice.fee &&
    quote.outputMint === invoice.outputMint && quote.destination === invoice.destination &&
    typeof quote.id === 'string' && Number.isSafeInteger(quote.expires) && quote.expires > clock()).map(quote=>({ ...quote }));
  let selectedId;
  if (suggest && candidates.length > 0) {
    const controller=new AbortController();
    let timer;
    try {
      const deadline = new Promise(resolve => {
        timer = setTimeout(() => { resolve(undefined); controller.abort(); }, limitMs);
      });
      const selection = await Promise.race([
        deadline, Promise.resolve().then(()=>suggest(candidates.map(({id,input})=>({id,input})),controller.signal)),
      ]);
      selectedId = selection;
    } catch {
      // An advisory provider cannot block the classical routing decision.
    } finally {
      clearTimeout(timer);
    }
  }
  const now = clock();
  const valid=candidates.filter(quote=>quote.expires>now);
  valid.sort(compareInput);
  const best = valid[0];
  if (!best) return { mode:'unavailable' };
  const matches = typeof selectedId === 'string' ? valid.filter(quote=>quote.id===selectedId) : [];
  if (matches.length === 1 && matches[0].input === best.input) return { mode:'advisory', quote:matches[0] };
  return { mode:'classical',quote:best };
}

export function compareInput(left,right) {
  return BigInt(left.input)<BigInt(right.input)?-1:BigInt(left.input)>BigInt(right.input)?1:0;
}
