# MshellMate Manual Test Checklist (Phase 2.5 Settings)

- [ ] **1. Terminal**: Change theme (Dracula/Nord/Gruvbox), font family, font size (9-22sp), cursor style/blink, scrollback, bell, keep-awake, default fullscreen, pinch-zoom; verify live preview updates and persists across app restart.
- [ ] **2. Selection & Clipboard**: Adjust long-press delay (300-700ms), toggle auto-clear selection, multi-line paste confirm, clipboard auto-clear (30/60s), and secret-copy warning.
- [ ] **3. Keyboard & Extra Keys**: Toggle extra-keys bar, add/remove keys in layout, test sticky Ctrl/Alt, key haptic feedback, and hardware shortcuts.
- [ ] **4. Connection**: Toggle auto-reconnect, adjust KeepAlive / Command Timeout / Default Port / Username, switch host key policy (ask/strict).
- [ ] **5. Security**: Enable Biometric App Lock & Vault Lock, test Auto-Lock timeout, toggle FLAG_SECURE, verify Risk Guard disable warning, clear command history, confirm redaction has no toggle.
- [ ] **6. AI (Gemini)**: Toggle AI features, save Gemini API key in SecureStore, tap "Save & Test Key", confirm redaction notice is visible.
- [ ] **7. Highlighting & Snippets**: Add/remove keyword regex rules, verify live terminal highlighting, toggle snippet variable prompts.
- [ ] **8. Notifications**: Toggle long-running command alerts, adjust min threshold, toggle disconnect/reconnect alerts.
- [ ] **9. Backup & Data**: Verify `"SSH keys are not included in backups."` note, export & restore encrypted backup (hosts + snippets + settings), test Clear All Data double-confirm.
- [ ] **10. About**: Verify version, Ayush Pandey credit, Export Redacted Logs, Licenses modal, Privacy Policy modal, Report Issue link.
