import { ScrollView, Text, View } from "react-native";
import { Colors } from "../../../constants/colors";

export default function PayablesScreen() {
    return (
        <ScrollView style={{ flex: 1, backgroundColor: Colors.paper }} contentContainerStyle={{ padding: 16 }}>
            <View style={{ backgroundColor: Colors.white, borderWidth: 1, borderColor: Colors.line, borderRadius: 12, padding: 14 }}>
                <Text style={{ fontSize: 15, fontWeight: "700", color: Colors.ink, marginBottom: 6 }}>Payables</Text>
                <Text style={{ color: Colors.ink3, fontSize: 13 }}>Payables module — coming in the next patch.</Text>
            </View>
        </ScrollView>
    );
}