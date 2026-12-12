import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Diagnostic only: does not certify or waive the separate security gate.
// No dependency installation, lifecycle scripts, wallet keys or transactions.
test('TELORITH legacy dependency audit evidence', () => {
  if (process.env.RENDER !== 'true') {
    console.log('TELORITH_AUDIT skipped: hosted build only');
    return;
  }
  const cwd = fileURLToPath(new URL('../tools/devnet-issuance/', import.meta.url));
  const result = spawnSync('npm', ['audit','--package-lock-only','--ignore-scripts','--json','--fetch-retries=0','--fetch-timeout=12000'], {
    cwd, encoding:'utf8', timeout:20000, maxBuffer:4*1024*1024,
    env:{...process.env, npm_config_registry:'https://registry.npmjs.org/'}
  });
  try {
    const report = JSON.parse(result.stdout);
    if (!report.vulnerabilities || !report.metadata?.vulnerabilities || report.error) throw Error('No valid vulnerability report');
    console.log('TELORITH_AUDIT_SUMMARY '+JSON.stringify(report.metadata.vulnerabilities));
    for (const [name,v] of Object.entries(report.vulnerabilities)) {
      console.log('TELORITH_AUDIT_ITEM '+JSON.stringify({name,severity:v.severity,via:v.via,effects:v.effects,range:v.range,fixAvailable:v.fixAvailable}));
    }
  } catch {
    console.log('TELORITH_AUDIT_UNAVAILABLE '+JSON.stringify({status:result.status,error:result.error?.code??null,reason:'registry did not return a usable report'}));
  }
});
