import { Text, View } from "react-native";
import { Colors } from "../constants/colors";

// tone: "default" | "green" | "red" | "amber"
export default function StatCard({ label, value, sub, tone = "default", style }) {
    const valueColor =
        tone === "green" ? Colors.pine700
            : tone === "red" ? Colors.danger
                : tone === "amber" ? Colors.brass600
                    : Colors.ink;
    return (
        <View
            style={[{
                backgroundColor: Colors.white,
                borderWidth: 1,
                borderColor: Colors.line,
                borderRadius: 12,
                padding: 14,
            }, style]}
        >
            <Text style={{ fontSize: 12, fontWeight: "600", color: Colors.ink3 }}>{label}</Text>
            <Text style={{ fontSize: 20, fontWeight: "800", color: valueColor, marginTop: 4 }} numberOfLines={1} adjustsFontSizeToFit>
                {value}
            </Text>
            {sub ? <Text style={{ fontSize: 12, color: Colors.ink2, marginTop: 4 }}>{sub}</Text> : null}
        </View>
    );
}
