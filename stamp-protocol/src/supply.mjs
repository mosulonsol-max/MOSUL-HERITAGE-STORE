export const MAX_SUPPLY = 1_000_000n;
export function supplyCapRaw(decimals) {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 9) throw Error('invalid decimals');
  return MAX_SUPPLY * 10n ** BigInt(decimals);
}
export function validateSupply({decimals, maxSupplyRaw, minBurnRaw}) {
  const cap = supplyCapRaw(decimals);
  if (maxSupplyRaw !== cap || typeof minBurnRaw !== 'bigint' || minBurnRaw <= 0n || minBurnRaw > cap) throw Error('invalid supply configuration');
  return cap;
}
