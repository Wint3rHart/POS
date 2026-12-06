import { RefreshControl, ScrollView, Text, View } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { useSaleDetail } from "../../../hooks/useSales";
import { fmtDate, fmtDateTime, fmtMoney, fmtQty, titleCase } from "../../../utils/format";
import Badge from "../../../components/Badge";
import InfoRow from "../../../components/InfoRow";
import Screen from "../../../components/Screen";
import StatCard from "../../../components/StatCard";
import { Colors } from "../../../constants/colors";

const PAYMENT_TONE = { paid: "green", partial: "amber", unpaid: "red" };

export default function SaleDetailScreen() {
    const { id } = useLocalSearchParams();
    const q = useSaleDetail(id);
    const s = q.data;

    const profit = s?.items ? s.items.reduce((sum, i) => sum + (Number(i.profit) || 0), 0) : 0;

    return (
        <Screen loading={q.isLoading} error={q.error} onRetry={q.refetch}>
            {s ? (
                <ScrollView
                    contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
                    refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => q.refetch()} />}
                >
                    <View style={{ backgroundColor: Colors.white, borderWidth: 1, borderColor: Colors.line, borderRadius: 12, padding: 14 }}>
                        <Text style={{ fontSize: 20, fontWeight: "800", color: Colors.ink }}>{s.invoiceNo}</Text>
                        <Text style={{ color: Colors.ink2, marginTop: 2 }}>
                            {fmtDateTime(s.saleDate)} · {s.customerName || "Walk-in customer"}
                        </Text>
                        <View style={{ flexDirection: "row", flexWrap: "wrap", marginTop: 4 }}>
                            <Badge text={titleCase(s.status)} tone={s.status === "void" ? "red" : "green"} />
                            <Badge text={titleCase(s.paymentStatus)} tone={PAYMENT_TONE[s.paymentStatus] || "gray"} />
                            <Badge text={titleCase(s.saleType)} tone="gray" />
                        </View>
                        {s.notes ? (
                            <View style={{ backgroundColor: Colors.brass100, borderRadius: 8, padding: 10, marginTop: 12 }}>
                                <Text style={{ color: Colors.brass600, fontSize: 13 }}>{s.notes}</Text>
                            </View>
                        ) : null}
                        {s.voidReason ? (
                            <View style={{ backgroundColor: Colors.danger50, borderRadius: 8, padding: 10, marginTop: 12 }}>
                                <Text style={{ color: Colors.danger, fontSize: 13 }}>Void reason: {s.voidReason}</Text>
                            </View>
                        ) : null}
                    </View>

                    <View style={{ flexDirection: "row", gap: 10, marginTop: 12 }}>
                        <StatCard label="Total" value={fmtMoney(s.total)} sub={s.discount ? `Discount ${fmtMoney(s.discount)}` : undefined} style={{ flex: 1 }} />
                        <StatCard label="Paid" value={fmtMoney(s.paidAmount)} tone="green" style={{ flex: 1 }} />
                    </View>
                    <View style={{ flexDirection: "row", gap: 10, marginTop: 10 }}>
                        <StatCard
                            label="Outstanding"
                            value={fmtMoney(s.outstanding)}
                            tone={Number(s.outstanding) > 0 ? "red" : "default"}
                            style={{ flex: 1 }}
                        />
                        <StatCard label="Profit" value={fmtMoney(profit)} tone="green" style={{ flex: 1 }} />
                    </View>

                    <View style={{ backgroundColor: Colors.white, borderWidth: 1, borderColor: Colors.line, borderRadius: 12, padding: 14, marginTop: 14 }}>
                        <Text style={{ fontSize: 15, fontWeight: "700", color: Colors.ink, marginBottom: 8 }}>Items ({s.items?.length ?? 0})</Text>
                        {(s.items || []).map((item, idx) => (
                            <View
                                key={item.id}
                                style={{
                                    paddingVertical: 10,
                                    borderTopWidth: idx === 0 ? 0 : 1,
                                    borderColor: Colors.line,
                                }}
                            >
                                <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                                    <Text style={{ fontWeight: "700", color: Colors.ink, flex: 1, paddingRight: 8 }}>{item.productName}</Text>
                                    <Text style={{ fontWeight: "700", color: Colors.ink }}>{fmtMoney(item.lineTotal)}</Text>
                                </View>
                                <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 3 }}>
                                    <Text style={{ fontSize: 12, color: Colors.ink2 }}>
                                        {fmtQty(item.qty)} × {item.unitLabel} @ {fmtMoney(item.unitPrice)}
                                        {item.lineDiscount ? ` (-${fmtMoney(item.lineDiscount)})` : ""}
                                    </Text>
                                    <Text style={{ fontSize: 12, color: Colors.pine700 }}>Profit {fmtMoney(item.profit)}</Text>
                                </View>
                            </View>
                        ))}
                    </View>

                    <View style={{ backgroundColor: Colors.white, borderWidth: 1, borderColor: Colors.line, borderRadius: 12, padding: 14, marginTop: 14 }}>
                        <Text style={{ fontSize: 15, fontWeight: "700", color: Colors.ink, marginBottom: 8 }}>Payments</Text>
                        {!(s.payments || []).length ? (
                            <Text style={{ color: Colors.ink3, fontSize: 13 }}>No payment recorded on this invoice.</Text>
                        ) : (
                            s.payments.map((p) => (
                                <InfoRow
                                    key={p.id}
                                    label={`${p.receiptNo} · ${titleCase(p.method)} (${fmtDate(p.paymentDate)})`}
                                    value={`${fmtMoney(p.allocatedAmount)}${p.status === "void" ? " (Void)" : ""}`}
                                />
                            ))
                        )}
                    </View>
                </ScrollView>
            ) : null}
        </Screen>
    );
}