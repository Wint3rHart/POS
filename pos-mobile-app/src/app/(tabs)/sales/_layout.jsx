import { Stack } from "expo-router";
import { Colors } from "../../../constants/colors";

// A Stack inside the Sales tab so list -> invoice detail gets a header with a back button.
export default function SalesLayout() {
    return (
        <Stack screenOptions={{ headerStyle: { backgroundColor: Colors.white }, headerTitleStyle: { color: Colors.ink, fontWeight: "700" } }}>
            <Stack.Screen name="index" options={{ title: "Sales" }} />
            <Stack.Screen name="[id]" options={{ title: "Invoice" }} />
        </Stack>
    );
}
