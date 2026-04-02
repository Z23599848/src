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

## Supplementary Hardware Modules

To ensure persistent out-of-band management and reliability, the architecture utilizes additional dedicated components:

- **Cellular Out-of-Band Network:** The [Pimoroni Clipper HAT](https://learn.pimoroni.com/article/getting-started-with-clipper-hat) provides an independent LTE/4G route, utilizing tools like [pgrok](https://github.com/pgrok/pgrok) for secure tunneling.
- **Hardware Video Ingestion:** The [Waveshare HDMI to CSI Adapter](https://www.waveshare.com/wiki/HDMI_to_CSI_Adapter) interfaces directly with the Pi Zero's camera port for low-latency physical screen capture.
- **System Resilience:** A [UPS HAT for Raspberry Pi Zero](https://thepihut.com/products/uninterruptible-power-supply-ups-hat-for-raspberry-pi-zero?variant=39964725969091&country=GB&currency=GBP) ensures the control node remains powered independently of the target host.

<div align="center">
  <img src="../pic/clipper-hat-4.webp" width="30%" alt="Clipper HAT" />
  <img src="../pic/hdmi-to-csi-adapter-for-raspberry-pi-waveshare-wav-19137-29840051830979_800x.jpg" width="30%" alt="HDMI to CSI" />
  <img src="../pic/uninterruptible-power-supply-ups-hat-for-raspberry-pi-zero-waveshare-wav-19739-28764851863747_800x.jpg" width="30%" alt="UPS HAT" />
</div>

## Assembled Hardware Interface

<div align="center">
  <img src="../pic/src_pic1.jpg" width="30%" alt="Assembled Hardware View 1" />
  <img src="../pic/src_pic2.jpg" width="30%" alt="Assembled Hardware View 2" />
  <img src="../pic/src_pic3.jpg" width="30%" alt="Assembled Hardware View 3" />
</div>
