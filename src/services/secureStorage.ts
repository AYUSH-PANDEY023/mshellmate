import * as SecureStore from "expo-secure-store";

const PREFIX = "shellmate_sec_";

export const SecureStorage = {
  async setSecret(key: string, value: string): Promise<void> {
    await SecureStore.setItemAsync(PREFIX + key, value, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
  },
  async getSecret(key: string): Promise<string | null> {
    return SecureStore.getItemAsync(PREFIX + key);
  },
  async deleteSecret(key: string): Promise<void> {
    await SecureStore.deleteItemAsync(PREFIX + key);
  },
  hostPasswordKey: (hostId: string) => `host_pw_${hostId}`,
  hostPrivateKey: (hostId: string) => `host_pk_${hostId}`,
  hostPassphraseKey: (hostId: string) => `host_pp_${hostId}`,
  geminiApiKey: () => "gemini_api_key",
};
