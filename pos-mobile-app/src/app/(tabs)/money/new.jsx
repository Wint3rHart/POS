import { useRef, useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, ScrollView, Text, TouchableOpacity, View } from "react-native";
import { useRouter } from "expo-router";
import { api } from "../../../api/client";
import { useCreateExpense, useExpenseCategories } from "../../../hooks/useExpenses";
import { titleCase, today } from "../../../utils/format";
import Button from "../../../components/Button";
import Screen from "../../../components/Screen";
import TextField from "../../../components/TextField";
import { Colors } from "../../../constants/colors";

const METHODS = ["cash", "bank", "other"]; // POST /expenses does not accept "cheque"

export default function NewExpenseScreen() {
    const router = useRouter();
    const cats = useExpenseCategories();
    const [form, setForm] = useState({
        categoryId: "",
        amount: "",
        method: "cash",
        expenseDate: today(),
        payee: "",
        description: "",
    });
    const [errors, setErrors] = useState({});
    // Keep one Idempotency-Key per form submission attempt so retries don't double-record.
    const keyRef = useRef(api.newKey());

    const set = (key) => (value) => {
        keyRef.current = api.newKey();
        setForm((f) => ({ ...f, [key]: value }));
    };

    const create = useCreateExpense(() => {
        if (Platform.OS !== "web") Alert.alert("Expense recorded");
        router.back();
    });

    const submit = () => {
        const e = {};
        if (!form.categoryId) e.categoryId = "Select a category";
        const amt = Number(form.amount);
        if (!form.amount || Number.isNaN(amt) || amt <= 0) e.amount = "Enter an amount > 0";
        if (form.expenseDate && !/^\d{4}-\d{2}-\d{2}$/.test(form.expenseDate.trim())) {
            e.expenseDate = "Use YYYY-MM-DD";
        }
        setErrors(e);
        if (Object.keys(e).length) return;

        create.mutate({
            idempotencyKey: keyRef.current,
            body: {
                categoryId: form.categoryId,
                amount: amt,
                method: form.method,
                expenseDate: form.expenseDate.trim() || undefined,
                payee: form.payee.trim() || undefined,
                description: form.description.trim() || undefined,
            },
        });
    };

    const apiError = create.error ? (create.error.full || create.error.message) : "";

    return (
        <Screen loading={cats.isLoading} error={cats.error} onRetry={cats.refetch}>
            <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
                <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
                    {apiError ? (
                        <View style={{ backgroundColor: Colors.danger50, borderColor: Colors.danger, borderWidth: 1, borderRadius: 10, padding: 12, marginBottom: 14 }}>
                            <Text style={{ color: Colors.danger, fontWeight: "600" }}>{apiError}</Text>
                        </View>
                    ) : null}

                    <Text style={{ fontWeight: "600", color: Colors.ink, marginBottom: 6 }}>Category</Text>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: errors.categoryId ? 4 : 14 }}>
                        {(cats.data || []).map((c) => {
                            const on = form.categoryId === c.id;
                            return (
                                <TouchableOpacity
                                    key={c.id}
                                    onPress={() => set("categoryId")(c.id)}
                                    style={{
                                        paddingHorizontal: 12,
                                        paddingVertical: 8,
                                        borderRadius: 10,
                                        borderWidth: 1.5,
                                        backgroundColor: on ? Colors.pine50 : Colors.white,
                                        borderColor: on ? Colors.pine600 : Colors.line,
                                    }}
                                >
                                    <Text style={{ fontWeight: "600", color: on ? Colors.pine700 : Colors.ink }}>{c.name}</Text>
                                </TouchableOpacity>
                            );
                        })}
                    </View>
                    {errors.categoryId ? <Text style={{ color: Colors.danger, fontSize: 13, marginBottom: 14 }}>{errors.categoryId}</Text> : null}

                    <TextField
                        label="Amount (Rs)"
                        keyboardType="decimal-pad"
                        placeholder="0.00"
                        value={form.amount}
                        onChangeText={set("amount")}
                        error={errors.amount}
                    />

                    <Text style={{ fontWeight: "600", color: Colors.ink, marginBottom: 6 }}>Paid from</Text>
                    <View style={{ flexDirection: "row", gap: 8, marginBottom: 14 }}>
                        {METHODS.map((m) => {
                            const on = form.method === m;
                            return (
                                <TouchableOpacity
                                    key={m}
                                    onPress={() => set("method")(m)}
                                    style={{
                                        flex: 1,
                                        paddingVertical: 10,
                                        borderRadius: 10,
                                        borderWidth: 1.5,
                                        alignItems: "center",
                                        backgroundColor: on ? Colors.pine50 : Colors.white,
                                        borderColor: on ? Colors.pine600 : Colors.line,
                                    }}
                                >
                                    <Text style={{ fontWeight: "700", color: on ? Colors.pine700 : Colors.ink }}>{titleCase(m)}</Text>
                                </TouchableOpacity>
                            );
                        })}
                    </View>
                    {form.method === "cash" ? (
                        <Text style={{ fontSize: 12, color: Colors.ink3, marginTop: -8, marginBottom: 14 }}>
                            Cash expenses reduce the drawer total in the cash book.
                        </Text>
                    ) : null}

                    <TextField
                        label="Date (YYYY-MM-DD)"
                        value={form.expenseDate}
                        onChangeText={set("expenseDate")}
                        error={errors.expenseDate}
                    />
                    <TextField
                        label="Paid to (optional)"
                        value={form.payee}
                        onChangeText={set("payee")}
                        maxLength={150}
                    />
                    <TextField
                        label="Description (optional)"
                        value={form.description}
                        onChangeText={set("description")}
                        maxLength={500}
                        multiline
                    />

                    <Button title="Save expense" onPress={submit} loading={create.isPending} />
                </ScrollView>
            </KeyboardAvoidingView>
        </Screen>
    );
}
