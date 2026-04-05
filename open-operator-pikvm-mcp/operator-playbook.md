# Operator Playbook

This MCP server gives a computer-operator agent a safe way to drive a physical machine through PiKVM.

## Suggested Operating Pattern

1. Start with `pikvm_get_state` to confirm the KVM is online and the streamer is active.
2. Use `pikvm_capture_snapshot` before making any visual decision.
3. Use `pikvm_ocr_screen` to read text labels, dialogs, and console output.
4. Prefer `pikvm_type_text` and `pikvm_send_shortcut` over raw key-by-key `pikvm_send_key` control.
5. Use `pikvm_mouse_click` only after the target UI element is visually confirmed via snapshot.
6. Treat `pikvm_power_action` as destructive — only invoke it with explicit user permission.

---

## OCR vs Snapshot Decision Tree

Tesseract OCR (used internally by PiKVM) works well on standard text-mode and legacy BIOS screens
but struggles with graphical UEFI themes, anti-aliased fonts, and low-contrast palettes.

```
pikvm_ocr_screen() called
        │
        ├─► Result contains [OCR_LOW_CONFIDENCE] marker?
        │         │
        │         ├─► YES → Discard OCR text.
        │         │         Call pikvm_capture_snapshot().
        │         │         Describe what you see in the image visually (no OCR).
        │         │         Make decisions based on visual layout.
        │         │
        │         └─► NO  → Trust the OCR text. Proceed.
        │
        └─► OCR result is present but ambiguous?
                  │
                  └─► Cross-reference with a pikvm_capture_snapshot().
                      The screenshot is always the source of truth if OCR and
                      visual inspection disagree.
```

### When To Always Use Snapshot Instead of OCR

- UEFI graphical setup utilities (coloured backgrounds, icon-heavy layout).
- Boot splash screens with logo graphics.
- Any screen where OCR returns an empty string or < 10 characters for a full frame.
- Video game–style menus or non-standard text rendering.

---

## Safety Notes

- The agent must not assume the target machine is idle or in a known UI state.
- The agent must not use power controls, BIOS navigation, or login changes unless the user explicitly requests them.
- After any `pikvm_power_action`, wait at least 10 seconds before the next `pikvm_capture_snapshot` — the machine needs time to POST.
- If the agent gets stuck in a repetitive loop (e.g., pressing the same key with no visible screen change), call `pikvm_hid_reset` and then `pikvm_capture_snapshot` before continuing.
- Never store or log the raw BRIDGE_TOKEN — it grants full hardware control.
