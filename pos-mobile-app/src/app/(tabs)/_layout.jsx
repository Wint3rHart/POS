import { Tabs } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { Colors } from "../../constants/colors";

const icon = (name) => ({ color, size }) => <Ionicons name={name} size={size} color={color} />;

export default function TabsLayout() {
    return (
        <Tabs
            screenOptions={{
                tabBarActiveTintColor: Colors.pine700,
                tabBarInactiveTintColor: Colors.ink3,
                tabBarStyle: { backgroundColor: Colors.white, borderTopColor: Colors.line },
                headerStyle: { backgroundColor: Colors.white },
                headerTitleStyle: { color: Colors.ink, fontWeight: "700" },
            }}
        >
            <Tabs.Screen
                name="index"
                options={{ title: "Dashboard", tabBarIcon: icon("stats-chart-outline") }}
            />
            <Tabs.Screen
                name="sales"
                options={{ title: "Sales", headerShown: false, tabBarIcon: icon("receipt-outline") }}
            />
            <Tabs.Screen
                name="money"
                options={{ title: "Money", headerShown: false, tabBarIcon: icon("wallet-outline") }}
            />
            <Tabs.Screen
                name="staff"
                options={{ title: "Staff", headerShown: false, tabBarIcon: icon("people-outline") }}
            />
            <Tabs.Screen
                name="account"
                options={{ title: "Account", tabBarIcon: icon("person-circle-outline") }}
            />
        </Tabs>
    );
}
