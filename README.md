# Semantic Remote Control
## Hardware-Level AI Orchestration

**Final Year Project**

**Author:** Ali Ganji (Z23599848)  
**Supervisor:** Dr. Sayed Pouria Talebi  
**Developed at:** LabXIII Ltd (UK)  
**Date:** April 2, 2026

![Logo](main/logo.png)

## Abstract
This report outlines the development and architectural framework of a novel system termed "Semantic Remote Control" (SRC). The project achieves comprehensive artificial intelligence (AI) control over computational hardware from initial power-on sequences before the presence of an operating system to high-level application orchestration. By leveraging a custom hardware interface constructed on a Raspberry Pi Zero running PiKVM v2, the AI decision layer operates autonomously in out-of-band environments, interpreting high-level semantic goals to navigate BIOS menus, provision operating systems, and interact with user interfaces via hardware-level video, keyboard, and mouse signals.

---

## 1. Introduction

The orchestration of computational resources typically requires a pre-existing underlying Operating System (OS) and dependent networking layers. Conventional configuration and management tools fail in bare-metal scenarios where the network stack or OS layer has not yet been initialized. This document introduces a paradigm designated as "Semantic Remote Control" (SRC), demonstrating an integration methodology that enables advanced Artificial Intelligence (AI) to interact directly with hardware states.

### Problem Statement
Traditional automation scripts require explicitly defined sequences and depend on established state spaces (e.g., SSH environments or OS APIs). They are rigid and generally unsuitable for environments that are completely air-gapped, structurally offline, or unprovisioned. 

### Proposed Solution
The proposed SRC model mitigates these limitations through a goal-oriented execution framework combined with a hardware abstraction layer. Instead of scripting individual steps, an AI agent interprets high-level objectives and enacts them by translating its decisions into physical operations—such as video frame capture and subsequent HID (Human Interface Device) injections.

## 2. Hardware Interface Architecture

A foundational requirement for bare-metal control is out-of-band management capability. The SRC project implements this using a custom-built infrastructure centered around cost-effective Single Board Computers (SBCs).

### Raspberry Pi Zero and PiKVM v2
The hardware foundation utilizes a Raspberry Pi Zero integrated with the PiKVM v2 software suite. PiKVM provides a robust platform for capturing HDMI/VGA video output and emulating keyboard and mouse inputs, essentially acting as an intelligent KVM (Keyboard, Video, Mouse) switch over IP.

### Physical Layer Interaction
Key capabilities provided by the hardware layer include:
- **Video Capture:** Continuous ingestion of physical display output, effectively granting visual access to the target machine's current state, including pre-boot and BIOS environments.
- **HID Simulation:** USB emulation translates generated commands into legitimate system inputs, bypassing software restrictions and network limitations.
- **Control Signals:** Integrated relay components permit physical governance over the hardware state, enabling hard power resets or manual startup procedures.

Because all operations occur precisely at the hardware layer, the SRC system ensures operability independent of the state of the target's network connectivity or software functionality, rendering it highly applicable to air-gapped systems.

## 3. AI Decision Layer

With the foundational KVM apparatus establishing sensory input and physical output capabilities, an advanced AI acts as the operational brain of the SRC. 

### Goal-Oriented Execution
Unlike contemporary robotic process automation (RPA) tools that run rigidly scripted chronologies, the AI layer processes high-level semantic objectives. A user provides a generalized goal (e.g., "Install Ubuntu Server version 22.04 with a 50GB root partition"). The AI system assesses the current hardware state via the captured video frames, correlates the screen context, and autonomously establishes a sequence of requisite operations.

### Pre-OS and BIOS Navigation
A major architectural triumph of this system is its ability to operate independently of the operating system. Because it has raw access to video frames and can emulate key presses (e.g., rapidly sending `F2` or `DEL` commands upon power stabilization), the AI can actively participate in the BIOS menu. It is capable of visually analyzing BIOS configurations, making decisions based on layout structures, adjusting boot priorities, and initiating OS installation sequences from attached media—all autonomously.

## 4. System Integration and Interface

To operationalize the AI against the PiKVM architecture, an intermediate coordination software layer was established.

### PiKVM API and the Model Context Protocol (MCP)
The PiKVM stack exposes a RESTful API and WebSockets interface to facilitate programmatic intervention. This capability was wrapped within a Model Context Protocol (MCP) server. Standardizing the interface via MCP enables LLMs (Large Language Models) running externally to invoke contextualized actions seamlessly natively and interpret responses across distributed components.

### Antigravity and OpenAI UI Integration
The encapsulated MCP service was directly imported into the "Antigravity" and OpenAI user interfaces. This bridges the gap between natural language prompts from an operator on a remote device and immediate hardware actions injected via the Raspberry Pi Zero infrastructure. The user interface allows remote control of any attached computer securely and effectively, leveraging bleeding-edge AI models to translate intention into keystrokes and pointer clicks over the network.

## 5. Conclusion

The Semantic Remote Control (SRC) framework exhibits a definitive conceptual shift from scripted infrastructure automation towards dynamic, AI-driven machine interaction. By establishing physical presence synthetically utilizing a Raspberry Pi Zero and PiKVM v2, and then mapping that capability directly to an AI language model via MCP routing, the system can reliably govern isolated computational environments from pre-boot through complete OS configuration.

This paradigm underscores the utility of "semantic instruction" acting below the software abstraction layer. The flexibility afforded by visual inference and simulated HID actions proposes significant academic and industrial implications for remote IT administration, air-gapped system maintenance, and fully autonomous infrastructure provisioning.