import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";

const KEY = "pos.session.v1";
let cache = null; // in-memory copy so each request doesn't hit the keychain
const isWeb = Platform.OS === "web";
const webStorage = () => (typeof window !== "undefined" ? window.localStorage : null);

// Holds { accessToken, refreshToken, user, mustChangePassword }
export const session = {
    async load() {
        try {
            const raw = isWeb ? webStorage()?.getItem(KEY) ?? null : await SecureStore.getItemAsync(KEY);
            cache = raw ? JSON.parse(raw) : null;
        } catch {
            cache = null;
        }
        return cache;
    },
    get() { return cache; },
    async set(data) {
        cache = data;
        const raw = JSON.stringify(data);
        if (isWeb) webStorage()?.setItem(KEY, raw);
        else await SecureStore.setItemAsync(KEY, raw);
    },
    async clear() {
        cache = null;
        try {
            if (isWeb) webStorage()?.removeItem(KEY);
            else await SecureStore.deleteItemAsync(KEY);
        } catch { /* ignore */ }
    },
};