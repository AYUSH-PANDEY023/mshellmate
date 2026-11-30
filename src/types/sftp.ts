export interface RemoteEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  mtime: number;
  permissions: string;
  permissionsOctal: string;
  uid: number;
  gid: number;
}

export interface LocalEntry {
  name: string;
  uri: string;
  isDir: boolean;
  size: number;
}

export interface TransferTask {
  id: string;
  sessionId: string;
  direction: "upload" | "download";
  localPath: string;
  remotePath: string;
  fileName: string;
  percent: number;
  status: "queued" | "running" | "done" | "error";
  error?: string;
}
