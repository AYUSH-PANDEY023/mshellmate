<div align="center">

<img src="assets/icon.svg" width="116" height="116" alt="MshellMate Official Logo" />

# MshellMate

### Official Android SSH, SFTP & Autonomous AI VPS Manager

<a href="https://github.com/AYUSH-PANDEY023/mshellmate/releases/latest"><img src="https://img.shields.io/github/v/release/AYUSH-PANDEY023/mshellmate?style=for-the-badge&color=7C3AED&label=Latest%20APK" alt="Latest APK" /></a>
<a href="https://github.com/AYUSH-PANDEY023/mshellmate/releases"><img src="https://img.shields.io/github/downloads/AYUSH-PANDEY023/mshellmate/total?style=for-the-badge&color=22C55E" alt="Downloads" /></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/License-All_Rights_Reserved-EF4444?style=for-the-badge" alt="All Rights Reserved" /></a>
<a href="https://github.com/AYUSH-PANDEY023/mshellmate/releases/latest"><img src="https://img.shields.io/badge/Android-7.0%2B-18181B?style=for-the-badge&logo=android&logoColor=22C55E" alt="Android 7.0 or later" /></a>
<a href="https://github.com/AYUSH-PANDEY023"><img src="https://img.shields.io/badge/Original_Creator-Ayush_Pandey-18181B?style=for-the-badge&logo=github" alt="Original Creator" /></a>

<br />

**[⬇️ Download Official MshellMate.apk (Latest)](https://github.com/AYUSH-PANDEY023/mshellmate/releases/latest)**

<p align="center">
  <a href="#key-features">Features</a> •
  <a href="#quick-install-android">Quick Install</a> •
  <a href="#security--reliability-hardening">Security</a> •
  <a href="#on-device-localhost-ubuntu-arm64-beta">Local Ubuntu</a> •
  <a href="#license--ownership">License</a>
</p>

*Originally conceived, designed, and first built by **Ayush Pandey (@AYUSH-PANDEY023)**. Manage Linux VPS servers, browse SFTP files, monitor live CPU/RAM/PM2 metrics, and run a Codex-style autonomous AI coding agent — directly from Android.*

</div>

---

> **Official Repository & Copyright Notice**: `AYUSH-PANDEY023/mshellmate` is the **original and only official repository** of **MshellMate**. This codebase is **Source-Available (All Rights Reserved)** — copying, modifying, rebranding, or redistributing any part of this project without written permission is strictly prohibited and subject to DMCA takedown. See [LICENSE](LICENSE).

---

## Key Features

| Feature | Description |
| :--- | :--- |
| **Autonomous VPS Coding Agent** | Connect **Google Gemini**, **Anthropic Claude**, **OpenAI / Codex**, or any OpenAI-compatible API (strict BYOK) over your live SSH session. Give a task — the agent inspects files, patches code, runs builds & tests, self-heals errors, and restarts services with **per-file / 1-tap Git rollback** and SQLite history. |
| **Native SSH & Multi-Session** | Fast native JSch Kotlin SSH engine with Multi-Session Switcher, Jump Hosts, Local/Remote Port Forwarding (`-L` / `-R`), hardware keyboard shortcuts, and strict pre-auth host-key fingerprint verification. |
| **SFTP Manager & Code Editor** | Browse remote files, edit code with syntax highlighting, view inline diffs, edit `.env` secrets safely, and auto-backup before saving. |
| **Live Server Monitor & PM2** | Real-time CPU, RAM, and Disk sparklines, process inspector, and 1-tap PM2 controls bound strictly to the active SSH session. |
| **Local-First Security** | Zero backend servers, zero telemetry. Credentials & API keys stay encrypted in **Android Keystore** with Biometric Vault Lock, `FLAG_SECURE`, secret redaction, and destructive command guard. |
| **Calm Dark Developer UI** | AMOLED-friendly dark UI with violet accents (`#7C3AED`), Review Mode vs. Full-Auto Mode, and encrypted `.mshellmate` backups. |

---

## Quick Install (Android)

The universal APK requires **Android 7.0 (API 24)** or later and includes 32-bit and 64-bit ARM and x86 builds. On-device Ubuntu requires **ARM64**.

1. Download **`MshellMate.apk`** from the **[Latest Official Release](https://github.com/AYUSH-PANDEY023/mshellmate/releases/latest)**.
2. Install the APK (allow *"Install from unknown sources"* if prompted by Android).
3. Add your VPS host (Password or SSH Key) and connect.
4. *(Optional)* Open **AI → Agent**, tap **Sign In**, and paste your Google Gemini, Anthropic Claude, OpenAI, or OpenAI-compatible API key.

### Verify APK Checksum

```bash
sha256sum -c MshellMate.apk.sha256
```

---

## Security & Reliability Hardening

- **Pre-Auth SSH Host Key Verification**: Verifies both **jump-host** and **destination** SHA-256 fingerprints during key exchange before any credentials are sent; halts auto-reconnect immediately on unknown or changed keys.
- **Safe Atomic Remote Saves**: Remote Editor, AI Diffs, and `.env` Secret Editor perform content-based conflict detection, abort if mandatory `.bak` backup creation fails, and stage writes to a sibling temp file before atomic `mv`.
- **Session-Bound Files & Monitor**: SFTP directory listings, clipboard operations, storage bars, and Monitor metrics/PM2 logs are strictly bound to their originating SSH session; stale responses after host switches are discarded and destructive confirmations display the target host.
- **Per-File Agent Rollback**: Autonomous Agent (Gemini, Anthropic Claude, OpenAI/Custom — strict BYOK) records per-file recovery state tied to the original host and workspace, previews restored vs. removed files, preserves unrelated edits, and stops automatically if newer external changes exist.

---

## On-Device Localhost Ubuntu ARM64 (Beta)

Run a standalone **PRoot-based Ubuntu 24.04 ARM64** runtime directly inside MshellMate without needing root access:

- Built-in **Terminal** & **Local File Explorer / Editor**
- Direct **phone file import** into your Ubuntu workspace
- **1-tap Dev Stack** setup including: `Node 22`, `Python 3`, `Canvas`, `Sharp`, `SQLite`, `FFmpeg`, and `PM2`

> *Note: On-device Ubuntu requires an ARM64 Android device.*

---

## License & Ownership

- **Copyright (c) 2026 Ayush Pandey ([@AYUSH-PANDEY023](https://github.com/AYUSH-PANDEY023)) — All Rights Reserved.**
- Public visibility is provided for transparency and official APK verification only.
- **Unauthorized copying, modification, rebranding, or redistribution is strictly prohibited.** Read the full terms in **[LICENSE](LICENSE)**.

<div align="center">

Built from scratch by **[Ayush Pandey (@AYUSH-PANDEY023)](https://github.com/AYUSH-PANDEY023)**

⭐ Drop a **Star** if MshellMate helps you manage your servers faster!

</div>
