import { Alert, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useAuth } from "../../context/AuthContext";
import { titleCase } from "../../utils/format";
import Button from "../../components/Button";
import { Colors } from "../../constants/colors";

export default function AccountScreen() {
    const { user, logout } = useAuth();
    const router = useRouter();
    return (
        <View style={{ flex: 1, padding: 20, backgroundColor: Colors.paper }}>
            <View style={{ backgroundColor: Colors.white, padding: 18, borderRadius: 12, borderWidth: 1, borderColor: Colors.line, marginBottom: 20 }}>
                <Text style={{ fontSize: 20, fontWeight: "800", color: Colors.ink }}>{user?.fullName}</Text>
                <Text style={{ color: Colors.ink2, marginTop: 4 }}>@{user?.username} · {titleCase(user?.role)}</Text>
            </View>
            <Button title="Change password" variant="outline" onPress={() => router.push("/change-password")} style={{ marginBottom: 12 }} />
            <Button title="Sign out" variant="danger" onPress={() =>
                Alert.alert("Sign out?", "", [{ text: "Cancel", style: "cancel" }, { text: "Sign out", style: "destructive", onPress: logout }])} />
        </View>
    );
}