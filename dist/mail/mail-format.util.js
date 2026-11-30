"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MAIL_TIME_ZONE = void 0;
exports.escapeHtml = escapeHtml;
exports.formatMailDate = formatMailDate;
exports.formatMailDateTime = formatMailDateTime;
exports.formatMailPickup = formatMailPickup;
exports.formatMoney = formatMoney;
exports.formatDuration = formatDuration;
exports.asSentence = asSentence;
exports.MAIL_TIME_ZONE = 'Asia/Ho_Chi_Minh';
function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
function mailText(value) {
    if (typeof value === 'string')
        return value.trim();
    if (typeof value === 'number' || typeof value === 'boolean') {
        return String(value);
    }
    if (value instanceof Date)
        return value.toISOString();
    return '';
}
function formatMailDate(value) {
    if (!value)
        return '-';
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime()))
        return '-';
    return new Intl.DateTimeFormat('en-GB', {
        weekday: 'short',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        timeZone: exports.MAIL_TIME_ZONE,
    }).format(date);
}
function formatMailDateTime(value) {
    if (!value)
        return '-';
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime()))
        return '-';
    return new Intl.DateTimeFormat('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
        timeZone: exports.MAIL_TIME_ZONE,
    }).format(date);
}
function formatMailPickup(pickupInfo, bookings) {
    const source = (Array.isArray(pickupInfo) && pickupInfo.length > 0
        ? pickupInfo
        : (bookings ?? [])).filter((item) => !!item && typeof item === 'object');
    const parts = source
        .map((item) => {
        const place = mailText(item.pickup ?? item.hotelName ?? item.address ?? '');
        if (!place)
            return '';
        const ref = mailText(item.bookingRef);
        const name = mailText(item.customerName);
        const who = [ref, name].filter(Boolean).join(' · ');
        return who ? `${place} (${who})` : place;
    })
        .filter(Boolean);
    return [...new Set(parts)].join('; ');
}
function formatMoney(value, currency) {
    const amount = Number(value ?? 0);
    if (!Number.isFinite(amount))
        return '-';
    const code = (currency || 'VND').toUpperCase();
    if (code === 'VND') {
        return `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(amount)} ₫`;
    }
    try {
        return new Intl.NumberFormat('en-US', {
            style: 'currency',
            currency: code,
        }).format(amount);
    }
    catch {
        return `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(amount)} ${code}`;
    }
}
function formatDuration(days) {
    const value = Number(days ?? 0);
    if (!Number.isFinite(value) || value <= 0)
        return '-';
    return value === 1 ? '1 day' : `${value} days`;
}
function asSentence(name) {
    return /[.!?]$/.test(name) ? name : `${name}.`;
}
//# sourceMappingURL=mail-format.util.js.map