export declare const MAIL_TIME_ZONE = "Asia/Ho_Chi_Minh";
export declare function escapeHtml(value: string | number | null | undefined): string;
export declare function formatMailDate(value?: Date | string | null): string;
export declare function formatMailDateTime(value?: Date | string | null): string;
type MailPickupItem = {
    bookingRef?: unknown;
    customerName?: unknown;
    pickup?: unknown;
    hotelName?: unknown;
    address?: unknown;
};
export declare function formatMailPickup(pickupInfo: unknown, bookings?: MailPickupItem[] | null): string;
export declare function formatMoney(value: number | string | null | undefined, currency: string): string;
export declare function formatDuration(days?: number | null): string;
export declare function asSentence(name: string): string;
export {};
