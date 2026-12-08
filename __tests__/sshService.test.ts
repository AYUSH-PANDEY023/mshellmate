jest.mock("react-native", () => ({
  NativeModules: {
    ShellMateSsh: {
      exec: jest.fn(async () => ({ stdout: "", stderr: "", exitCode: 0 })),
      connect: jest.fn(),
    },
  },
  NativeEventEmitter: jest.fn(() => ({ addListener: jest.fn() })),
}));

jest.mock("@/services/database", () => ({ getKnownHost: jest.fn(), saveKnownHost: jest.fn() }));
jest.mock("@/services/secureStorage", () => ({
  SecureStorage: { getSecret: jest.fn(async () => null), hostPasswordKey: (id: string) => id },
}));

import { connectHost, HostKeyVerificationError, installPublicKeyOnServer } from "@/services/sshService";
import { getKnownHost, saveKnownHost } from "@/services/database";
import type { HostConfig } from "@/types/ssh";
import { NativeModules } from "react-native";


const fingerprint = (char: string) => "SHA256:" + char.repeat(43);
const jump: HostConfig = {
  id: "jump", host: "jump.example", port: 22, username: "user", label: "Jump",
  authMethod: "password", groupName: "Servers", tags: [], color: "#000",
  keepAliveMs: 15000, autoReconnect: true, portForwards: [], createdAt: 1,
};
const destination = { ...jump, id: "target", host: "target.example", jumpHostId: jump.id };
const challenge = (hop: string, key: string, code = "HOST_KEY_UNKNOWN") => ({
  code, message: JSON.stringify({ hop, fingerprint: key, keyType: "ssh-ed25519" }),
});

describe("ShellMate SSH Service", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (getKnownHost as jest.Mock).mockResolvedValue(null);
  });

  it("installs public key safely via ssh-copy-id equivalent", async () => {
    await installPublicKeyOnServer("s1", "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITest user@phone");
    expect(NativeModules.ShellMateSsh.exec).toHaveBeenCalledTimes(1);
  });

  it("pins both explicitly approved keys on retry", async () => {
    const native = NativeModules.ShellMateSsh.connect as jest.Mock;
    native.mockRejectedValueOnce(challenge("jump", fingerprint("A")))
      .mockRejectedValueOnce(challenge("destination", fingerprint("B")))
      .mockResolvedValueOnce({ sessionId: "s1", fingerprint: fingerprint("B") });
    const prompt = jest.fn(async () => true);
    await connectHost("s1", destination, [jump, destination], prompt);
    expect(prompt.mock.calls).toHaveLength(2);
    expect(native.mock.calls[2]?.[1]).toMatchObject({
      expectedFingerprint: fingerprint("B"), jumpHost: { expectedFingerprint: fingerprint("A") },
    });
    expect(saveKnownHost).toHaveBeenCalledTimes(2);
  });

  it("stops a reconnect with an unverified key", async () => {
    const native = NativeModules.ShellMateSsh.connect as jest.Mock;
    native.mockRejectedValueOnce(challenge("destination", fingerprint("B"), "HOST_KEY_MISMATCH"));
    await expect(connectHost("s1", destination, [jump, destination])).rejects.toThrow(HostKeyVerificationError);
    expect(native).toHaveBeenCalledTimes(1);
    expect(saveKnownHost).not.toHaveBeenCalled();
  });

  it("stops when the approved fingerprint changes before retry", async () => {
    const native = NativeModules.ShellMateSsh.connect as jest.Mock;
    native.mockRejectedValueOnce(challenge("destination", fingerprint("A")))
      .mockRejectedValueOnce(challenge("destination", fingerprint("B"), "HOST_KEY_MISMATCH"));
    const prompt = jest.fn(async () => true);
    await expect(connectHost("s1", destination, [jump, destination], prompt)).rejects.toThrow(HostKeyVerificationError);
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(saveKnownHost).not.toHaveBeenCalled();
  });
});
