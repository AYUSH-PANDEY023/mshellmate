import { chownRemote, shQuote, zipRemote } from "@/services/sftpService";
import { NativeModules } from "react-native";

jest.mock("react-native", () => ({
  NativeModules: {
    ShellMateSsh: {
      exec: jest.fn(async () => ({ stdout: "", stderr: "", exitCode: 0 })),
    },
  },
  NativeEventEmitter: jest.fn(() => ({ addListener: jest.fn() })),
}));

describe("ShellMate SFTP Service", () => {
  it("quotes shell arguments safely", () => {
    expect(shQuote("my 'file'.txt")).toBe("'my '\\''file'\\''.txt'");
  });

  it("runs chown and zip via exec safely", async () => {
    await chownRemote("s1", "/var/www/app", "ubuntu:ubuntu");
    await zipRemote("s1", "/var/www/app", "/var/www/app.zip");
    expect(NativeModules.ShellMateSsh.exec).toHaveBeenCalledTimes(2);
  });
});
