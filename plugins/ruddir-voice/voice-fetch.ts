import { PAGE_SIGN_IN_STORAGE, SIGN_IN_STORAGE } from "@earendil-works/pi-roam/v1";

/** The page's sign-in as headers for this plugin's own routes. */
export function voiceAuthHeaders(extra?: Record<string, string>): Record<string, string> {
	const headers: Record<string, string> = { ...extra };
	if (typeof window !== "undefined") {
		const token = sessionStorage.getItem(PAGE_SIGN_IN_STORAGE) ?? localStorage.getItem(SIGN_IN_STORAGE);
		if (token) headers.Authorization = `Bearer ${token}`;
	}
	return headers;
}
