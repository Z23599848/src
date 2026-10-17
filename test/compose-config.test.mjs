import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';

test('Compose keeps host ports local and shares only necessary credentials', t => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  // Some Compose versions validate env_file existence even when resolution is
  // disabled. Use a disposable fixture, never the developer's real env files.
  const fixture = mkdtempSync(join(tmpdir(), 'src-compose-'));
  const relativeFixture = relative(tmpdir(), fixture);
  assert.ok(relativeFixture && !relativeFixture.startsWith('..') && !isAbsolute(relativeFixture));
  t.after(() => rmSync(fixture, { recursive: true, force: true }));
  copyFileSync(join(root, 'docker-compose.yml'), join(fixture, 'docker-compose.yml'));
  mkdirSync(join(fixture, 'pikvm-agent-bridge'));
  writeFileSync(join(fixture, 'pikvm-agent-bridge', '.env'), 'PIKVM_USERNAME=fixture-user\nPIKVM_PASSWORD=fixture-not-real\n');
  const token = 'fake-compose-bridge-token-for-config-validation';
  const output = execFileSync('docker', ['compose', '--profile', '*', 'config', '--no-env-resolution', '--format', 'json'], {
    cwd: fixture,
    encoding: 'utf8',
    env: { ...process.env, BRIDGE_TOKEN: token, OPERATOR_TOKEN: 'fake-compose-operator-token-for-config-validation', OPENAI_API_KEY: '' },
    timeout: 15000
  });
  const { services } = JSON.parse(output);
  assert.equal(services.bridge.environment.BRIDGE_HOST, '0.0.0.0');
  assert.equal(String(services.bridge.environment.BRIDGE_PORT), '8787');
  for (const name of ['bridge', 'openai-operator']) {
    assert.equal(services[name].ports.length, 1);
    assert.equal(services[name].ports[0].host_ip, '127.0.0.1');
  }
  assert.equal(services['openai-operator'].environment.PIKVM_BRIDGE_BASE_URL, 'http://bridge:8787');
  assert.equal(services['openai-operator'].environment.PIKVM_BRIDGE_TOKEN, token);
  assert.equal(services.mcp.environment.BRIDGE_TOKEN, token);
  assert.equal(services['openai-operator'].env_file, undefined);
  assert.equal(services.mcp.env_file, undefined);
  assert.deepEqual(services['openai-operator'].profiles, ['operator']);
  assert.deepEqual(services.mcp.profiles, ['mcp']);
  assert.equal(services.mcp.stdin_open, true);
  assert.equal(services.mcp.ports, undefined);
  assert.equal(services.bridge.healthcheck.test[1], 'node');
});
