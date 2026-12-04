import { ActivityIndicator, Text, TouchableOpacity } from "react-native";
import { Colors } from "../constants/colors";

// variant: "primary" | "outline" | "danger"
export default function Button({ title, onPress, loading, disabled, variant = "primary", style }) {
    const bg = variant === "primary" ? Colors.pine700 : variant === "danger" ? Colors.danger : Colors.white;
    const fg = variant === "outline" ? Colors.pine700 : Colors.white;
    return (
        <TouchableOpacity
            onPress={onPress}
            disabled={disabled || loading}
            activeOpacity={0.8}
            style={[{
                backgroundColor: bg, paddingVertical: 14, borderRadius: 10, alignItems: "center",
                borderWidth: variant === "outline" ? 1 : 0, borderColor: Colors.line, opacity: disabled ? 0.5 : 1,
            }, style]}>
            {loading
                ? <ActivityIndicator color={fg} />
                : <Text style={{ color: fg, fontWeight: "700", fontSize: 16 }}>{title}</Text>}
        </TouchableOpacity>
    );
}