import { Text, TouchableOpacity, View } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { Colors } from "../../../constants/colors";

const OPTIONS = [
    { key: "expenses", icon: "card-outline", title: "Expenses", subtitle: "Day-to-day spending" },
    { key: "payables", icon: "arrow-up-circle-outline", title: "Payables", subtitle: "Money we need to pay" },
    { key: "receivables", icon: "arrow-down-circle-outline", title: "Receivables", subtitle: "Customer credit to collect" },
];

export default function MoneyHubScreen() {
    const router = useRouter();

    return (
        <View style={{ flex: 1, padding: 16, backgroundColor: Colors.paper }}>
            <Text style={{ fontSize: 22, fontWeight: "800", color: Colors.ink, marginBottom: 4 }}>Money</Text>
            <Text style={{ color: Colors.ink2, marginBottom: 16 }}>Track what goes out and what comes in</Text>

            {OPTIONS.map((o) => (
                <TouchableOpacity
                    key={o.key}
                    // Use push so the back button works properly
                    onPress={() => router.push(`/money/${o.key}`)}
                    style={{
                        backgroundColor: Colors.white,
                        borderWidth: 1,
                        borderColor: Colors.line,
                        borderRadius: 12,
                        padding: 16,
                        marginBottom: 12,
                        flexDirection: "row",
                        alignItems: "center",
                    }}
                >
                    <Ionicons
                        name={o.icon}
                        size={26}
                        color={Colors.pine700}
                        style={{ marginRight: 14 }}
                    />
                    <View style={{ flex: 1 }}>
                        <Text style={{ fontSize: 16, fontWeight: "700", color: Colors.ink }}>{o.title}</Text>
                        <Text style={{ fontSize: 13, color: Colors.ink2, marginTop: 2 }}>{o.subtitle}</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={20} color={Colors.ink3} />
                </TouchableOpacity>
            ))}
        </View>
    );
}