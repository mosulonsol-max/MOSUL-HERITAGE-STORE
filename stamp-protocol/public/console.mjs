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

function amount(raw) {
  if (raw === undefined || raw === null || !/^\d+$/.test(String(raw))) return '—';
  const padded = String(raw).padStart(decimals + 1, '0');
  const whole = decimals ? padded.slice(0, -decimals) : padded;
  const fraction = decimals ? padded.slice(-decimals).replace(/0+$/, '') : '';
  return BigInt(whole).toLocaleString('en-US') + (fraction ? '.' + fraction : '') + ' QSTAMP';
}

function rawAmount(value) {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(value);
  if (!match || (match[2]?.length ?? 0) > decimals) {
    throw new Error('Enter a positive amount with up to ' + decimals + ' decimal places.');
  }
  const raw = BigInt(match[1] + (match[2] ?? '').padEnd(decimals, '0'));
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

async function refresh() {
  if (refreshing || submitting) return;
  refreshing = true;
  byId('refresh').disabled = true;
  const token = accessToken;
  try {
    renderStatus(await api('/api/status'));
    statusOutput.textContent = 'Updated ' + new Date().toLocaleTimeString();
  } catch {
    byId('environment').textContent = 'Unavailable';
    statusOutput.textContent = 'Service status could not be refreshed.';
  }
  try {
    if (token && token === accessToken) await refreshLedger(token);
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

byId('disconnect').addEventListener('click', () => disconnect());
byId('refresh').addEventListener('click', refresh);
refresh();
setInterval(() => { if (!document.hidden) refresh(); }, 30_000);
