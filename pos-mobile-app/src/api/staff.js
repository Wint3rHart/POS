import { api } from "./client";

// Backend: modules/login/routes/auth.routes.js (admin only)
export const listStaff = () => api.get("/auth/users");
export const createStaff = (body) => api.post("/auth/register", body);
export const setStaffActive = ({ id, isActive }) => api.patch(`/auth/users/${id}/active`, { isActive });
export const resetStaffPassword = ({ id, newPassword }) => api.post(`/auth/users/${id}/reset-password`, { newPassword });