import { Text, View } from "react-native";
import { Colors } from "../constants/colors";

// tone: "gray" | "green" | "amber" | "red"
export default function Badge({ text, tone = "gray" }) {
    const [bg, fg] = {
        gray: [Colors.paper, Colors.ink2],
        green: [Colors.pine50, Colors.pine700],
        amber: [Colors.brass100, Colors.brass600],
        red: [Colors.danger50, Colors.danger],
    }[tone];
    return (
        <View style={{ backgroundColor: bg, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, marginRight: 6, marginTop: 6 }}>
            <Text style={{ color: fg, fontSize: 12, fontWeight: "600" }}>{text}</Text>
        </View>
    );
}