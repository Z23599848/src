# 1. Introduction

## 1.1 Background and Motivation

The administration of computational infrastructure has historically depended on a functioning operating system and an established network connectivity layer. Conventional tools for remote system management—including Secure Shell (SSH), configuration management platforms such as Ansible and Puppet, and vendor-specific APIs—presuppose that the target machine has successfully completed its boot sequence and is responsive on the network. This assumption is so deeply embedded in modern DevOps tooling that it is rarely articulated explicitly, yet it represents a fundamental constraint on the scope of automated administration.

Simultaneously, the field of Artificial Intelligence has undergone a dramatic acceleration in capability, particularly in the domain of Large Language Models (LLMs). Starting with the demonstration that transformer-based models could perform few-shot learning across diverse tasks [Brown et al., 2020], subsequent research established that LLMs could be extended with structured reasoning chains [Wei et al., 2022] and, crucially, with the capacity to invoke external tools and APIs as part of their inference process [Schick et al., 2023]. The ReAct framework [Yao et al., 2023] demonstrated that models could interleave natural language reasoning with discrete tool invocations to solve tasks requiring multiple sequential steps. This capability—the grounding of language model cognition in real-world actions—constitutes the conceptual foundation upon which the Semantic Remote Control (SRC) framework is built.

In parallel, the KVM-over-IP category of hardware products has matured into a reliable, cost-effective mechanism for out-of-band machine access. Products such as PiKVM, built on commodity single-board computers, provide the ability to capture HDMI/CSI video output and inject USB keyboard and mouse events directly into the hardware bus of a target machine, independently of any software running on that machine [PiKVM Docs, 2024]. The SRC framework connects this hardware capability to AI agent decision-making for the first time.

The standardisation of the interface between AI agents and external capabilities was further advanced by the introduction of the Model Context Protocol (MCP) by Anthropic in late 2024 [Anthropic, 2024]. MCP defines a structured, language-agnostic protocol by which a host application discovers and invokes capabilities exposed by a server process, communicating via JSON-RPC over standard I/O streams. This protocol makes SRC interoperable with any MCP-compatible AI client—including Claude Desktop and OpenHands—without requiring modification of the AI model itself.

---

## 1.2 Problem Statement

Despite the maturation of both AI agent technology and hardware-remote-access tooling, a fundamental gap persists: no open, standardised mechanism exists for an AI agent to control a machine at the hardware level, operating independently of the target machine's software state. This gap manifests most acutely in three operational scenarios:

**Air-gapped and structurally offline systems.** Security-sensitive environments employ physical network isolation as a primary defence. Research on air-gapped system security [Guri et al., 2015] demonstrates that even supposedly isolated systems are subject to covert physical-channel attacks; legitimate remote administration of such systems, however, remains manual and labour-intensive. An AI agent that operates through a KVM hardware path could automate administrative tasks on air-gapped systems without any network connectivity to the target host.

**Bare-metal provisioning and pre-OS environments.** The earliest phases of system lifecycle management—BIOS configuration, boot order adjustment, operating system installation—occur before any OS is present and are therefore invisible to all network-based automation tooling. Robotic Process Automation (RPA) [van der Aalst et al., 2018], which simulates user interaction at the application layer, cannot address this phase either, as it depends on a running environment. This is a complete blind spot in contemporary infrastructure automation.

**Recovery from catastrophic failure states.** A machine that has entered a kernel panic, failed to mount its root filesystem, or been rendered unresponsive by a misconfigured network stack requires physical-layer intervention. An AI agent with KVM-level access could autonomously diagnose failure modes from boot-time console output and enact recovery procedures.

Web agents such as WebGPT [Nakano et al., 2022] and Mind2Web [Deng et al., 2023] demonstrate that LLMs can navigate graphical interfaces autonomously, but operate entirely within the software abstraction layer. API-calling agents such as Gorilla [Patil et al., 2023] depend on structured API schemas and are equally inapplicable to hardware-level interaction. SRC addresses a distinct and lower-level problem: autonomous machine control in the absence of any software interface.

