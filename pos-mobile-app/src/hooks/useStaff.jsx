import { Alert } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as staffApi from "../api/staff";

// Pattern: screen -> hook -> api function -> client.
// Screens never call fetch; they just use these hooks.
export const STAFF_KEY = ["staff"];

export const useStaffList = () => useQuery({ queryKey: STAFF_KEY, queryFn: staffApi.listStaff });

/** One member, read from the same cached list (no extra request). */
export function useStaffMember(id) {
    const q = useStaffList();
    return { ...q, member: (q.data ?? []).find((u) => u.id === id) };
}

const fail = (title) => (e) => Alert.alert(title, e.full || e.message);

export function useCreateStaff(onDone) {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: staffApi.createStaff,
        onSuccess: (u) => { qc.invalidateQueries({ queryKey: STAFF_KEY }); onDone?.(u); },
        onError: fail("Could not create account"),
    });
}

export function useSetStaffActive() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: staffApi.setStaffActive,
        onSuccess: () => qc.invalidateQueries({ queryKey: STAFF_KEY }),
        onError: fail("Failed"),
    });
}

export function useResetStaffPassword(onDone) {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: staffApi.resetStaffPassword,
        onSuccess: () => { qc.invalidateQueries({ queryKey: STAFF_KEY }); onDone?.(); },
        onError: fail("Failed"),
    });
}