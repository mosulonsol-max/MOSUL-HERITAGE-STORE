import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { choosePaymentRoute } from './payment-route-policy.mjs';

const key = /^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,127}$/;
const amount = /^[1-9][0-9]{0,18}$/;
const isKey = value => typeof value === 'string' && key.test(value);
const isAmount = value => typeof value === 'string' && amount.test(value);
const reject = message => { throw Error(message); };

async function quoteWithDeadline(adapter, terms, id) {
  const controller = new AbortController();
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(() => adapter.quote(terms, id, controller.signal)),
      new Promise((_, fail) => {
        timer = setTimeout(() => {
          controller.abort();
          fail(Error('Quote timed out'));
        }, 500);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export function openUpse({ path = ':memory:', assets, adapters, providers, clock: readTime = Date.now, suggest }) {
  const pending = new Map();
  let lastTime = 0;
  function clock(floor = 0) {
    const time = readTime();
    if (!Number.isSafeInteger(time) || time < lastTime ||
        !Number.isSafeInteger(floor) || time < floor) reject('Invalid or reversed clock');
    lastTime = time;
    return time;
  }
  const registry = new Map();
  const networks = new Map();
  for (const adapter of adapters) {
    if (!isKey(adapter.id) || networks.has(adapter.id) || adapter.environment !== 'simulation' ||
        typeof adapter.verify !== 'function') reject('Invalid simulation adapter');
    networks.set(adapter.id, adapter.verify.bind(adapter));
  }
  for (const item of assets) {
    if (!isKey(item.id) || !isKey(item.network) || registry.has(item.id) ||
        !Number.isInteger(item.decimals) || item.decimals < 0 || item.decimals > 24) reject('Invalid asset');
    registry.set(item.id, Object.freeze({ ...item }));
  }
  if (providers.length > 8 || new Set(providers.map(provider => provider.id)).size !== providers.length ||
      providers.some(provider => !isKey(provider.id) || provider.environment !== 'simulation' ||
        typeof provider.quote !== 'function' || typeof provider.settle !== 'function')) reject('Invalid simulation provider registry');
  const rails = new Map(providers.map(provider => [provider.id, {
    lookup: provider.lookup?.bind(provider),
    quote: provider.quote.bind(provider), settle: provider.settle.bind(provider),
  }]));
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS upse_invoice (
      id TEXT PRIMARY KEY, merchant TEXT NOT NULL, request TEXT NOT NULL, terms TEXT NOT NULL,
      state TEXT NOT NULL, route TEXT, deposit TEXT, settlement TEXT, UNIQUE(merchant,request)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS upse_dispatch (
      invoice TEXT PRIMARY KEY, owner TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS upse_evidence (
      network TEXT NOT NULL, proof TEXT NOT NULL, invoice TEXT NOT NULL,
      PRIMARY KEY(network,proof)
    ) STRICT;`);
  const claim = db.prepare(`INSERT INTO upse_dispatch(invoice,owner)
    SELECT id,? FROM upse_invoice WHERE id=? AND merchant=? AND state='paid'
    ON CONFLICT(invoice) DO NOTHING`);
  const outstanding=db.prepare('SELECT owner FROM upse_dispatch WHERE invoice=?');
  const release = db.prepare('DELETE FROM upse_dispatch WHERE invoice=? AND owner=?');
  const lookup = db.prepare('SELECT * FROM upse_invoice WHERE id=? AND merchant=?');
  const mark = db.prepare('INSERT INTO upse_evidence VALUES(?,?,?)');
  function find(merchant, id) {
    const row = lookup.get(id, merchant);
    if (!row) reject('Invoice unavailable');
    return row;
  }
  function view(row) {
    return { id: row.id, state: row.state, terms: JSON.parse(row.terms),
      route: JSON.parse(row.route), deposit: JSON.parse(row.deposit), settlement: JSON.parse(row.settlement) };
  }
  async function verify(asset, proof, expected) {
    if (!isKey(proof)) reject('Invalid proof reference');
    const evidence = await networks.get(asset.network)({ asset, proof, expected: Object.freeze({ ...expected }) });
    if (!evidence || evidence.finalized !== true || evidence.asset !== asset.id || evidence.network !== asset.network ||
        evidence.reference !== expected.reference || evidence.destination !== expected.destination ||
        evidence.amount !== expected.amount || !isKey(evidence.id)) reject('Settlement evidence mismatch');
    return { id: evidence.id, network: asset.network, asset: asset.id, amount: evidence.amount, destination: evidence.destination };
  }
  function transition(merchant, id, from, to, field, evidence, owner) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const row = find(merchant, id);
      if (row.state !== from) reject('Invoice state changed');
      mark.run(evidence.network, evidence.id, id);
      const update = field === 'deposit'
        ? "UPDATE upse_invoice SET state=?,deposit=? WHERE id=?"
        : "UPDATE upse_invoice SET state=?,settlement=? WHERE id=?";
      db.prepare(update).run(to, JSON.stringify(evidence), id);
      if (field === 'settlement' && !release.run(id,owner).changes) reject('Dispatch changed');
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  return {
    environment: 'simulation',
    create(merchant, request, terms) {
      if (![merchant, request, terms?.inputAsset, terms?.outputAsset, terms?.destination].every(isKey) ||
          ![terms?.net, terms?.maxInput].every(isAmount)) reject('Invalid invoice');
      for (const id of [terms.inputAsset, terms.outputAsset]) {
        if (!networks.has(registry.get(id)?.network)) reject('Asset has no verification adapter');
      }
      const normalized = JSON.stringify({ inputAsset: terms.inputAsset, outputAsset: terms.outputAsset,
        destination: terms.destination, net: terms.net, maxInput: terms.maxInput });
      db.prepare("INSERT INTO upse_invoice(id,merchant,request,terms,state) VALUES(?,?,?,?,'created') ON CONFLICT(merchant,request) DO NOTHING")
        .run(randomUUID(), merchant, request, normalized);
      const row = db.prepare('SELECT * FROM upse_invoice WHERE merchant=? AND request=?').get(merchant, request);
      if (row.terms !== normalized) reject('Invoice request id already used');
      return view(row);
    },
    inspect(merchant, id) { return view(find(merchant, id)); },
    async quote(merchant, id) {
      const row = find(merchant, id);
      if (row.state !== 'created') return view(row);
      const terms = Object.freeze(JSON.parse(row.terms));
      const quoted = await Promise.allSettled([...rails].map(async ([provider, adapter]) => {
        const q = await quoteWithDeadline(adapter, terms, id);
        if (!q || q.inputAsset !== terms.inputAsset || q.outputAsset !== terms.outputAsset ||
            !isKey(q.depositDestination) || !Array.isArray(q.legs) || q.legs.length < 1 || q.legs.length > 3 ||
            q.legs[0]?.from !== terms.inputAsset || q.legs.at(-1)?.to !== terms.outputAsset ||
            q.legs.some((leg, index) => !registry.has(leg?.from) || !registry.has(leg?.to) ||
              (index > 0 && q.legs[index - 1].to !== leg.from)) ||
            !isAmount(q.input) || !Array.isArray(q.fees) || q.fees.length > 8 ||
            q.fees.some(fee => !['network','provider','qstamp'].includes(fee?.kind) ||
              fee.asset !== terms.inputAsset || !isAmount(fee.amount))) reject('Invalid route');
        const feeTotal = q.fees.reduce((sum, fee) => sum + BigInt(fee.amount), 0n);
        if (feeTotal >= BigInt(q.input)) reject('Invalid route fee');
        return { id: provider, input: q.input, minOutput: q.minOutput, net: terms.net,
          fee: '0', outputMint: terms.outputAsset, destination: terms.destination, expires: q.expires,
          depositDestination: q.depositDestination, fees: q.fees.map(({ kind, asset, amount }) => ({ kind, asset, amount })),
          legs: q.legs.map(({ from, to }) => ({ from, to })) };
      }));
      const quotes = quoted.filter(result => result.status === 'fulfilled').map(result => result.value);
      const decision = await choosePaymentRoute({ invoice: { ...terms, fee: '0', outputMint: terms.outputAsset }, quotes, clock, suggest });
      const quotedAt = clock();
      if (!decision.quote || decision.quote.expires <= quotedAt) reject('No executable route');
      db.prepare("UPDATE upse_invoice SET state='quoted',route=? WHERE id=? AND state='created'").run(JSON.stringify({ ...decision.quote, quotedAt }), id);
      return view(find(merchant, id));
    },
    async confirmDeposit(merchant, id, proof) {
      const row = view(find(merchant, id));
      if (row.state !== 'quoted' || row.route.expires <= clock(row.route.quotedAt)) reject('Quote unavailable or expired');
      const evidence = await verify(registry.get(row.terms.inputAsset), proof, {
        reference: id, destination: row.route.depositDestination, amount: row.route.input,
      });
      if (row.route.expires <= clock(row.route.quotedAt)) reject('Quote expired during verification');
      transition(merchant, id, 'quoted', 'paid', 'deposit', evidence);
      return view(find(merchant, id));
    },
    async reconcile(merchant,id,proof) {
      const row=view(find(merchant,id));
      if(row.state==='settled') return row;
      const owner=outstanding.get(id)?.owner;
      if(row.state!=='paid' || !owner)
        reject('No outstanding dispatch');
      const evidence=await verify(registry.get(row.terms.outputAsset),proof,{
        reference:id,destination:row.terms.destination,amount:row.terms.net,
      });
      transition(merchant,id,'paid','settled','settlement',evidence,owner);
      return view(find(merchant,id));
    },
    async settle(merchant, id) {
      const row = view(find(merchant, id));
      if (row.state === 'settled') return row;
      if (row.state !== 'paid') reject('Invoice not paid');
      // Merchant access and invoice state are checked before joining another caller.
      // Register before dispatch, including when the adapter re-enters synchronously.
      if (!pending.has(id)) {
        const job = Promise.resolve().then(async () => {
          const provider=rails.get(row.route.id);
          if(!provider) reject('Original provider unavailable');
          const owner=randomUUID();
          if (!claim.run(owner,id,merchant).changes) {
            if (find(merchant,id).state==='settled') return;
            const previous=outstanding.get(id)?.owner;
            if(!previous || !provider.lookup) reject('Settlement in progress or awaiting reconciliation');
            const result=await provider.lookup({idempotencyKey:id,attempt:previous});
            if(result?.status!=='paid' || result.attempt!==previous) reject('Awaiting final settlement evidence');
            const verified=await verify(registry.get(row.terms.outputAsset),result.proof,{
              reference:id,destination:row.terms.destination,amount:row.terms.net,
            });
            transition(merchant,id,'paid','settled','settlement',verified,previous);
            return;
          }
          // A process crash leaves the claim in place. Never retry by elapsed time.
          // Explicit simulator retries still require provider-side idempotency.
          let proof;
          try {
            proof=await provider.settle({idempotencyKey:id,attempt:owner,route:row.route,deposit:row.deposit});
          } catch(error) {
            if (!provider.lookup) release.run(id,owner);
            throw error;
          }
          const evidence = await verify(registry.get(row.terms.outputAsset), proof, {
            reference: id, destination: row.terms.destination, amount: row.terms.net,
          });
          if (find(merchant,id).state!=='settled')
            transition(merchant,id,'paid','settled','settlement',evidence,owner);
        }).finally(() => pending.delete(id));
        pending.set(id, job);
      }
      await pending.get(id);
      return view(find(merchant, id));
    },
    close() { db.close(); },
  };
}
