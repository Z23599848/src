// Manual hardware smoke test. Run explicitly, never as part of npm test.
// PIKVM_BRIDGE_TOKEN=<secret> node test_shortcut.mjs ctrl+shift+n
const token = process.env.PIKVM_BRIDGE_TOKEN || process.env.BRIDGE_TOKEN;
const keys = process.argv[2]?.split('+').map(key => key.trim());
if (!token || !keys?.length || keys.some(key => !key)) {
  console.error('Set PIKVM_BRIDGE_TOKEN (or BRIDGE_TOKEN) and pass one shortcut, e.g. ctrl+shift+n. This sends real keyboard input.');
  process.exitCode = 1;
} else {
  try {
    const response = await fetch(new URL('/shortcut', process.env.PIKVM_BRIDGE_BASE_URL || 'http://127.0.0.1:8787'), {
      method: 'POST', signal: AbortSignal.timeout(30_000),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ keys }),
    });
    console.log(`Shortcut request status: ${response.status}`);
    if (!response.ok) process.exitCode = 1;
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
