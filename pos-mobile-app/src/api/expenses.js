import { api } from "./client";
import { clean } from "../utils/format";

// Backend: modules/finance/routes/expenses.routes.js
export const listExpenses = (params) => api.get("/expenses", clean(params));
export const listExpenseCategories = () => api.get("/expenses/categories");
export const createExpense = (body, idempotencyKey) =>
    api.post("/expenses", clean(body), { idempotencyKey: idempotencyKey || api.newKey() });
export const voidExpense = ({ id, reason }) => api.post(`/expenses/${id}/void`, { reason });
