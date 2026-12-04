import { useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, ScrollView, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { passwordError } from "../utils/format";
import Button from "../components/Button";
import TextField from "../components/TextField";
import { Colors } from "../constants/colors";

export default function ChangePasswordScreen() {
    const { mustChangePassword, logout } = useAuth();
    const router = useRouter();
    const [current, setCurrent] = useState("");
    const [next, setNext] = useState("");
    const [confirm, setConfirm] = useState("");
    const [errors, setErrors] = useState({});
    const [busy, setBusy] = useState(false);

    const submit = async () => {
        const e = {};
        if (!current) e.current = "Required";
        const pe = passwordError(next);
        if (pe) e.next = pe;
        if (confirm !== next) e.confirm = "Passwords do not match";
        setErrors(e);
        if (Object.keys(e).length) return;
        try {
            setBusy(true);
            await api.post("/auth/change-password", { currentPassword: current, newPassword: next });
            Alert.alert("Password changed", "Please sign in again with your new password.");
            await logout(); // the server revoked all sessions; the Guard sends us to login
        } catch (err) {
            Alert.alert("Could not change password", err.full || err.message);
        } finally {
            setBusy(false);
        }
    };

    return (
        <KeyboardAvoidingView style={{ flex: 1, backgroundColor: Colors.white }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
            <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: "center", padding: 24 }} keyboardShouldPersistTaps="handled">
                <Text style={{ fontSize: 26, fontWeight: "800", color: Colors.ink }}>Change password</Text>
                <Text style={{ color: Colors.ink2, marginTop: 4, marginBottom: 24 }}>
                    {mustChangePassword ? "You must set your own password before continuing." : "You will be signed out on every device afterwards."}
                </Text>
                <TextField label="Current password" secureTextEntry autoCapitalize="none" value={current} onChangeText={setCurrent} error={errors.current} />
                <TextField label="New password" secureTextEntry autoCapitalize="none" value={next} onChangeText={setNext}
                    error={errors.next} hint="8+ characters with upper-case, lower-case and a number" />
                <TextField label="Confirm new password" secureTextEntry autoCapitalize="none" value={confirm} onChangeText={setConfirm} error={errors.confirm} />
                <View style={{ flexDirection: "row", gap: 10 }}>
                    {!mustChangePassword && (
                        <Button title="Cancel" variant="outline" style={{ flex: 1 }}
                            onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} />
                    )}
                    <Button title="Update password" onPress={submit} loading={busy} style={{ flex: 2 }} />
                </View>
                {mustChangePassword && <Button title="Sign out" variant="outline" onPress={logout} style={{ marginTop: 12 }} />}
            </ScrollView>
        </KeyboardAvoidingView>
    );
}