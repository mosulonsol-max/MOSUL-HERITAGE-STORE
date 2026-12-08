const assert = require('node:assert/strict');
const { once } = require('node:events');
const { chromium } = require('playwright');

const owner = 'issuer_test_token_for_ui_demo_00001';
const member = 'member_test_token_for_ui_demo_00001';

async function verify() {
  const { createQstampServer } = await import('../src/server.mjs');
  const server = createQstampServer({ principals: [
    { id: 'operator', role: 'issuer', token: owner },
    { id: 'collector', role: 'member', token: member },
  ] });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.QSTAMP_CHROMIUM_PATH });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const failures = [];
    page.on('pageerror', error => failures.push(error.message));
    await page.goto('http://127.0.0.1:' + server.address().port);
    await page.getByRole('heading', { name: 'QSTAMP Quantum' }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.equal(await page.locator('#system-list article').count(), 13);
    const connect = async token => {
      await page.getByLabel('Test access token').fill(token);
      await page.getByRole('button', { name: 'Connect', exact: true }).click();
    };
    const command = async (type, fields) => {
      await page.getByLabel('Operation', { exact: true }).selectOption(type);
      for (const [label, value] of Object.entries(fields)) await page.locator('#commands').getByLabel(label, { exact: true }).fill(value);
      await page.getByRole('button', { name: 'Submit command' }).click();
      await page.getByText(/Command accepted/).waitFor();
      return (await page.locator('#command-status').textContent()).match(/Reference (.*)[.]$/)[1];
    };
    const disconnect = () => page.getByRole('button', { name: 'Disconnect' }).click();
    await connect('fake_test_token_rejection_demo_0001');
    await page.getByText('Access token rejected.').waitFor();
    await connect(owner);
    await page.getByText('Connected to the test ledger.').waitFor();
    await command('issue', { 'Recipient account ID': 'operator', 'Amount (QSTAMP)': '50' });
    await command('issue', { 'Recipient account ID': 'collector', 'Amount (QSTAMP)': '50' });
    await command('transfer', { 'Recipient account ID': 'collector', 'Amount (QSTAMP)': '1.000001' });
    await command('deposit', { 'Amount (QSTAMP)': '10.5' });
    await page.getByText('10.5 QSTAMP', { exact: true }).waitFor();
    await command('withdraw', { 'Amount (QSTAMP)': '0.5' });
    const invoice = await command('create-invoice', { 'Amount (QSTAMP)': '1' });
    const market = await command('list', { 'Amount (QSTAMP)': '2', 'Total price (QSTAMP)': '3' });
    const toCancel = await command('list', { 'Amount (QSTAMP)': '2', 'Total price (QSTAMP)': '3' });
    await command('cancel', { 'Listing ID': 'operator/' + toCancel });
    await disconnect();
    assert.equal(await page.locator('#balance').textContent(), '—');
    await connect(member);
    await page.getByText('Connected to the test ledger.').waitFor();
    await command('pay-invoice', { 'Invoice ID': 'operator/' + invoice });
    await command('buy', { 'Listing ID': 'operator/' + market });
    await page.getByText('49.000001 QSTAMP', { exact: true }).waitFor();
    const perform = async (section, choiceLabel, type, fields) => {
      const form = page.locator('#' + section + '-form');
      await form.getByLabel(choiceLabel).selectOption(type);
      for (const [label, value] of Object.entries(fields)) {
        const input = form.getByLabel(label, { exact: true });
        if (await input.evaluate(element => element.tagName) === 'SELECT') await input.selectOption(value);
        else await input.fill(value);
      }
      await form.getByRole('button').click();
      await page.locator('#' + section + '-feedback').getByText('Action accepted.').waitFor();
      await form.getByRole('button').waitFor();
    };
    const deadline = new Date(Date.now() + 60 * 60 * 1000);
    const localDeadline = new Date(+deadline - deadline.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
    await perform('governance', 'Governance action', 'propose', {
      'Proposal ID': 'sandbox-approval', 'Proposal title': 'Sandbox approval',
      'Proposal description': 'Verify the governance workflow.', 'Voting deadline (local time)': localDeadline,
    });
    await perform('governance', 'Governance action', 'vote', { 'Proposal ID': 'sandbox-approval', Vote: 'yes' });
    await page.getByText('Yes 1 · No 0 · Abstain 0', { exact: true }).waitFor();
    await disconnect();
    await connect(owner);
    await page.getByText('Connected to the test ledger.').waitFor();
    await perform('factory', 'Factory action', 'create-asset', {
      'Asset ID': 'test-asset', 'Asset symbol': 'TEST', 'Asset name': 'Browser Test Asset',
      'Asset decimal places': '2', 'Asset supply cap': '25.5', 'Mint authority account ID': 'collector',
    });
    await page.getByText('Browser Test Asset (TEST)', { exact: true }).waitFor();
    await disconnect();
    await connect(member);
    await page.getByText('Browser Test Asset (TEST)', { exact: true }).waitFor();
    await perform('factory', 'Factory action', 'mint-asset', {
      'Asset ID': 'test-asset', 'Recipient account ID': 'collector', 'Mint amount': '1.25',
    });
    await page.getByText('Your balance 1.25 TEST', { exact: true }).waitFor();
    await disconnect();
    await connect(owner);
    await page.getByText('Browser Test Asset (TEST)', { exact: true }).waitFor();
    await perform('factory', 'Factory action', 'freeze-asset', { 'Asset ID': 'test-asset' });
    await page.locator('#factory-records').getByText('frozen', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Refresh data' }).click();
    await page.waitForFunction(() => !document.getElementById('refresh').disabled);
    await page.setViewportSize({ width: 1440, height: 900 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(failures, []);
    console.log('PASS Chromium mobile/desktop, authentication, issue, transfer, deposit, withdraw, invoice, payment, listing, purchase, cancellation, governance proposal and vote, asset creation/mint/freeze, sign-out, refresh');
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
}
verify().catch(error => { console.error(error); process.exitCode = 1; });
