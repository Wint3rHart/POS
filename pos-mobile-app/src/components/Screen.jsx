import { ActivityIndicator, Text, View } from "react-native";
import Button from "./Button";
import { Colors } from "../constants/colors";

/** Loading / error / retry wrapper so screens don't repeat boilerplate. */
export default function Screen({ loading, error, onRetry, children, style }) {
    if (loading) {
        return (
            <View style={[{ flex: 1, backgroundColor: Colors.paper, justifyContent: "center", alignItems: "center", padding: 24 }, style]}>
                <ActivityIndicator size="large" color={Colors.pine700} />
            </View>
        );
    }

    if (error) {
        return (
            <View style={[{ flex: 1, backgroundColor: Colors.paper, justifyContent: "center", padding: 24 }, style]}>
                <View style={{ backgroundColor: Colors.danger50, borderWidth: 1, borderColor: Colors.danger, borderRadius: 12, padding: 16 }}>
                    <Text style={{ fontSize: 16, fontWeight: "700", color: Colors.danger }}>Could not load data</Text>
                    <Text style={{ color: Colors.ink2, marginTop: 6 }}>{error.full || error.message || "Unexpected error"}</Text>
                    {onRetry ? (
                        <Button title="Retry" variant="outline" onPress={onRetry} style={{ marginTop: 14 }} />
                    ) : null}
                </View>
            </View>
        );
    }

    return (
        <View style={[{ flex: 1, backgroundColor: Colors.paper }, style]}>
            {children}
        </View>
    );
}
