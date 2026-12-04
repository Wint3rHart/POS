import { Stack } from "expo-router";
import { Colors } from "../../../constants/colors";

// A Stack inside the Staff tab, so list -> new / detail get a header with a back button.
export default function StaffLayout() {
    return (
        <Stack screenOptions={{ headerStyle: { backgroundColor: Colors.white }, headerTitleStyle: { color: Colors.ink, fontWeight: "700" } }}>
            <Stack.Screen name="index" options={{ title: "Staff" }} />
            <Stack.Screen name="new" options={{ title: "New staff account" }} />
            <Stack.Screen name="[id]" options={{ title: "Staff member" }} />
        </Stack>
    );
}