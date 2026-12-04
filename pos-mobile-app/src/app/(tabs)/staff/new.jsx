import { useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, ScrollView, Switch, Text, TouchableOpacity, View } from "react-native";
import { useRouter } from "expo-router";
import { useCreateStaff } from "../../../hooks/useStaff";
import { passwordError } from "../../../utils/format";
import Button from "../../../components/Button";
import TextField from "../../../components/TextField";
import { Colors } from "../../../constants/colors";

const ROLES = [
    { value: "cashier", label: "Cashier", hint: "counter, customers, returns" },
    { value: "manager", label: "Manager", hint: "also stock, buying, money, reports" },
];

export default function NewStaffScreen() {
    const router = useRouter();
    const [form, setForm] = useState({ fullName: "", username: "", password: "", role: "cashier", mustChangePassword: true });
    const [errors, setErrors] = useState({});
    const set = (key) => (value) => setForm((f) => ({ ...f, [key]: value }));

    const create = useCreateStaff((u) => {
        Alert.alert("Account created", `${u.fullName} can now sign in as "${u.username}".`);
        router.back();
    });

    const submit = () => {
        const e = {};
        if (form.fullName.trim().length < 2) e.fullName = "At least 2 characters";
        if (form.username.trim().length < 3) e.username = "At least 3 characters";
        else if (!/^[a-zA-Z0-9._-]+$/.test(form.username.trim())) e.username = "Only letters, numbers, . _ -";
        const pe = passwordError(form.password);
        if (pe) e.password = pe;
        setErrors(e);
        if (Object.keys(e).length) return;
        create.mutate({ ...form, fullName: form.fullName.trim(), username: form.username.trim() });
    };

    return (
        <KeyboardAvoidingView style={{ flex: 1, backgroundColor: Colors.paper }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
            <ScrollView contentContainerStyle={{ padding: 20 }} keyboardShouldPersistTaps="handled">
                <TextField label="Full name" value={form.fullName} onChangeText={set("fullName")} error={errors.fullName} />
                <TextField label="Username" autoCapitalize="none" autoCorrect={false} value={form.username} onChangeText={set("username")}
                    error={errors.username} hint="Letters, numbers, dot, underscore, hyphen" />
                <TextField label="Temporary password" secureTextEntry autoCapitalize="none" value={form.password} onChangeText={set("password")}
                    error={errors.password} hint="8+ characters with upper, lower case and a number" />

                <Text style={{ fontWeight: "600", color: Colors.ink, marginBottom: 6 }}>Role</Text>
                {ROLES.map((r) => {
                    const on = form.role === r.value;
                    return (
                        <TouchableOpacity key={r.value} onPress={() => set("role")(r.value)}
                            style={{
                                padding: 14, borderRadius: 10, borderWidth: 1.5, marginBottom: 8,
                                backgroundColor: on ? Colors.pine50 : Colors.white, borderColor: on ? Colors.pine600 : Colors.line
                            }}>
                            <Text style={{ fontWeight: "700", color: Colors.ink }}>{r.label}</Text>
                            <Text style={{ color: Colors.ink2, marginTop: 2 }}>{r.hint}</Text>
                        </TouchableOpacity>
                    );
                })}

                <View style={{ flexDirection: "row", alignItems: "center", marginVertical: 12 }}>
                    <Switch value={form.mustChangePassword} onValueChange={set("mustChangePassword")} trackColor={{ true: Colors.pine600 }} />
                    <Text style={{ flex: 1, marginLeft: 10, color: Colors.ink }}>Make them choose their own password at first sign-in</Text>
                </View>
                <Button title="Create account" onPress={submit} loading={create.isPending} />
            </ScrollView>
        </KeyboardAvoidingView>
    );
}