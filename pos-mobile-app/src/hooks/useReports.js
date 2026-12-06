import { useQuery } from "@tanstack/react-query";
import * as reportsApi from "../api/reports";
import { daysAgo, today } from "../utils/format";

export const REPORTS_KEY = ["reports"];

export const useDashboard = () =>
    useQuery({
        queryKey: ["reports", "dashboard"],
        queryFn: reportsApi.dashboard,
        refetchInterval: 60_000,
    });

export const useDailySales = (days = 14) =>
    useQuery({
        queryKey: ["reports", "daily-sales", { days }],
        queryFn: () => reportsApi.dailySales({ from: daysAgo(days - 1), to: today() }),
    });

export const useBestProducts = (days = 30, limit = 5) =>
    useQuery({
        queryKey: ["reports", "best-products", { days, limit }],
        queryFn: () => reportsApi.bestProducts({ from: daysAgo(days - 1), to: today(), limit, sortBy: "revenue" }),
    });

export const useLowStock = () =>
    useQuery({
        queryKey: ["reports", "low-stock"],
        queryFn: reportsApi.lowStock,
    });
