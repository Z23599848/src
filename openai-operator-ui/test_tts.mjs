async function run() {
    const res = await fetch('https://api.openai.com/v1/audio/speech', {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${process.env.OPENAI_API_KEY}`, // Note: not injected here, but I will in server.js
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            model: "gpt-4o-mini-tts",
            voice: "echo",
            input: "Testing 123",
            instructions: "Be happy."
        })
    });
    console.log(res.status);
    let body;
    try {
        body = await res.json();
    } catch {
        body = await res.text();
    }
    console.log(body);
}
run();
