# AI Decision Layer

With the foundational KVM apparatus establishing sensory input and physical output capabilities, an advanced AI acts as the operational brain of the SRC. 

## Goal-Oriented Execution
Unlike contemporary robotic process automation (RPA) tools that run rigidly scripted chronologies, the AI layer processes high-level semantic objectives. A user provides a generalized goal (e.g., "Install Ubuntu Server version 22.04 with a 50GB root partition"). The AI system assesses the current hardware state via the captured video frames, correlates the screen context, and autonomously establishes a sequence of requisite operations.

## Pre-OS and BIOS Navigation
A major architectural triumph of this system is its ability to operate independently of the operating system. Because it has raw access to video frames and can emulate key presses (e.g., rapidly sending `F2` or `DEL` commands upon power stabilization), the AI can actively participate in the BIOS menu. It is capable of visually analyzing BIOS configurations, making decisions based on layout structures, adjusting boot priorities, and initiating OS installation sequences from attached media—all autonomously.

## Keyboard-First / Hotkey-First Actuation Hierarchy
To maximize reliability across varying screen resolutions, display scaling factors, and pre-OS environments, the AI decision layer enforces a strict **Keyboard-First / Hotkey-First policy**:
1. **Keyboard Shortcuts & Hotkeys (`ShortcutAction` / `pikvm_send_shortcut`)**: System and application hotkeys (such as `Win+R`, `Alt+Tab`, `Ctrl+Shift+Esc`, `Alt+F4`, `Ctrl+C`, `Ctrl+V`) are prioritized to open dialogs, switch contexts, and trigger actions deterministically.
2. **Navigation Keystrokes & Text Entry (`KeyAction` / `TypeAction` / `pikvm_send_key` / `pikvm_type_text`)**: Discrete navigation keys (`Tab`, `Shift+Tab`, `Enter`, `Space`, `Escape`, arrow keys, and `F1`–`F12`) are used to focus inputs, confirm dialogs, and traverse BIOS/UEFI or installer menus.
3. **Mouse Fallback (`ClickAction` / `pikvm_mouse_move` / `pikvm_mouse_click`)**: Coordinate-based mouse movement and clicking are reserved strictly as a last-resort fallback when a target UI element cannot be reached or actuated via keyboard.
