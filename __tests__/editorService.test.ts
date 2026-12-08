import { RemoteConflictError, saveRemoteFileWithSafety } from "@/services/editorService";
import { NativeModules } from "react-native";

jest.mock("react-native", () => ({
  NativeModules: { ShellMateSsh: { sftpWriteText: jest.fn() } },
  NativeEventEmitter: jest.fn(() => ({ addListener: jest.fn() })),
}));

const request = {
  sessionId: "s1", remotePath: "/etc/nginx/nginx.conf",
  content: "worker_processes 1;", openedRevision: "original-version", autoBackup: true,
};

describe("ShellMate Editor Service", () => {
  it("passes the opened version and maps a native conflict", async () => {
    NativeModules.ShellMateSsh.sftpWriteText.mockRejectedValueOnce({ code: "SFTP_EDIT_CONFLICT" });
    await expect(saveRemoteFileWithSafety(request)).rejects.toThrow(RemoteConflictError);
    expect(NativeModules.ShellMateSsh.sftpWriteText).toHaveBeenLastCalledWith(
      "s1", request.remotePath, request.content, request.openedRevision, true
    );
  });

  it("keeps backup enabled during an approved overwrite and propagates storage failure", async () => {
    NativeModules.ShellMateSsh.sftpWriteText.mockRejectedValueOnce(new Error("Backup failed"));
    await expect(saveRemoteFileWithSafety({ ...request, forceOverwrite: true })).rejects.toThrow("Backup failed");
    expect(NativeModules.ShellMateSsh.sftpWriteText).toHaveBeenLastCalledWith(
      "s1", request.remotePath, request.content, null, true
    );
  });
});
