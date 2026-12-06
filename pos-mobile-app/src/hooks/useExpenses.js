import { Alert, Platform } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as expensesApi from "../api/expenses";
import { REPORTS_KEY } from "./useReports";

export const EXPENSES_KEY = ["expenses"];
export const EXPENSE_CATEGORIES_KEY = ["expense-categories"];

export const useExpensesList = (filters) =>
    useQuery({
        queryKey: ["expenses", filters],
        queryFn: () => expensesApi.listExpenses(filters),
    });

export const useExpenseCategories = () =>
    useQuery({
        queryKey: EXPENSE_CATEGORIES_KEY,
        queryFn: expensesApi.listExpenseCategories,
        staleTime: 300_000,
    });

const fail = (title) => (e) => {
    if (Platform.OS !== "web") Alert.alert(title, e.full || e.message);
};

export function useCreateExpense(onDone) {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: ({ body, idempotencyKey }) => expensesApi.createExpense(body, idempotencyKey),
        onSuccess: (data) => {
            qc.invalidateQueries({ queryKey: EXPENSES_KEY });
            qc.invalidateQueries({ queryKey: REPORTS_KEY });
            onDone?.(data);
        },
        onError: fail("Could not record expense"),
    });
}

export function useVoidExpense(onDone) {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: expensesApi.voidExpense,
        onSuccess: (data) => {
            qc.invalidateQueries({ queryKey: EXPENSES_KEY });
            qc.invalidateQueries({ queryKey: REPORTS_KEY });
            onDone?.(data);
        },
        onError: fail("Could not void expense"),
    });
}
