import { performance } from 'node:perf_hooks';

const inputMint = 'So11111111111111111111111111111111111111112';
const outputMint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const providers = [
  ['Jupiter', 'https://api.jup.ag/swap/v2/order'],
  ['Raydium', 'https://transaction-v1.raydium.io/compute/swap-base-in'],
];

async function observe([provider, endpoint], amount) {
  const url = new URL(endpoint);
  url.search = new URLSearchParams({ inputMint, outputMint, amount, slippageBps: '50' });
  if (provider === 'Raydium') url.searchParams.set('txVersion', 'V0');
  const requestedAt = new Date().toISOString();
  const start = performance.now();
  try {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return { provider, endpoint, requestedAt, httpStatus: response.status };
    const body = await response.json();
    const quote = provider === 'Raydium' ? body.data : body;
    const actualInput = quote?.inAmount ?? quote?.inputAmount;
    const output = quote?.outAmount ?? quote?.outputAmount;
    if (actualInput !== amount || quote?.inputMint !== inputMint || quote.outputMint !== outputMint ||
        !/^[1-9]\d*$/.test(output ?? '') || !/^[1-9]\d*$/.test(quote.otherAmountThreshold ?? '') ||
        BigInt(quote.otherAmountThreshold) > BigInt(output)) {
      return { provider, endpoint, requestedAt, error: 'missing or mismatched quote' };
    }
    return { provider, endpoint, requestedAt, actualInput, output, minimumOutput: quote.otherAmountThreshold,
      returnedSlippageBps: quote.slippageBps, quoteLatencyMs: Math.round(performance.now() - start) };
  } catch (error) {
    return { provider, endpoint, requestedAt, error: error.name };
  }
}

const samples = [];
for (const amount of ['10000000', '100000000', '1000000000']) {
  samples.push({ amount, observations: await Promise.all(providers.map(provider => observe(provider, amount))) });
}
const pairedObservations = samples.filter(sample => sample.observations.every(quote => quote.output)).length;
console.log(JSON.stringify({ observedAt: new Date().toISOString(), network: 'Solana mainnet read-only quotes',
  inputMint, outputMint, requestedSlippageBps: 50, pairedObservations, samples }, null, 2));
if (pairedObservations !== samples.length) process.exitCode = 1;
