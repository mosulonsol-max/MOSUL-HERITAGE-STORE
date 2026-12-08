const byId = (id) => document.getElementById(id);
const statusOutput = byId('refresh-status');
const sessionOutput = byId('session-status');
const commandOutput = byId('command-status');
const commandForm = byId('commands');
const operation = byId('command-type');
const commandFields = byId('command-fields');
const commands = {
  transfer: ['Transfer QSTAMP', ['recipient', 'amountRaw']],
  deposit: ['Deposit to vault', ['amountRaw']],
  withdraw: ['Withdraw from vault', ['amountRaw']],
  'create-invoice': ['Create invoice', ['amountRaw']],
  'pay-invoice': ['Pay invoice', ['invoiceId']],
  list: ['List on market', ['amountRaw', 'priceRaw']],
  buy: ['Buy market listing', ['listingId']],
  cancel: ['Cancel market listing', ['listingId']],
  issue: ['Issue test QSTAMP (operator)', ['recipient', 'amountRaw']],
};
const fieldLabels = {
  recipient: 'Recipient account ID', amountRaw: 'Amount (QSTAMP)', priceRaw: 'Total price (QSTAMP)',
  invoiceId: 'Invoice ID', listingId: 'Listing ID',
};
let accessToken = '';
let decimals = 6;
let lastAttempt;
let refreshing = false;
let submitting = false;

function detail(tag, text, className) {
  const item = document.createElement(tag);
  item.textContent = text;
  if (className) item.className = className;
  return item;
}

function amount(raw, precision = decimals, symbol = 'QSTAMP') {
  if (raw === undefined || raw === null || !/^\d+$/.test(String(raw))) return '—';
  const padded = String(raw).padStart(precision + 1, '0');
  const whole = precision ? padded.slice(0, -precision) : padded;
  const fraction = precision ? padded.slice(-precision).replace(/0+$/, '') : '';
  return BigInt(whole).toLocaleString('en-US') + (fraction ? '.' + fraction : '') + ' ' + symbol;
}

function rawAmount(value, precision = decimals) {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(value);
  if (!match || (match[2]?.length ?? 0) > precision) {
    throw new Error('Enter a positive amount with up to ' + precision + ' decimal places.');
  }
  const raw = BigInt(match[1] + (match[2] ?? '').padEnd(precision, '0'));
  if (raw <= 0n) throw new Error('Enter an amount greater than zero.');
  return raw.toString();
}

async function api(path, { method = 'GET', token, body } = {}) {
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch(path, {
    method, headers, body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store', signal: AbortSignal.timeout(10_000),
  });
  const data = await response.json();
  if (!response.ok) {
    const message = typeof data.error === 'string' ? data.error : 'Request failed (' + response.status + ').';
    throw Object.assign(new Error(message), { status: response.status });
  }
  return data;
}

function renderStatus(state) {
  byId('environment').textContent = state.environment ?? 'Connected';
  byId('system-list').replaceChildren(...(state.systems ?? []).map(system => {
    const card = detail('article', '', 'panel');
    card.append(detail('h3', system.name ?? system.id), detail('span', system.status, 'status'));
    if (system.description) card.append(detail('p', system.description));
    return card;
  }));
  if (!state.systems?.length) byId('system-list').textContent = 'No system status is available.';
  if (state.maxSupplyRaw !== undefined) byId('cap').textContent = amount(state.maxSupplyRaw);
}

function renderRows(target, rows, empty, label) {
  if (!rows?.length) {
    byId(target).textContent = empty;
    return;
  }
  const list = document.createElement('ul');
  for (const row of rows.slice(0, 20)) list.append(detail('li', label(row)));
  byId(target).replaceChildren(list);
}

function reference(row) {
  return row.id ?? row.invoiceId ?? row.listingId ?? '';
}

function renderLedger(ledger) {
  decimals = Number.isInteger(ledger.decimals) && ledger.decimals >= 0 && ledger.decimals <= 9
    ? ledger.decimals : 6;
  byId('cap').textContent = amount(ledger.maxSupplyRaw);
  byId('supply').textContent = amount(ledger.totalSupplyRaw);
  byId('balance').textContent = amount(ledger.balanceRaw ?? ledger.accounts?.[0]?.balanceRaw);
  byId('vault').textContent = amount(ledger.vaultRaw);
  renderRows('events', ledger.events, 'No recent activity.', row => {
    const time = row.timestamp ? new Date(row.timestamp) : null;
    return [row.type, row.amountRaw === undefined ? '' : amount(row.amountRaw),
      time && Number.isFinite(+time) ? time.toLocaleString() : '', reference(row)].filter(Boolean).join(' · ');
  });
  renderRows('invoices', ledger.invoices, 'No invoices.', row =>
    [reference(row), amount(row.amountRaw), row.paidBy ? 'Paid' : 'Open'].filter(Boolean).join(' · '));
  renderRows('listings', ledger.listings, 'No market listings.', row =>
    [reference(row), amount(row.amountRaw), 'Price ' + amount(row.priceRaw), row.state].filter(Boolean).join(' · '));
}

