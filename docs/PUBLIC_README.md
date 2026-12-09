<div align="center">

# MshellMate

### Next-Gen Android SSH, SFTP & Autonomous AI VPS Manager

<a href="https://github.com/AYUSH-PANDEY023/mshellmate-releases/releases/latest"><img src="https://img.shields.io/github/v/release/AYUSH-PANDEY023/mshellmate-releases?style=for-the-badge&color=7C3AED&label=Latest%20APK" alt="Latest APK" /></a>
<a href="https://github.com/AYUSH-PANDEY023/mshellmate-releases/releases"><img src="https://img.shields.io/github/downloads/AYUSH-PANDEY023/mshellmate-releases/total?style=for-the-badge&color=22C55E" alt="Downloads" /></a>
<a href="https://github.com/AYUSH-PANDEY023/mshellmate-releases/releases/latest"><img src="https://img.shields.io/badge/Android-7.0%2B-18181B?style=for-the-badge&logo=android&logoColor=22C55E" alt="Android 7.0 or later" /></a>
<a href="https://github.com/AYUSH-PANDEY023"><img src="https://img.shields.io/badge/Distribution-Free%20APK%20%E2%80%A2%20Closed%20Source-18181B?style=for-the-badge" alt="Closed Source" /></a>

<br />

**[Download Latest MshellMate.apk](https://github.com/AYUSH-PANDEY023/mshellmate-releases/releases/latest)**

*Manage Linux VPS servers, browse SFTP files, monitor live CPU/RAM/PM2 metrics, and run a Codex-style autonomous AI coding agent — right from your Android phone.*

</div>

---

## Highlights

| Feature | What It Does |
| :--- | :--- |
| **Autonomous VPS Coding Agent** | Connect **Google Gemini** or **OpenAI / Codex** over your active SSH session. Give a goal — the agent inspects files, patches code, runs builds & tests, self-heals errors, and restarts services with **1-tap Git rollback**. |
| **Full SSH Terminal & Multi-Session** | Fast native SSH with Jump Hosts, Local/Remote Port Forwarding (`-L` / `-R`), hardware keyboard shortcuts, and host-key fingerprint verification. |
| **SFTP File Manager & Code Editor** | Browse remote directories, edit code with syntax highlighting, view inline diffs, and auto-backup before saving. |
| **Live Server Monitor & DevOps Suite** | Real-time CPU, RAM, Disk sparklines, process inspector, and 1-tap PM2 controls. |
| **Zero-Compromise Security** | Credentials & API keys encrypted in **Android Keystore**, Biometric Vault Lock, `FLAG_SECURE` screen protection, automatic secret redaction, and destructive command guard. |
| **Calm Dark Developer UI** | AMOLED-friendly dark interface with violet accents (`#7C3AED`), Review Mode vs. Full-Auto Mode, and persistent SQLite session history. |

---

## Quick Install (Android)

The universal APK requires Android 7.0 (API 24) or later and includes 32-bit and 64-bit ARM and x86 builds. On-device Ubuntu requires ARM64.

1. Open the **[Latest Release](https://github.com/AYUSH-PANDEY023/mshellmate-releases/releases/latest)** and download **`MshellMate.apk`**.
2. Tap the downloaded APK and allow **"Install from unknown sources"** if prompted.
3. Launch **MshellMate**, add your VPS host (Password or SSH Key), and connect.
4. *(Optional)* Open **AI -> Agent**, tap **Sign In**, and paste your Google Gemini or OpenAI API key.

### Verify APK Checksum

```bash
sha256sum -c MshellMate.apk.sha256
```

---

## Privacy & Security

- **Local-First**: All host configs, SSH keys, and AI API keys stay strictly on your device inside Android Keystore & local SQLite.
- **No Telemetry / No Middleman Server**: Connections go directly from your Android device to your VPS and your chosen AI provider.
- **Encrypted Backups**: Export and restore `.mshellmate` backups protected with your own password (SSH keys excluded by design).

---

<div align="center">

Built with precision by **[Ayush Pandey (@AYUSH-PANDEY023)](https://github.com/AYUSH-PANDEY023)**

If MshellMate saves you time on your servers, drop a **Star** on this repository!

</div>
