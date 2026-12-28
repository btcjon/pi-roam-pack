import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text } from "react-native";

export const color = {
	ground: "#0c0e12",
	raised: "#171c26",
	line: "#2d3748",
	text: "#f8fafc",
	quiet: "#a3adbb",
	accent: "#38e8ff",
	danger: "#ff8a8a",
} as const;

export function Button({ children, onPress, look = "plain", disabled = false }: {
	children: ReactNode;
	onPress: () => void;
	look?: "main" | "plain" | "danger";
	disabled?: boolean;
}) {
	return (
		<Pressable
			accessibilityRole="button"
			disabled={disabled}
			onPress={onPress}
			style={({ pressed }) => [styles.button, look === "main" && styles.main, (pressed || disabled) && styles.dim]}
		>
			<Text style={[styles.label, look === "main" && styles.mainLabel, look === "danger" && styles.dangerLabel]}>{children}</Text>
		</Pressable>
	);
}

const styles = StyleSheet.create({
	button: {
		minHeight: 48,
		paddingHorizontal: 18,
		paddingVertical: 12,
		borderRadius: 12,
		borderWidth: 1,
		borderColor: color.line,
		alignItems: "center",
		justifyContent: "center",
	},
	main: { backgroundColor: color.accent, borderColor: color.accent },
	dim: { opacity: 0.55 },
	label: { color: color.text, fontSize: 16, fontWeight: "600", textAlign: "center" },
	mainLabel: { color: color.ground },
	dangerLabel: { color: color.danger },
});
