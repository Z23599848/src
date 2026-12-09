"""
Connect the OpenAI Responses API directly to your Semantic Remote Control (SRC) MCP server.

Requirements:
    pip install openai

Usage:
    export OPENAI_API_KEY="sk-..."
    # Optional: point SRC_MCP_URL to your authenticated src-http-gateway.mjs tunnel URL
    # or directly to https://src.yourdomain.example/mcp when online.
    python openai-responses-api.py
"""

import os
from openai import OpenAI

client = OpenAI()

SRC_MCP_URL = os.environ.get("SRC_MCP_URL", "https://src.yourdomain.example/mcp")
GATEWAY_TOKEN = os.environ.get("GATEWAY_TOKEN", "")

mcp_tool = {
    "type": "mcp",
    "server_label": "src",
    "server_url": SRC_MCP_URL,
    "require_approval": "never",
}

if GATEWAY_TOKEN:
    mcp_tool["headers"] = {"Authorization": f"Bearer {GATEWAY_TOKEN}"}

response = client.responses.create(
    model="gpt-5",
    instructions=(
        "You control a Semantic Remote Control (SRC) hardware KVM node. "
        "First inspect system state, prefer headless SSH when ssh_ready=true, "
        "and otherwise use screenshots + keyboard-first HID."
    ),
    tools=[mcp_tool],
    input="Check whether SRC is online and report the target machine state.",
)

print(response.output_text)
