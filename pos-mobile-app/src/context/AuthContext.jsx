import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, setSessionExpiredHandler } from "../api/client";
import { session } from "../utils/storage";

const Ctx = createContext(null);
export const useAuth = () => useContext(Ctx);

const NOT_ADMIN = "This app is for the shop owner only. Please use the web app.";

export function AuthProvider({ children }) {
    const qc = useQueryClient();
    const [state, setState] = useState({ ready: false, user: null, mustChangePassword: false });

    const clear = useCallback(async () => {
        await session.clear();
        qc.clear(); // don't keep the previous user's cached data
        setState({ ready: true, user: null, mustChangePassword: false });
    }, [qc]);

    // On app start: restore the saved session, then re-check the profile with GET /auth/me.
    useEffect(() => {
        setSessionExpiredHandler(clear);
        (async () => {
            const s = await session.load();
            if (s && s.user?.role !== "admin") { await clear(); return; }
            setState({ ready: true, user: s?.user || null, mustChangePassword: !!s?.mustChangePassword });
            if (!s?.accessToken) return;
            try {
                const me = await api.get("/auth/me");
                const cur = session.get();
                if (!cur) return; // logged out meanwhile
                if (me.role !== "admin") { await clear(); return; }
                await session.set({ ...cur, user: me });
                setState((st) => ({ ...st, user: me }));
            } catch { /* 401 is handled inside the api client */ }
        })();
    }, [clear]);

    const login = useCallback(async (username, password) => {
        const data = await api.post("/auth/login", { username, password }, { auth: false });
        if (data.user.role !== "admin") {
            // Admin-only app: close the session the server just created, then refuse.
            try { await api.post("/auth/logout", { refreshToken: data.refreshToken }, { auth: false }); } catch { /* ignore */ }
            throw new Error(NOT_ADMIN);
        }
        await session.set({
            accessToken: data.accessToken,
            refreshToken: data.refreshToken,
            user: data.user,
            mustChangePassword: !!data.mustChangePassword,
        });
        setState({ ready: true, user: data.user, mustChangePassword: !!data.mustChangePassword });
    }, []);

    const logout = useCallback(async () => {
        const s = session.get();
        try {
            if (s?.refreshToken) await api.post("/auth/logout", { refreshToken: s.refreshToken }, { auth: false });
        } catch { /* best effort */ }
        await clear();
    }, [clear]);

    const value = useMemo(() => ({ ...state, login, logout }), [state, login, logout]);
    return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}