module.exports = {
  testEnvironment: "node",
  transform: {
    "^.+\\.(ts|tsx|js|jsx|mjs)$": "<rootDir>/jest.ts-transformer.cjs",
  },
  moduleNameMapper: {
    "^react-native$": "<rootDir>/jest.rn-mock.cjs",
    "^expo-secure-store$": "<rootDir>/jest.rn-mock.cjs",
    "^expo-sqlite$": "<rootDir>/jest.rn-mock.cjs",
    "^expo-file-system$": "<rootDir>/jest.rn-mock.cjs",
    "^expo-sharing$": "<rootDir>/jest.rn-mock.cjs",
    "^expo-document-picker$": "<rootDir>/jest.rn-mock.cjs",
    "^@/(.*)$": "<rootDir>/src/$1",
  },
  testPathIgnorePatterns: ["/node_modules/", "/android/"],
};
