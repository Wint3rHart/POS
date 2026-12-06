import { Platform } from "react-native";

// Web runs on localhost:8081 alongside the backend, so localhost:5000 works regardless of Wi-Fi IP changes.
// Native devices use EXPO_PUBLIC_API_URL from .env.local (your PC's LAN IP).
const NATIVE_URL = process.env.EXPO_PUBLIC_API_URL || "http://192.168.100.160:5000/api";
const WEB_URL = process.env.EXPO_PUBLIC_WEB_API_URL || "http://localhost:5000/api";

export const API_URL = Platform.OS === "web" ? WEB_URL : NATIVE_URL;
