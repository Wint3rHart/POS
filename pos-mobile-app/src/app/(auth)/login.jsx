import { useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, ScrollView, Text, View } from "react-native";
import { useAuth } from "../../context/AuthContext";
import Button from "../../components/Button";
import TextField from "../../components/TextField";
import { Colors } from "../../constants/colors";

export default function LoginScreen() {
    const { login } = useAuth();
    const [username, setUsername] = useState("");
    const [password, setPassword] = useState("");
    const [busy, setBusy] = useState(false);

    const submit = async () => {
        if (!username.trim() || !password) return Alert.alert("Enter your username and password");
        try {
            setBusy(true);
            await login(username.trim(), password); // the Guard in _layout.jsx does the redirect
        } catch (e) {
            Alert.alert("Sign in failed", e.full || e.message);
        } finally {
            setBusy(false);
        }
    };

    return (
        <KeyboardAvoidingView style={{ flex: 1, backgroundColor: Colors.white }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
            <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: "center", padding: 24 }} keyboardShouldPersistTaps="handled">
                <View style={{ marginBottom: 32 }}>
                    <Text style={{ fontSize: 20, fontWeight: "800", color: Colors.pine900 }}>Superstore</Text>
                    <View style={{ height: 5, width: 56, borderRadius: 3, backgroundColor: Colors.brass400, marginTop: 8 }} />
                </View>
                <Text style={{ fontSize: 28, fontWeight: "800", color: Colors.ink }}>Owner sign in</Text>
                <Text style={{ color: Colors.ink2, marginTop: 4, marginBottom: 24 }}>Use your admin username and password.</Text>
                <TextField label="Username" autoCapitalize="none" autoCorrect={false} autoComplete="username"
                    value={username} onChangeText={setUsername} />
                <TextField label="Password" secureTextEntry autoCapitalize="none" autoComplete="current-password"
                    value={password} onChangeText={setPassword} onSubmitEditing={submit} />
                <Button title="Sign in" onPress={submit} loading={busy} />
            </ScrollView>
        </KeyboardAvoidingView>
    );
}