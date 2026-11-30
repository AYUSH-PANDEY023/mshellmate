import { installPublicKeyOnServer } from "@/services/sshService";
import { NativeModules } from "react-native";

jest.mock("react-native", () => ({
  NativeModules: {
    ShellMateSsh: {
      exec: jest.fn(async () => ({ stdout: "", stderr: "", exitCode: 0 })),
    },
  },
  NativeEventEmitter: jest.fn(() => ({ addListener: jest.fn() })),
}));

describe("ShellMate SSH Service", () => {
  it("installs public key safely via ssh-copy-id equivalent", async () => {
    await installPublicKeyOnServer("s1", "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITest user@phone");
    expect(NativeModules.ShellMateSsh.exec).toHaveBeenCalledTimes(1);
  });
});
