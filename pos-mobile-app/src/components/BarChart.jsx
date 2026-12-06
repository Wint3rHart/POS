import { Text, View } from "react-native";
import { Colors } from "../constants/colors";
import { fmtMoney } from "../utils/format";

/** Simple View-based vertical bar chart (no chart library required). */
export default function BarChart({ data = [], height = 130 }) {
    if (!data.length) {
        return (
            <View style={{ height, justifyContent: "center", alignItems: "center" }}>
                <Text style={{ color: Colors.ink3, fontSize: 13 }}>No sales recorded in this period</Text>
            </View>
        );
    }

    const max = Math.max(...data.map((d) => Number(d.value) || 0), 1);

    return (
        <View>
            <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 8 }}>
                <Text style={{ fontSize: 12, color: Colors.ink3 }}>Peak: {fmtMoney(max)}</Text>
                <Text style={{ fontSize: 12, color: Colors.ink3 }}>Last {data.length} days</Text>
            </View>
            <View style={{ height, flexDirection: "row", alignItems: "flex-end", gap: 4, borderBottomWidth: 1, borderColor: Colors.line, paddingBottom: 4 }}>
                {data.map((item) => {
                    const val = Math.max(0, Number(item.value) || 0);
                    const barHeight = val > 0 ? Math.max(6, Math.round((val / max) * (height - 16))) : 2;
                    return (
                        <View key={item.key} style={{ flex: 1, alignItems: "center", justifyContent: "flex-end", height: "100%" }}>
                            <View
                                style={{
                                    width: "100%",
                                    maxWidth: 18,
                                    height: barHeight,
                                    borderTopLeftRadius: 4,
                                    borderTopRightRadius: 4,
                                    backgroundColor: val > 0 ? Colors.pine600 : Colors.line,
                                }}
                            />
                        </View>
                    );
                })}
            </View>
            <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 6 }}>
                <Text style={{ fontSize: 11, color: Colors.ink3 }}>{data[0]?.label}</Text>
                {data.length > 2 ? (
                    <Text style={{ fontSize: 11, color: Colors.ink3 }}>{data[Math.floor(data.length / 2)]?.label}</Text>
                ) : null}
                <Text style={{ fontSize: 11, color: Colors.ink3 }}>{data[data.length - 1]?.label}</Text>
            </View>
        </View>
    );
}
