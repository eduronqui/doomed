import { spawnSync } from 'node:child_process';

const REQUIRED_SECRETS = ['TURN_KEY_ID', 'TURN_KEY_TOKEN'];
const allowDirty = process.argv.includes('--allow-dirty');

function run(command, args, { capture = false, check = true } = {}) {
  const result = spawnSync(command, args, { stdio: capture ? ['inherit', 'pipe', 'pipe'] : 'inherit', encoding: 'utf8' });
  if (check && result.status !== 0) fail(`${command} ${args.join(' ')} failed${capture ? `:\n${result.stderr || result.stdout}` : ''}`);
  return result;
}

function git(...args) {
  return run('git', args, { capture: true }).stdout.trim();
}

function step(text) {
  console.log(`\n== ${text}`);
}

function fail(text) {
  console.error(`\nDeploy stopped: ${text}`);
  process.exit(1);
}

function checkTree() {
  step('Checking the working tree');
  const dirty = git('status', '--porcelain') !== '';
  if (dirty && !allowDirty) fail('there are uncommitted changes. Commit them, or run with --allow-dirty (the tag then ends in -dirty).');
  run('git', ['fetch', '--quiet']);
  const upstream = run('git', ['rev-parse', '--abbrev-ref', '@{upstream}'], { capture: true, check: false });
  if (upstream.status !== 0) {
    console.warn(`Warning: branch ${git('branch', '--show-current')} has no upstream, so the deployed commit is not on GitHub.`);
    return;
  }
  const [ahead, behind] = git('rev-list', '--left-right', '--count', 'HEAD...@{upstream}').split(/\s+/).map(Number);
  if (behind > 0) fail(`the branch is ${behind} commit(s) behind ${upstream.stdout.trim()}. Pull first.`);
  if (ahead > 0) console.warn(`Warning: ${ahead} commit(s) are not pushed yet, so the deployed commit is not on GitHub.`);
}

function ensureLogin() {
  step('Checking the Cloudflare login');
  const whoami = run('npx', ['wrangler', 'whoami'], { capture: true, check: false });
  if (whoami.status === 0 && !/not authenticated/i.test(whoami.stdout + whoami.stderr)) return;
  console.log('Not logged in. Opening the Cloudflare login in your browser.');
  run('npx', ['wrangler', 'login']);
}

function checkSecrets() {
  step('Checking the TURN secrets');
  const list = run('npx', ['wrangler', 'secret', 'list'], { capture: true, check: false });
  const json = list.stdout.slice(list.stdout.indexOf('['), list.stdout.lastIndexOf(']') + 1);
  let names = [];
  try {
    names = JSON.parse(json).map((s) => s.name);
  } catch {
    console.warn('Warning: could not read the Worker secrets. If this is the first deploy, that is expected.');
    return;
  }
  const missing = REQUIRED_SECRETS.filter((n) => !names.includes(n));
  if (missing.length > 0) {
    console.warn(`Warning: missing secrets ${missing.join(', ')}. Versus works with STUN only, so strict networks cannot connect.`);
    console.warn(`Set them with: ${missing.map((n) => `npx wrangler secret put ${n}`).join(' && ')}`);
  }
}

function verify() {
  step('Running the linter');
  run('npm', ['run', 'linter']);
  step('Running the tests');
  run('npm', ['test']);
}

function deploy() {
  step('Building and deploying');
  run('npm', ['run', 'build']);
  const dirty = git('status', '--porcelain') !== '';
  const tag = `${git('rev-parse', '--short', 'HEAD')}${dirty ? '-dirty' : ''}`;
  run('npx', ['wrangler', 'deploy', '--tag', tag]);
  console.log(`\nDeployed ${git('branch', '--show-current')} at ${tag}.`);
}

checkTree();
ensureLogin();
verify();
checkSecrets();
deploy();
