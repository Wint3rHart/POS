import { Text, View } from "react-native";
import { useAuth } from "../../context/AuthContext";
import { Colors } from "../../constants/colors";

export default function DashboardScreen() {
    const { user } = useAuth();
    return (
        <View style={{ flex: 1, padding: 24, backgroundColor: Colors.paper }}>
            <Text style={{ fontSize: 24, fontWeight: "800", color: Colors.ink }}>Hello, {user?.fullName}</Text>
            <Text style={{ color: Colors.ink2, marginTop: 8 }}>Dashboard cards and analysis come in the next phase.</Text>
        </View>
    );
}