import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('Compose keeps host ports local and shares only necessary credentials', () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const token = 'fake-compose-bridge-token-for-config-validation';
  const output = execFileSync('docker', ['compose', '--profile', '*', 'config', '--no-env-resolution', '--format', 'json'], {
    cwd: root,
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
