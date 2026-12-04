import { FlatList, RefreshControl, Text, TouchableOpacity, View } from "react-native";
import { useRouter } from "expo-router";
import { useStaffList } from "../../../hooks/useStaff";
import { titleCase } from "../../../utils/format";
import Badge from "../../../components/Badge";
import { Colors } from "../../../constants/colors";

export default function StaffListScreen() {
    const router = useRouter();
    const { data, isLoading, isError, error, refetch, isRefetching } = useStaffList();

    return (
        <View style={{ flex: 1, backgroundColor: Colors.paper }}>
            <FlatList
                data={data ?? []}
                keyExtractor={(u) => u.id}
                refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={() => { refetch(); }} />}
                contentContainerStyle={{ paddingBottom: 100 }}
                ListEmptyComponent={
                    <Text style={{ textAlign: "center", marginTop: 40, color: isError ? Colors.danger : Colors.ink2 }}>
                        {isLoading ? "Loading..." : isError ? error.message : "No staff yet"}
                    </Text>
                }
                renderItem={({ item: u }) => {
                    const locked = u.lockedUntil && new Date(u.lockedUntil) > new Date();
                    return (
                        <TouchableOpacity onPress={() => router.push(`/staff/${u.id}`)}
                            style={{ padding: 16, backgroundColor: Colors.white, borderBottomWidth: 1, borderColor: Colors.line }}>
                            <Text style={{ fontSize: 16, fontWeight: "700", color: Colors.ink }}>{u.fullName}</Text>
                            <Text style={{ color: Colors.ink2, marginTop: 2 }}>@{u.username}</Text>
                            <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
                                <Badge text={titleCase(u.role)} tone={u.role === "admin" ? "green" : "gray"} />
                                {!u.isActive && <Badge text="Inactive" tone="red" />}
                                {locked && <Badge text="Locked" tone="red" />}
                                {u.mustChangePassword && <Badge text="Must change password" tone="amber" />}
                            </View>
                        </TouchableOpacity>
                    );
                }}
            />
            <TouchableOpacity onPress={() => router.push("/staff/new")} activeOpacity={0.85}
                style={{
                    position: "absolute", right: 20, bottom: 24, backgroundColor: Colors.pine700, width: 56, height: 56,
                    borderRadius: 28, justifyContent: "center", alignItems: "center", elevation: 4
                }}>
                <Text style={{ color: "#fff", fontSize: 30, marginTop: -2 }}>+</Text>
            </TouchableOpacity>
        </View>
    );
}