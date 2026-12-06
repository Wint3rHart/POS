import { useQuery } from "@tanstack/react-query";
import * as salesApi from "../api/sales";

export const SALES_KEY = ["sales"];

export const useSalesList = (filters) =>
    useQuery({
        queryKey: ["sales", filters],
        queryFn: () => salesApi.listSales(filters),
    });

export const useSaleDetail = (id) =>
    useQuery({
        queryKey: ["sales", id],
        queryFn: () => salesApi.getSale(id),
        enabled: !!id,
    });
