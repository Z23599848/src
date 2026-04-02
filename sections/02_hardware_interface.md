# Hardware Interface Architecture

A foundational requirement for bare-metal control is out-of-band management capability. The SRC project implements this using a custom-built infrastructure centered around cost-effective Single Board Computers (SBCs).

## Raspberry Pi Zero and PiKVM v2
The hardware foundation utilizes a Raspberry Pi Zero integrated with the PiKVM v2 software suite. PiKVM provides a robust platform for capturing HDMI/VGA video output and emulating keyboard and mouse inputs, essentially acting as an intelligent KVM (Keyboard, Video, Mouse) switch over IP.

## Physical Layer Interaction
Key capabilities provided by the hardware layer include:
- **Video Capture:** Continuous ingestion of physical display output, effectively granting visual access to the target machine's current state, including pre-boot and BIOS environments.
- **HID Simulation:** USB emulation translates generated commands into legitimate system inputs, bypassing software restrictions and network limitations.
- **Control Signals:** Integrated relay components permit physical governance over the hardware state, enabling hard power resets or manual startup procedures.

Because all operations occur precisely at the hardware layer, the SRC system ensures operability independent of the state of the target's network connectivity or software functionality, rendering it highly applicable to air-gapped systems.
