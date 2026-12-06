import { useMemo, useState } from "react";
import { FlatList, RefreshControl, Text, TouchableOpacity, View } from "react-native";
import { useRouter } from "expo-router";
import { useSalesList } from "../../../hooks/useSales";
import { daysAgo, fmtDateTime, fmtMoney, monthStart, titleCase } from "../../../utils/format";
import Badge from "../../../components/Badge";
import Screen from "../../../components/Screen";
import { Colors } from "../../../constants/colors";

const RANGES = [
    { key: "today", label: "Today", from: () => daysAgo(0) },
    { key: "7d", label: "7 days", from: () => daysAgo(6) },
    { key: "month", label: "This month", from: () => monthStart() },
    { key: "all", label: "All", from: () => undefined },
];

const PAYMENT_TONE = { paid: "green", partial: "amber", unpaid: "red" };

export default function SalesListScreen() {
    const router = useRouter();
    const [rangeKey, setRangeKey] = useState("7d");
    const [status, setStatus] = useState("active");

    const filters = useMemo(() => {
        const range = RANGES.find((r) => r.key === rangeKey);
        const from = range?.from();
        return {
            from,
            // sales.sale_date is a timestamptz and API filters <= to, so tomorrow makes today inclusive.
            to: from ? daysAgo(-1) : undefined,
            status: status || undefined,
            page: 1,
            limit: 50,
        };
    }, [rangeKey, status]);

    const q = useSalesList(filters);
    const items = q.data?.items ?? [];

    return (
        <Screen loading={q.isLoading && !q.data} error={q.error} onRetry={q.refetch}>
            <View style={{ backgroundColor: Colors.white, borderBottomWidth: 1, borderColor: Colors.line, paddingHorizontal: 14, paddingVertical: 10 }}>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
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
                        { key: "", label: "All statuses" },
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
                keyExtractor={(s) => s.id}
                refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => q.refetch()} />}
                contentContainerStyle={{ paddingBottom: 24 }}
                ListEmptyComponent={
                    <Text style={{ textAlign: "center", marginTop: 48, color: Colors.ink3 }}>
                        No sales in this period
                    </Text>
                }
                renderItem={({ item: s }) => (
                    <TouchableOpacity
                        onPress={() => router.push(`/sales/${s.id}`)}
                        style={{
                            padding: 16,
                            backgroundColor: Colors.white,
                            borderBottomWidth: 1,
                            borderColor: Colors.line,
                        }}
                    >
                        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                            <Text style={{ fontSize: 16, fontWeight: "700", color: Colors.ink }}>{s.invoiceNo}</Text>
                            <Text style={{ fontSize: 16, fontWeight: "800", color: s.status === "void" ? Colors.ink3 : Colors.ink }}>
                                {fmtMoney(s.total)}
                            </Text>
                        </View>
                        <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 3 }}>
                            <Text style={{ color: Colors.ink2 }}>{s.customerName || "Walk-in customer"}</Text>
                            <Text style={{ fontSize: 12, color: Colors.ink3 }}>{fmtDateTime(s.saleDate)}</Text>
                        </View>
                        <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
                            <Badge text={titleCase(s.saleType)} tone="gray" />
                            <Badge text={titleCase(s.paymentStatus)} tone={PAYMENT_TONE[s.paymentStatus] || "gray"} />
                            {s.status === "void" ? <Badge text="Void" tone="red" /> : null}
                            {s.overdue ? <Badge text="Overdue" tone="red" /> : null}
                        </View>
                    </TouchableOpacity>
                )}
            />
        </Screen>
    );
}
