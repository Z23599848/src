// Manual hardware smoke test; excluded from npm test.
const token = process.env.PIKVM_BRIDGE_TOKEN || process.env.BRIDGE_TOKEN;
if (!token) {
  console.error('Set PIKVM_BRIDGE_TOKEN (or BRIDGE_TOKEN). This test sends real mouse input.');
  process.exitCode = 1;
} else {
  try {
    const response = await fetch(new URL('/mouse/move', process.env.PIKVM_BRIDGE_BASE_URL || 'http://127.0.0.1:8787'), {
      method: 'POST', signal: AbortSignal.timeout(30_000),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ to_x: 200, to_y: 200 }),
    });
    console.log(`Mouse request status: ${response.status}`);
    if (!response.ok) process.exitCode = 1;
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
