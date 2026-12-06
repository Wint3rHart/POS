import { api } from "./client";
import { clean } from "../utils/format";

// Backend: modules/sales/routes/sales.routes.js (sale.view -> all roles)
export const listSales = (params) => api.get("/sales", clean(params));
export const getSale = (id) => api.get(`/sales/${id}`);
