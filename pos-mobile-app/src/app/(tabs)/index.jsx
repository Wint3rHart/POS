import { useMemo } from "react";
import { RefreshControl, ScrollView, Text, View } from "react-native";
import { useAuth } from "../../context/AuthContext";
import { useBestProducts, useDailySales, useDashboard, useLowStock } from "../../hooks/useReports";
import { daysAgo, fmtDate, fmtMoney, fmtNum, fmtQty, ymd } from "../../utils/format";
import BarChart from "../../components/BarChart";
import Screen from "../../components/Screen";
import StatCard from "../../components/StatCard";
import { Colors } from "../../constants/colors";

function SectionCard({ title, children }) {
    return (
        <View style={{ backgroundColor: Colors.white, borderWidth: 1, borderColor: Colors.line, borderRadius: 12, padding: 14, marginTop: 14 }}>
            <Text style={{ fontSize: 15, fontWeight: "700", color: Colors.ink, marginBottom: 10 }}>{title}</Text>
            {children}
        </View>
    );
}

export default function DashboardScreen() {
    const { user } = useAuth();
    const dash = useDashboard();
    const trend = useDailySales(14);
    const best = useBestProducts(30, 5);
    const low = useLowStock();

    const chartData = useMemo(() => {
        const byDay = {};
        (trend.data || []).forEach((r) => {
            const k = String(r.saleDay).slice(0, 10);
            byDay[k] = (byDay[k] || 0) + (Number(r.net) || 0);
        });
        const points = [];
        for (let i = 13; i >= 0; i--) {
            const k = daysAgo(i);
            const parts = k.split("-");
            points.push({ key: k, label: `${parts[2]}/${parts[1]}`, value: byDay[k] || 0 });
        }
        return points;
    }, [trend.data]);

    const refreshing = dash.isRefetching || trend.isRefetching || best.isRefetching || low.isRefetching;
    const onRefresh = () => {
        dash.refetch();
        trend.refetch();
        best.refetch();
        low.refetch();
    };

    const d = dash.data;

    return (
        <Screen loading={dash.isLoading} error={dash.error} onRetry={onRefresh}>
            <ScrollView
                contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
            >
                <Text style={{ fontSize: 22, fontWeight: "800", color: Colors.ink }}>Hello, {user?.fullName}</Text>
                <Text style={{ color: Colors.ink2, marginTop: 2, marginBottom: 14 }}>
                    Business day {d ? fmtDate(d.date || ymd()) : "—"}
                </Text>

                {d ? (
                    <>
                        <View style={{ flexDirection: "row", gap: 10 }}>
                            <StatCard
                                label="Today's sales"
                                value={fmtMoney(d.today?.sales)}
                                sub={`${d.today?.invoices ?? 0} invoices`}
                                style={{ flex: 1 }}
                            />
                            <StatCard
                                label="Today's profit"
                                value={fmtMoney(d.today?.profit)}
                                tone="green"
                                style={{ flex: 1 }}
                            />
                        </View>
                        <View style={{ flexDirection: "row", gap: 10, marginTop: 10 }}>
                            <StatCard
                                label="Cash expected"
                                value={fmtMoney(d.today?.cashExpected)}
                                sub={`In ${fmtNum(d.today?.cashIn)} · Out ${fmtNum(d.today?.cashOut)}`}
                                style={{ flex: 1 }}
                            />
                            <StatCard
                                label="Receivables"
                                value={fmtMoney(d.receivables)}
                                sub={`Payables ${fmtMoney(d.payables)}`}
                                tone={Number(d.receivables) > 0 ? "amber" : "default"}
                                style={{ flex: 1 }}
                            />
                        </View>
                    </>
                ) : null}

                <SectionCard title="Net sales, last 14 days">
                    <BarChart data={chartData} />
                </SectionCard>

                {d ? (
                    <SectionCard title="Needs attention">
                        {/* <View style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: 8, borderBottomWidth: 1, borderColor: Colors.line }}>
                            <Text style={{ color: Colors.ink2 }}>Products at or below reorder</Text>
                            <Text style={{ fontWeight: "700", color: d.lowStockCount ? Colors.danger : Colors.ink }}>{d.lowStockCount ?? 0}</Text>
                        </View>
                        <View style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: 8, borderBottomWidth: 1, borderColor: Colors.line }}>
                            <Text style={{ color: Colors.ink2 }}>Batches expiring soon</Text>
                            <Text style={{ fontWeight: "700", color: d.expiringCount ? Colors.danger : Colors.ink }}>{d.expiringCount ?? 0}</Text>
                        </View>
                        <View style={{ flexDirection: "row", justifyContent: "space-between", paddingTop: 8 }}>
                            <Text style={{ color: Colors.ink2 }}>Opening cash today</Text>
                            <Text style={{ fontWeight: "700", color: Colors.ink }}>{fmtMoney(d.today?.cashOpening)}</Text>
                        </View> */}
                        <Text>Attention module</Text>
                    </SectionCard>
                ) : null}

                <SectionCard title="Best sellers, last 30 days">
                    {!(best.data || []).length ? (
                        <Text style={{ color: Colors.ink3, fontSize: 13 }}>No product sales yet</Text>
                    ) : (
                        best.data.map((p, idx) => (
                            <View
                                key={p.productId}
                                style={{
                                    flexDirection: "row",
                                    justifyContent: "space-between",
                                    alignItems: "center",
                                    paddingVertical: 8,
                                    borderTopWidth: idx === 0 ? 0 : 1,
                                    borderColor: Colors.line,
                                }}
                            >
                                <View style={{ flex: 1, paddingRight: 10 }}>
                                    <Text style={{ fontWeight: "600", color: Colors.ink }}>{p.productName}</Text>
                                    <Text style={{ fontSize: 12, color: Colors.ink3, marginTop: 2 }}>
                                        {fmtQty(p.qtyBase)} {p.baseUnit} · Profit {fmtMoney(p.profit)}
                                    </Text>
                                </View>
                                <Text style={{ fontWeight: "700", color: Colors.pine700 }}>{fmtMoney(p.revenue)}</Text>
                            </View>
                        ))
                    )}
                </SectionCard>

                <SectionCard title="Low stock">
                    {!(low.data || []).length ? (
                        <Text style={{ color: Colors.ink3, fontSize: 13 }}>All stock levels look healthy</Text>
                    ) : (
                        low.data.slice(0, 8).map((p, idx) => (
                            <View
                                key={p.productId}
                                style={{
                                    flexDirection: "row",
                                    justifyContent: "space-between",
                                    alignItems: "center",
                                    paddingVertical: 8,
                                    borderTopWidth: idx === 0 ? 0 : 1,
                                    borderColor: Colors.line,
                                }}
                            >
                                {/* <View style={{ flex: 1, paddingRight: 10 }}>
                                    <Text style={{ fontWeight: "600", color: Colors.ink }}>{p.name}</Text>
                                    <Text style={{ fontSize: 12, color: Colors.ink3, marginTop: 2 }}>
                                        Alert at {fmtQty(p.reorderLevel)} {p.baseUnit}
                                    </Text>
                                </View>
                                <Text style={{ fontWeight: "700", color: Colors.danger }}>
                                    {fmtQty(p.stockBase)} {p.baseUnit}
                                </Text> */}
                                <Text>Low stock module</Text>
                            </View>
                        ))
                    )}
                </SectionCard>
            </ScrollView>
        </Screen>
    );
}