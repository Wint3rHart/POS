import { useMemo, useState } from "react";
import { Alert, FlatList, Modal, Platform, RefreshControl, Text, TouchableOpacity, View } from "react-native";
import { useRouter } from "expo-router";
import { useExpensesList, useVoidExpense } from "../../../hooks/useExpenses";
import { daysAgo, fmtDate, fmtMoney, monthStart, titleCase, today } from "../../../utils/format";
import Badge from "../../../components/Badge";
import Button from "../../../components/Button";
import Screen from "../../../components/Screen";
import StatCard from "../../../components/StatCard";
import TextField from "../../../components/TextField";
import { Colors } from "../../../constants/colors";

const RANGES = [
    { key: "today", label: "Today", from: () => today() },
    { key: "7d", label: "7 days", from: () => daysAgo(6) },
    { key: "30d", label: "30 days", from: () => daysAgo(29) },
    { key: "month", label: "This month", from: () => monthStart() },
];

export default function ExpensesListScreen() {
    const router = useRouter();
    const [rangeKey, setRangeKey] = useState("30d");
    const [status, setStatus] = useState("active");
    const [voidTarget, setVoidTarget] = useState(null);
    const [voidReason, setVoidReason] = useState("");
    const [voidErr, setVoidErr] = useState("");

    const filters = useMemo(() => {
        const range = RANGES.find((r) => r.key === rangeKey);
        return {
            from: range?.from(),
            to: today(),
            status: status || undefined,
            page: 1,
            limit: 50,
        };
    }, [rangeKey, status]);

    const q = useExpensesList(filters);
    const items = q.data?.items ?? [];
    const activeTotal = useMemo(
        () => items.filter((e) => e.status === "active").reduce((sum, e) => sum + (Number(e.amount) || 0), 0),
        [items]
    );

    const voidMut = useVoidExpense(() => {
        setVoidTarget(null);
        setVoidReason("");
        setVoidErr("");
    });

    const confirmVoid = () => {
        const reason = voidReason.trim();
        if (!reason) {
            setVoidErr("Reason is required");
            return;
        }
        setVoidErr("");
        voidMut.mutate({ id: voidTarget.id, reason });
    };

    const askVoid = (expense) => {
        if (Platform.OS === "web") {
            setVoidTarget(expense);
            setVoidReason("");
            setVoidErr("");
            return;
        }
        Alert.alert(
            "Void expense?",
            `${expense.categoryName} · ${fmtMoney(expense.amount)}`,
            [
                { text: "Cancel", style: "cancel" },
                {
                    text: "Continue",
                    style: "destructive",
                    onPress: () => {
                        setVoidTarget(expense);
                        setVoidReason("");
                        setVoidErr("");
                    },
                },
            ]
        );
    };

    return (
        <Screen loading={q.isLoading && !q.data} error={q.error} onRetry={q.refetch}>
            <View style={{ backgroundColor: Colors.white, borderBottomWidth: 1, borderColor: Colors.line, padding: 14 }}>
                <StatCard label="Active expenses shown" value={fmtMoney(activeTotal)} />
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
                    {RANGES.map((r) => {
                        const on = rangeKey === r.key;
                        return (
                            <TouchableOpacity
                                key={r.key}
                                onPress={() => setRangeKey(r.key)}
                                style={{
                                    paddingHorizontal: 12,
                                    paddingVertical: 6,
                                    borderRadius: 999,
                                    borderWidth: 1,
                                    backgroundColor: on ? Colors.pine700 : Colors.white,
                                    borderColor: on ? Colors.pine700 : Colors.line,
                                }}
                            >
                                <Text style={{ fontSize: 13, fontWeight: "600", color: on ? Colors.white : Colors.ink2 }}>{r.label}</Text>
                            </TouchableOpacity>
                        );
                    })}
                </View>

                <View style={{ flexDirection: "row", gap: 8, marginTop: 8 }}>
                    {[
                        { key: "active", label: "Active" },
                        { key: "void", label: "Void" },
                        { key: "", label: "All" },
                    ].map((s) => {
                        const on = status === s.key;
                        return (
                            <TouchableOpacity
                                key={s.key || "all"}
                                onPress={() => setStatus(s.key)}
                                style={{
                                    paddingHorizontal: 10,
                                    paddingVertical: 4,
                                    borderRadius: 8,
                                    backgroundColor: on ? Colors.pine50 : Colors.paper,
                                    borderWidth: 1,
                                    borderColor: on ? Colors.pine600 : Colors.line,
                                }}
                            >
                                <Text style={{ fontSize: 12, fontWeight: "600", color: on ? Colors.pine700 : Colors.ink2 }}>{s.label}</Text>
                            </TouchableOpacity>
                        );
                    })}
                </View>
            </View>

            <FlatList
                data={items}
                keyExtractor={(e) => e.id}
                refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => q.refetch()} />}
                contentContainerStyle={{ paddingBottom: 100 }}
                ListEmptyComponent={
                    <Text style={{ textAlign: "center", marginTop: 48, color: Colors.ink3 }}>
                        No expenses in this period
                    </Text>
                }
                renderItem={({ item: e }) => (
                    <View style={{ padding: 16, backgroundColor: Colors.white, borderBottomWidth: 1, borderColor: Colors.line }}>
                        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                            <Text style={{ fontSize: 16, fontWeight: "700", color: Colors.ink }}>{e.categoryName}</Text>
                            <Text style={{ fontSize: 16, fontWeight: "800", color: e.status === "void" ? Colors.ink3 : Colors.ink }}>
                                {fmtMoney(e.amount)}
                            </Text>
                        </View>
                        <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 3 }}>
                            <Text style={{ color: Colors.ink2 }}>{e.payee || e.description || "—"}</Text>
                            <Text style={{ fontSize: 12, color: Colors.ink3 }}>{fmtDate(e.expenseDate)}</Text>
                        </View>
                        {e.payee && e.description ? (
                            <Text style={{ fontSize: 12, color: Colors.ink3, marginTop: 2 }}>{e.description}</Text>
                        ) : null}
                        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 4 }}>
                            <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
                                <Badge text={titleCase(e.method)} tone="gray" />
                                <Badge text={titleCase(e.status)} tone={e.status === "void" ? "red" : "green"} />
                            </View>
                            {e.status === "active" ? (
                                <TouchableOpacity onPress={() => askVoid(e)} style={{ paddingHorizontal: 10, paddingVertical: 6 }}>
                                    <Text style={{ color: Colors.danger, fontSize: 13, fontWeight: "600" }}>Void</Text>
                                </TouchableOpacity>
                            ) : null}
                        </View>
                    </View>
                )}
            />

            <TouchableOpacity
                onPress={() => router.push("/money/new")}
                activeOpacity={0.85}
                style={{
                    position: "absolute",
                    right: 20,
                    bottom: 24,
                    backgroundColor: Colors.pine700,
                    width: 56,
                    height: 56,
                    borderRadius: 28,
                    justifyContent: "center",
                    alignItems: "center",
                    elevation: 4,
                }}
            >
                <Text style={{ color: "#fff", fontSize: 30, marginTop: -2 }}>+</Text>
            </TouchableOpacity>

            <Modal visible={!!voidTarget} transparent animationType="fade" onRequestClose={() => setVoidTarget(null)}>
                <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "center", padding: 20 }}>
                    <View style={{ backgroundColor: Colors.white, borderRadius: 14, padding: 18 }}>
                        <Text style={{ fontSize: 18, fontWeight: "800", color: Colors.ink }}>Void this expense?</Text>
                        <Text style={{ color: Colors.ink2, marginTop: 4, marginBottom: 14 }}>
                            {voidTarget ? `${voidTarget.categoryName} · ${fmtMoney(voidTarget.amount)}` : ""}
                        </Text>
                        <TextField
                            label="Reason"
                            placeholder="Why is this being voided?"
                            value={voidReason}
                            onChangeText={setVoidReason}
                            error={voidErr || (voidMut.error ? (voidMut.error.full || voidMut.error.message) : undefined)}
                        />
                        <View style={{ flexDirection: "row", gap: 10 }}>
                            <Button title="Cancel" variant="outline" style={{ flex: 1 }} onPress={() => setVoidTarget(null)} />
                            <Button title="Void expense" variant="danger" style={{ flex: 1 }} loading={voidMut.isPending} onPress={confirmVoid} />
                        </View>
                    </View>
                </View>
            </Modal>
        </Screen>
    );
}