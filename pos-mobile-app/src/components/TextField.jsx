import { Text, TextInput, View } from "react-native";
import { Colors } from "../constants/colors";

// A label + input + error/hint. Any TextInput prop (secureTextEntry, value, onChangeText...) passes through.
export default function TextField({ label, error, hint, style, ...props }) {
    return (
        <View style={{ marginBottom: 14 }}>
            {label ? <Text style={{ fontWeight: "600", color: Colors.ink, marginBottom: 6 }}>{label}</Text> : null}
            <TextInput
                placeholderTextColor={Colors.ink3}
                style={[{
                    borderWidth: 1, borderColor: error ? Colors.danger : Colors.line, borderRadius: 10,
                    padding: 14, backgroundColor: Colors.white, color: Colors.ink, fontSize: 16,
                }, style]}
                {...props}
            />
            {error
                ? <Text style={{ color: Colors.danger, marginTop: 4, fontSize: 13 }}>{error}</Text>
                : hint ? <Text style={{ color: Colors.ink3, marginTop: 4, fontSize: 13 }}>{hint}</Text> : null}
        </View>
    );
}