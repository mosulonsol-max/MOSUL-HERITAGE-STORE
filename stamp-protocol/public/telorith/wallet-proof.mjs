export function readChallenge(fragment, now = Date.now()) {
  const params = new URLSearchParams(fragment.slice(1));
  const address = params.get('address');
  const role = params.get('role');
  const nonce = params.get('nonce');
  const issuedAtText = params.get('issuedAt');
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address ?? '') ||
      !['founder', 'treasury'].includes(role) ||
      !/^[a-f0-9]{64}$/.test(nonce ?? '') || !/^\d{13}$/.test(issuedAtText ?? '')) {
    throw Error('Open the proof link supplied for this wallet.');
  }
  const issuedAt = Number(issuedAtText);
  const expiresAt = issuedAt + 15 * 60_000;
  if (now < issuedAt || now >= expiresAt) throw Error('This proof link expired or the device clock is incorrect.');
  const message = [
    'TELORITH wallet-control proof v1', 'This message moves no funds and does not authorize issuance.',
    'mainnet-beta', role, address, new Date(issuedAt).toISOString(), new Date(expiresAt).toISOString(), nonce,
  ].join('\n');
  return { address, role, nonce, issuedAt, expiresAt, message };
}

export async function signProof(wallet, challenge, now = Date.now()) {
  if (now < challenge.issuedAt || now >= challenge.expiresAt) throw Error('This proof link has expired.');
  if (!wallet || typeof wallet.connect !== 'function' || typeof wallet.signMessage !== 'function') {
    throw Error('Open this link in the in-app browser of the specified wallet.');
  }
  const connection = await wallet.connect();
  const address = (connection?.publicKey ?? wallet.publicKey)?.toString();
  if (address !== challenge.address) throw Error('Switch to the wallet address shown above before signing.');
  const signed = await wallet.signMessage(new TextEncoder().encode(challenge.message), 'utf8');
  const signature = signed?.signature ?? signed;
  if (!(signature instanceof Uint8Array) || signature.length !== 64) throw Error('Unexpected wallet signature format.');
  return { challenge, signature: btoa(String.fromCharCode(...signature)) };
}

if (typeof document !== 'undefined') {
  const status = document.getElementById('status');
  const button = document.getElementById('sign');
  try {
    const challenge = readChallenge(location.hash);
    const label = challenge.role === 'founder' ? 'OKX Wallet' : 'Phantom';
    const provider = () => challenge.role === 'founder' ? window.okxwallet?.solana : window.phantom?.solana;
    document.getElementById('message').textContent = challenge.message;
    status.textContent = 'Open this proof link inside ' + label + ' and verify the address before signing.';
    button.disabled = false;
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        const proof = await signProof(provider(), challenge);
        document.getElementById('proof').value = JSON.stringify(proof);
        status.textContent = 'Signed. Copy and return the proof.';
      } catch (error) {
        status.textContent = error instanceof Error ? error.message : 'The wallet request did not complete.';
        button.disabled = false;
      }
    });
  } catch (error) {
    status.textContent = error.message;
  }
}
