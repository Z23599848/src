async function testPiKVMMouse() {
    const res = await fetch('http://127.0.0.1:8787/mouse/move', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer 1c0c3b425e304e9abe80c32d4ab345af9081da7b600d419388851d4483c94897'
        },
        body: JSON.stringify({ to_x: 200, to_y: 200 })
    });
    console.log(`mouse -> status: ${res.status}`);
    const body = await res.text();
    console.log(`body:`, body);
}

run();

async function run() {
    await testPiKVMMouse();
}