function disconnect(message = 'Connect to view your activity and submit test transactions.') {
  accessToken = '';
  lastAttempt = undefined;
  commandForm.hidden = true;
  clearOperations();
  commandOutput.textContent = '';
  byId('disconnect').hidden = true;
  byId('session').hidden = false;
  sessionOutput.textContent = message;
  for (const id of ['supply', 'balance', 'vault']) byId(id).textContent = '—';
  byId('events').textContent = 'Connect to view ledger activity.';
  byId('invoices').textContent = 'Connect to view invoices.';
  byId('listings').textContent = 'Connect to view market listings.';
}

async function refreshLedger(token) {
  const ledger = await api('/api/ledger', { token });
  if (token === accessToken) renderLedger(ledger);
}

async function refreshMint() {
  const state = byId('chain-mint-state');
  const address = byId('chain-mint-address');
  address.textContent = '';
  try {
    const mint = await api('/api/mint');
    if (mint.address) address.textContent = mint.network + ' · ' + mint.address;
    const descriptions = {
      'not-configured': 'No Solana mint is configured.',
      unavailable: 'Solana mint verification is temporarily unavailable.',
      mismatch: 'The configured mint failed verification.',
    };
    state.textContent = mint.state === 'verified'
      ? amount(mint.supplyRaw, mint.decimals) + ' on Solana · finalized slot ' + mint.slot.toLocaleString()
      : descriptions[mint.state] ?? 'Solana mint status is unavailable.';
  } catch {
    state.textContent = 'Solana mint status could not be loaded.';
  }
}

async function refresh() {
  if (refreshing || submitting) return;
  refreshing = true;
  byId('refresh').disabled = true;
  const token = accessToken;
  try {
    const [status] = await Promise.all([api('/api/status'), refreshMint()]);
    renderStatus(status);
    statusOutput.textContent = 'Updated ' + new Date().toLocaleTimeString();
  } catch {
    byId('environment').textContent = 'Unavailable';
    statusOutput.textContent = 'Service status could not be refreshed.';
  }
  try {
    if (token && token === accessToken) {
      await Promise.all([refreshLedger(token), refreshOperations(token)]);
    }
  } catch (error) {
    if (token === accessToken) {
      if (error.status === 401 || error.status === 403) disconnect('Access expired. Connect again.');
      else sessionOutput.textContent = 'Ledger data could not be refreshed.';
    }
  } finally {
    refreshing = false;
    byId('refresh').disabled = false;
  }
}

function renderCommandFields() {
  commandFields.replaceChildren();
  for (const name of commands[operation.value][1]) {
    const label = detail('label', fieldLabels[name]);
    const input = document.createElement('input');
    input.name = name;
    input.id = 'field-' + name;
    input.required = true;
    input.maxLength = 120;
    input.autocomplete = 'off';
    if (name.endsWith('Raw')) input.inputMode = 'decimal';
    label.htmlFor = input.id;
    commandFields.append(label, input);
  }
}

for (const [type, [label]] of Object.entries(commands)) {
  const option = detail('option', label);
  option.value = type;
  operation.append(option);
}
renderCommandFields();
operation.addEventListener('change', renderCommandFields);

byId('session').addEventListener('submit', async event => {
  event.preventDefault();
  const access = byId('access');
  const submit = event.currentTarget.querySelector('button');
  const token = access.value.trim();
  if (!token) return;
  access.value = '';
  submit.disabled = true;
  try {
    const ledger = await api('/api/ledger', { token });
    accessToken = token;
    renderLedger(ledger);
    byId('session').hidden = true;
    byId('disconnect').hidden = false;
    commandForm.hidden = false;
    sessionOutput.textContent = 'Connected to the test ledger.';
    byId('operations-access').hidden = true;
    byId('operation-panels').hidden = false;
    await refreshOperations(token);
  } catch (error) {
    sessionOutput.textContent = error.status === 401 || error.status === 403
      ? 'Access token rejected.' : 'The ledger could not be reached.';
  } finally {
    submit.disabled = false;
  }
});

commandForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (!accessToken || submitting) return;
  const token = accessToken;
  const submit = commandForm.querySelector('button');
  const fields = new FormData(commandForm);
  try {
    const command = { type: operation.value };
    for (const name of commands[operation.value][1]) {
      const value = fields.get(name).trim();
      if (!value) throw new Error('Complete all command fields.');
      command[name] = name.endsWith('Raw') ? rawAmount(value) : value;
    }
    const fingerprint = JSON.stringify(command);
    const id = lastAttempt?.fingerprint === fingerprint ? lastAttempt.id : crypto.randomUUID();
    lastAttempt = { fingerprint, id };
    submitting = true;
    submit.disabled = true;
    commandOutput.textContent = 'Submitting…';
    const result = await api('/api/commands', { method: 'POST', token, body: { id, ...command } });
    lastAttempt = undefined;
    if (token !== accessToken) return;
    commandOutput.textContent = 'Command accepted. Reference ' + (result.id ?? id) + '.';
    if (operation.value === command.type) renderCommandFields();
    try {
      await refreshLedger(token);
    } catch {
      if (token === accessToken) sessionOutput.textContent = 'Ledger data could not be refreshed.';
    }
  } catch (error) {
    if (token !== accessToken) return;
    commandOutput.textContent = error.status ? error.message : error.name === 'Error'
      ? error.message : 'Request interrupted. Submit the same values to retry.';
  } finally {
    submitting = false;
    submit.disabled = false;
  }
});

const modules = {
  governance: {
    items: 'proposals',
    empty: 'No governance proposals.',
    actions: {
      propose: ['Create proposal', [
        ['id', 'Proposal ID'], ['title', 'Proposal title'], ['description', 'Proposal description', 'textarea'],
        ['deadline', 'Voting deadline (local time)', 'datetime-local'],
      ]],
      vote: ['Cast vote', [['id', 'Proposal ID'], ['choice', 'Vote', ['yes', 'no', 'abstain']]]],
    },
    description(proposal) {
      const deadline = new Date(proposal.deadline);
      const closes = Number.isFinite(+deadline) ? deadline.toLocaleString() : null;
      return [
        proposal.title,
        proposal.id,
        proposal.description,
        proposal.state,
        proposal.counts && 'Yes ' + proposal.counts.yes + ' · No ' + proposal.counts.no +
          ' · Abstain ' + proposal.counts.abstain,
        proposal.quorum === undefined ? null : 'Quorum ' + proposal.quorum,
        closes && 'Closes ' + closes,
      ].filter(Boolean);
    },
    command(type, values) {
      if (type === 'propose') {
        values.deadline = new Date(values.deadline).getTime();
        if (!Number.isFinite(values.deadline) || values.deadline <= Date.now()) {
          throw new Error('Choose a voting deadline in the future.');
        }
      }
      return { type, ...values };
    },
  },
  factory: {
    items: 'assets',
    empty: 'No sandbox assets.',
    actions: {
      'create-asset': ['Create asset (issuer)', [
        ['assetId', 'Asset ID'], ['symbol', 'Asset symbol'], ['name', 'Asset name'],
        ['decimals', 'Asset decimal places', 'number'],
        ['maxSupplyRaw', 'Asset supply cap', 'decimal'], ['mintAuthority', 'Mint authority account ID'],
      ]],
      'mint-asset': ['Mint asset (assigned authority)', [
        ['assetId', 'Asset ID'], ['recipient', 'Recipient account ID'], ['amountRaw', 'Mint amount', 'decimal'],
      ]],
      'freeze-asset': ['Freeze asset (creator)', [['assetId', 'Asset ID']]],
    },
    description(asset) {
      return [
        asset.name + ' (' + asset.symbol + ')',
        asset.id,
        asset.state,
        'Minted ' + amount(asset.mintedRaw, asset.decimals, asset.symbol) +
          ' of ' + amount(asset.maxSupplyRaw, asset.decimals, asset.symbol),
        'Your balance ' + amount(asset.balanceRaw, asset.decimals, asset.symbol),
      ].filter(Boolean);
    },
    command(type, values, assets) {
      if (type === 'create-asset') {
        values.decimals = Number(values.decimals);
        values.maxSupplyRaw = rawAmount(values.maxSupplyRaw, values.decimals);
      }
      if (type === 'mint-asset') {
        const asset = assets.find(item => item.id === values.assetId);
        if (!asset) throw new Error('Enter the ID of an asset in the factory list.');
        values.amountRaw = rawAmount(values.amountRaw, asset.decimals);
      }
      return { type, ...values };
    },
  },
};
const operationState = Object.fromEntries(Object.keys(modules).map(id => [id, {
  records: [], pending: new Map(), version: 0, submitting: false,
}]));

