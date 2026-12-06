import { Stack } from "expo-router";
import { Colors } from "../../../constants/colors";

export default function MoneyLayout() {
    return (
        <Stack
            screenOptions={{
                headerStyle: { backgroundColor: Colors.white },
                headerTitleStyle: { color: Colors.ink, fontWeight: "700" },
                headerTintColor: Colors.ink, // back arrow color
            }}
        >
            <Stack.Screen name="index" options={{ headerShown: false }} />
            <Stack.Screen name="expenses" options={{ title: "Expenses" }} />
            <Stack.Screen name="payables" options={{ title: "Payables" }} />
            <Stack.Screen name="receivables" options={{ title: "Receivables" }} />
        </Stack>
    );
}