---

## 1.3 Novel Contribution

This project makes the following specific technical contributions:

1. **The first open-source MCP server for physical KVM control.** The `open-operator-pikvm-mcp` component implements the Model Context Protocol specification [Anthropic, 2024], exposing thirteen structured tools (snapshot, OCR, keyboard, mouse, power) to any MCP-compatible AI agent. No prior open implementation of LLM-to-KVM integration existed at the time of development.

2. **A two-tier credential-isolating proxy architecture.** The `pikvm-agent-bridge` acts as a hardened intermediary, enforcing the principle of least privilege [Saltzer & Schroeder, 1975]: the AI agent receives a distinct, limited-scope bearer token while the PiKVM's root credentials are never exposed to the agent context. The bridge enforces power-action gating, rate limiting, and request logging independently of agent behaviour.

3. **Semantic goal execution at the sub-OS abstraction layer.** The framework enables an AI agent to receive high-level natural-language objectives and autonomously decompose them into BIOS navigation, boot media selection, and installer interaction—without scripted sequences or OS dependency. This extends the goal-oriented execution paradigm of ReAct [Yao et al., 2023] into a domain those systems cannot address.

4. **An operational safety model for AI hardware control.** Because hardware-level errors (an unintended power cycle, a bad BIOS change) are more severe than application-layer errors, the framework introduces: configurable power-action gating, token-bucket rate limiting, a structured audit log with per-request provenance, and an OCR confidence advisory mechanism. These operationalise the autonomic computing principle of self-protection [Kephart & Chess, 2003].

The remainder of this report is structured as follows. §2 describes the hardware interface architecture. §3 analyses the AI decision layer. §4 documents MCP integration. §5 presents the development methodology. §6 formalises the system architecture. §7 evaluates the system. §8 concludes with findings and future directions.

---

### References (this section)

| Key | Full Citation |
|---|---|
| [Brown et al., 2020] | Brown, T. et al. "Language Models are Few-Shot Learners." *NeurIPS*, 2020. |
| [Wei et al., 2022] | Wei, J. et al. "Chain-of-Thought Prompting Elicits Reasoning in LLMs." *NeurIPS*, 2022. |
| [Schick et al., 2023] | Schick, T. et al. "Toolformer: Language Models Can Teach Themselves to Use Tools." *NeurIPS*, 2023. |
| [Yao et al., 2023] | Yao, S. et al. "ReAct: Synergizing Reasoning and Acting in Language Models." *ICLR*, 2023. |
| [van der Aalst et al., 2018] | van der Aalst, W. et al. "Robotic Process Automation." *BISE*, 2018. |
| [Guri et al., 2015] | Guri, M. et al. "BitWhisper: Covert Signaling Channel Between Air-Gapped Computers." *IEEE CSF*, 2015. |
| [Nakano et al., 2022] | Nakano, R. et al. "WebGPT: Browser-Assisted Question-Answering with Human Feedback." *arXiv*, 2022. |
| [Deng et al., 2023] | Deng, X. et al. "Mind2Web: Towards a Generalist Agent for the Web." *NeurIPS*, 2023. |
| [Patil et al., 2023] | Patil, S. et al. "Gorilla: Large Language Model Connected with Massive APIs." *arXiv*, 2023. |
| [Anthropic, 2024] | Anthropic. "Model Context Protocol Specification." 2024. |
| [Saltzer & Schroeder, 1975] | Saltzer, J.H. & Schroeder, M.D. "The Protection of Information in Computer Systems." *IEEE*, 1975. |
| [Kephart & Chess, 2003] | Kephart, J.O. & Chess, D.M. "The Vision of Autonomic Computing." *Computer*, 2003. |
| [PiKVM Docs, 2024] | PiKVM Contributors. "PiKVM v2 Documentation." 2024. |
