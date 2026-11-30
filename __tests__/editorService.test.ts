import { RemoteConflictError, saveRemoteFileWithSafety } from "@/services/editorService";
import { NativeModules } from "react-native";

jest.mock("react-native", () => ({
  NativeModules: {
    ShellMateSsh: {
      stat: jest.fn(),
      sftpStat: jest.fn(async () => ({ size: 100, mtime: 5000, permissionsOctal: "644" })),
      sftpWriteText: jest.fn(async () => ({ mtime: 6000 })),
      exec: jest.fn(async () => ({ stdout: "", stderr: "", exitCode: 0 })),
    },
  },
  NativeEventEmitter: jest.fn(() => ({ addListener: jest.fn() })),
}));

describe("ShellMate Editor Service", () => {
  it("throws RemoteConflictError when remote mtime is newer", async () => {
    await expect(
      saveRemoteFileWithSafety({
        sessionId: "s1",
        remotePath: "/etc/nginx/nginx.conf",
        content: "worker_processes 1;",
        openedMtime: 1000,
        autoBackup: true,
      })
    ).rejects.toThrow(RemoteConflictError);
  });

  it("creates .bak backup and writes when forceOverwrite is true", async () => {
    const res = await saveRemoteFileWithSafety({
      sessionId: "s1",
      remotePath: "/etc/nginx/nginx.conf",
      content: "worker_processes 2;",
      openedMtime: 1000,
      autoBackup: true,
      forceOverwrite: true,
    });
    expect(res.mtime).toBe(6000);
    expect(NativeModules.ShellMateSsh.exec).toHaveBeenCalledTimes(1);
  });
});
