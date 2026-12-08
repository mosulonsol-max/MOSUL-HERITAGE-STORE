import { MAX_SUPPLY } from './supply.mjs';
import { createRpc } from './rpc.mjs';

const tokenProgram = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const networks = {
  devnet: ['https://api.devnet.solana.com', 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'],
  'mainnet-beta': ['https://api.mainnet-beta.solana.com', '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'],
};
const addressFormat = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const decimals = 6;
const capRaw = MAX_SUPPLY * 10n ** BigInt(decimals);

export function createMintReader({ address, network, rpc, clock = Date.now } = {}) {
  if (!address && !network) return async () => ({ state: 'not-configured' });
  if (typeof address !== 'string' || !addressFormat.test(address) || !Object.hasOwn(networks, network)) {
    throw new Error('Invalid QSTAMP mint configuration');
  }
  const [endpoint, genesis] = networks[network];
  const request = rpc ?? createRpc(endpoint, { timeoutMs: 3500 });
  let previous;
  let pending;

  async function read() {
    const checkedAt = new Date(clock()).toISOString();
    const base = { address, network, checkedAt };
    try {
      const [chain, account] = await Promise.all([
        request('getGenesisHash'),
        request('getAccountInfo', [address, { encoding: 'jsonParsed', commitment: 'finalized' }]),
      ]);
      if (chain !== genesis) return { ...base, state: 'mismatch', reason: 'wrong-network' };
      const mint = account?.value;
      const parsed = mint?.data?.parsed;
      const info = parsed?.info;
      if (mint?.owner !== tokenProgram || parsed?.type !== 'mint' || info?.isInitialized !== true ||
          info.decimals !== decimals || typeof info.supply !== 'string' || !/^\d{1,20}$/.test(info.supply) ||
          !Number.isSafeInteger(account?.context?.slot) || account.context.slot < 0) {
        return { ...base, state: 'mismatch', reason: 'unexpected-mint-account' };
      }
      const supply = BigInt(info.supply);
      if (info.mintAuthority !== null || supply > capRaw) {
        return { ...base, state: 'mismatch', reason: 'issuance-policy' };
      }
      return {
        ...base, state: 'verified', decimals, supplyRaw: supply.toString(),
        atConfiguredCap: supply === capRaw, slot: account.context.slot,
        freezeAuthority: typeof info.freezeAuthority === 'string' ? info.freezeAuthority : null,
      };
    } catch {
      return { ...base, state: 'unavailable' };
    }
  }

  return () => {
    if (previous && clock() < previous.expires) return Promise.resolve(previous.result);
    pending ??= read().then(result => {
      previous = { result, expires: clock() + 15_000 };
      return result;
    }).finally(() => { pending = undefined; });
    return pending;
  };
}
