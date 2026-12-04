import { Text, View } from "react-native";
import { Colors } from "../constants/colors";

export default function InfoRow({ label, value }) {
    return (
        <View style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: 8, borderBottomWidth: 1, borderColor: Colors.line }}>
            <Text style={{ color: Colors.ink2 }}>{label}</Text>
            <Text style={{ color: Colors.ink, fontWeight: "600" }}>{value}</Text>
        </View>
    );
}