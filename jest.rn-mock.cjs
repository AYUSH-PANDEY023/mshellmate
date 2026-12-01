module.exports = {
  NativeModules: {
    ShellMateSsh: {
      connect: jest.fn(),
      startShell: jest.fn(),
      write: jest.fn(),
      resize: jest.fn(),
      exec: jest.fn(),
      disconnect: jest.fn(),
      sftpList: jest.fn(),
      sftpRename: jest.fn(),
      sftpDelete: jest.fn(),
      sftpReadText: jest.fn(),
      sftpWriteText: jest.fn(),
    },
  },
  NativeEventEmitter: jest.fn().mockImplementation(() => ({
    addListener: jest.fn(() => ({ remove: jest.fn() })),
  })),
  Platform: { OS: "android", select: (o) => o.android ?? o.default },
  Vibration: { vibrate: jest.fn() },
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
};
