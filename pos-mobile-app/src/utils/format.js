export const titleCase = (s) => (s ? String(s).replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()) : "");

export const fmtDateTime = (v) => {
    if (!v) return "—";
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) return "—";
    return d.toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
};

// Same rule as the backend (auth.validator.js -> strongPassword). Returns an error text or null.
export const passwordError = (v) => {
    if (!v) return "Required";
    if (v.length < 8) return "At least 8 characters";
    if (!(/[a-z]/.test(v) && /[A-Z]/.test(v) && /[0-9]/.test(v))) return "Needs upper case, lower case and a number";
    return null;
};