function clearOperations() {
  byId('operation-panels').hidden = true;
  byId('operations-access').hidden = false;
  for (const id of Object.keys(modules)) {
    const state = operationState[id];
    state.version++;
    state.records = [];
    state.pending.clear();
    byId(id + '-records').replaceChildren();
    byId(id + '-feedback').textContent = '';
    updateOperationFields(id);
  }
}

async function refreshModule(id, token) {
  const module = modules[id];
  const state = operationState[id];
  const output = byId(id + '-records');
  const version = ++state.version;
  try {
    const result = await api('/api/' + id, { token });
    if (accessToken !== token || state.version !== version) return;
    state.records = result[module.items];
    if (!state.records.length) {
      output.textContent = module.empty;
      return;
    }
    const list = document.createElement('ul');
    for (const record of state.records) {
      const [heading, ...details] = module.description(record);
      const row = detail('li', '');
      row.append(detail('strong', heading), ...details.map(value => detail('span', value, 'record-detail')));
      list.append(row);
    }
    output.replaceChildren(list);
  } catch {
    if (accessToken !== token || state.version !== version) return;
    state.records = [];
    output.textContent = 'Records could not be refreshed.';
  }
}

function refreshOperations(token) {
  return Promise.all(Object.keys(modules).map(id => refreshModule(id, token)));
}

function updateOperationFields(id) {
  const module = modules[id];
  const choice = byId(id + '-action').value;
  const fields = byId(id + '-fields');
  fields.replaceChildren();
  for (const [name, title, type = 'text'] of module.actions[choice][1]) {
    const label = detail('label', title);
    const input = document.createElement(Array.isArray(type) ? 'select' : type === 'textarea' ? 'textarea' : 'input');
    input.id = id + '-' + name;
    input.name = name;
    input.required = true;
    if (Array.isArray(type)) {
      for (const option of type) input.append(detail('option', option));
    } else if (type === 'textarea') {
      input.maxLength = 2000;
    } else {
      input.type = type === 'decimal' ? 'text' : type;
      input.autocomplete = 'off';
      input.maxLength = 120;
      if (type === 'decimal') input.inputMode = 'decimal';
      if (type === 'number') {
        input.min = 0;
        input.max = 9;
        input.step = 1;
      }
    }
    label.htmlFor = input.id;
    fields.append(label, input);
  }
}

for (const [id, module] of Object.entries(modules)) {
  const selector = byId(id + '-action');
  const form = byId(id + '-form');
  const feedback = byId(id + '-feedback');
  const state = operationState[id];
  for (const [type, [label]] of Object.entries(module.actions)) {
    const option = detail('option', label);
    option.value = type;
    selector.append(option);
  }
  selector.addEventListener('change', () => updateOperationFields(id));
  updateOperationFields(id);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!accessToken || state.submitting) return;
    const token = accessToken;
    const button = form.querySelector('button');
    const choice = selector.value;
    let fingerprint;
    try {
      const values = Object.fromEntries([...new FormData(form)].map(([key, value]) => [key, value.trim()]));
      if (Object.values(values).some(value => !value)) throw new Error('Complete all fields.');
      const command = module.command(choice, values, state.records);
      fingerprint = JSON.stringify(command);
      if (id === 'factory') {
        command.id = state.pending.get(fingerprint) ?? crypto.randomUUID();
        state.pending.set(fingerprint, command.id);
      }
      state.submitting = true;
      button.disabled = true;
      feedback.textContent = 'Submitting…';
      await api('/api/' + id, { method: 'POST', token, body: command });
      if (token !== accessToken) return;
      state.pending.delete(fingerprint);
      feedback.textContent = 'Action accepted.';
      if (selector.value === choice) updateOperationFields(id);
      await refreshModule(id, token);
    } catch (error) {
      if (token !== accessToken) return;
      if (error.status >= 400 && error.status < 500) state.pending.delete(fingerprint);
      feedback.textContent = error.status || error.name === 'Error'
        ? error.message : 'Request interrupted. Submit the same values to retry.';
    } finally {
      state.submitting = false;
      button.disabled = false;
    }
  });
}

byId('disconnect').addEventListener('click', () => disconnect());
byId('refresh').addEventListener('click', refresh);
refresh();
setInterval(() => { if (!document.hidden) refresh(); }, 30_000);
