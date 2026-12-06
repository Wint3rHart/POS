
const money = new Intl.NumberFormat("en-PK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
});

const qtyFmt = new Intl.NumberFormat("en-PK", {
    maximumFractionDigits: 3,
});

export const fmtMoney = (n) =>
    n === null || n === undefined || n === ""
        ? "—"
        : `Rs ${money.format(Number(n))}`;

export const fmtNum = (n) =>
    n === null || n === undefined ? "—" : money.format(Number(n));

export const fmtQty = (n) =>
    n === null || n === undefined ? "—" : qtyFmt.format(Number(n));

const toDate = (v) => {
    if (!v) return null;

    if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
        const [y, m, d] = v.split("-").map(Number);
        return new Date(y, m - 1, d);
    }

    return new Date(v);
};

export const fmtDate = (v) => {
    const d = toDate(v);

    return d && !Number.isNaN(d.getTime())
        ? d.toLocaleDateString("en-GB", {
            day: "2-digit",
            month: "short",
            year: "numeric",
        })
        : "—";
};

export const fmtDateTime = (v) => {
    const d = toDate(v);

    return d && !Number.isNaN(d.getTime())
        ? d.toLocaleString("en-GB", {
            day: "2-digit",
            month: "short",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
        })
        : "—";
};

const pad = (n) => String(n).padStart(2, "0");

export const ymd = (d = new Date()) =>
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export const today = () => ymd();

export const daysAgo = (n) => {
    const d = new Date();
    d.setDate(d.getDate() - n);
    return ymd(d);
};

export const monthStart = () => {
    const d = new Date();
    d.setDate(1);
    return ymd(d);
};

export const titleCase = (s) =>
    s
        ? String(s).replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase())
        : "";

export const passwordError = (v) => {
    if (!v) return "Required";
    if (v.length < 8) return "At least 8 characters";

    if (!(/[a-z]/.test(v) && /[A-Z]/.test(v) && /[0-9]/.test(v))) {
        return "Needs upper case, lower case and a number";
    }

    return null;
};

/** Removes undefined, empty strings and NaN values. */
export function clean(obj) {
    const out = {};

    Object.entries(obj).forEach(([k, v]) => {
        if (
            v === undefined ||
            v === "" ||
            (typeof v === "number" && Number.isNaN(v))
        ) {
            return;
        }

        out[k] = v;
    });

    return out;
}

/** Generates an RFC4122 v4 UUID. */
export function uuid() {
    if (typeof crypto !== "undefined" && crypto.randomUUID) {
        return crypto.randomUUID();
    }

    if (typeof crypto !== "undefined" && crypto.getRandomValues) {
        const b = crypto.getRandomValues(new Uint8Array(16));

        b[6] = (b[6] & 0x0f) | 0x40;
        b[8] = (b[8] & 0x3f) | 0x80;

        const h = [...b]
            .map((x) => x.toString(16).padStart(2, "0"))
            .join("");

        return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
    }

    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
    });
}