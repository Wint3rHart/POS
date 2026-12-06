import { api } from "./client";

// Backend: modules/reports/routes/reports.routes.js (report.view -> admin/manager)
export const dashboard = () => api.get("/reports/dashboard");
export const dailySales = (params) => api.get("/reports/daily-sales", params);
export const bestProducts = (params) => api.get("/reports/best-products", params);
export const lowStock = () => api.get("/reports/low-stock");
