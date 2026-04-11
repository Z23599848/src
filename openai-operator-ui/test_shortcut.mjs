 

async function testPiKVMShorcut(keys) {
    const res = await fetch('http://127.0.0.1:8787/shortcut', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer 1c0c3b425e304e9abe80c32d4ab345af9081da7b600d419388851d4483c94897'
        },
        body: JSON.stringify({ keys })
    });
    console.log(`keys: ${keys} -> status: ${res.status}`);
    const body = await res.text();
    console.log(`body:`, body);
}

async function run() {
    await testPiKVMShorcut(["leftctrl", "leftshift", "n"]);
    await testPiKVMShorcut(["ctrl", "shift", "n"]);
    await testPiKVMShorcut(["Control", "Shift", "n"]);
    await testPiKVMShorcut(["RightCtrl", "RightShift", "n"]);
    await testPiKVMShorcut(["LeftCtrl", "LeftShift", "n"]);
    await testPiKVMShorcut(["lctrl", "lshift", "n"]);
    
}
run();
