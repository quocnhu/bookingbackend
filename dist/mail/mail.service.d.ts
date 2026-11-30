import { PrismaService } from "../prisma/prisma.service";
import { DispatchReadinessRow } from './dispatch-readiness.template';
import type { TransportAlertDetail } from './transport-alert.template';
export type MailSendResult = {
    sent: boolean;
    reason?: string;
};
export type PickupReminderResult = {
    sent: number;
    failed: number;
    skipped: number;
    eligible: number;
    reason?: string;
};
export declare class MailService {
    private readonly prisma;
    private readonly logger;
    private transporter;
    private transporterKey;
    private readonly sendingReminders;
    constructor(prisma: PrismaService);
    isEnabled(): boolean;
    private settings;
    isConfigured(): boolean;
    private getTransporter;
    private company;
    private deliver;
    sendBookingConfirmation(bookingId: string, mode?: 'confirmed' | 'lateAccepted'): Promise<MailSendResult>;
    sendTransportAlert(input: {
        to: string[];
        title: string;
        message: string;
        note?: string | null;
        reference?: string | null;
        details?: TransportAlertDetail[];
    }): Promise<{
        sent: number;
        reason?: string;
    }>;
    sendDispatchReadiness(input: {
        to: string[];
        dateKey: string;
        dateLabel: string;
        rows: DispatchReadinessRow[];
    }): Promise<{
        sent: number;
        reason?: string;
    }>;
    sendPickupReminders(assignmentId: string, options?: {
        force?: boolean;
    }): Promise<PickupReminderResult>;
}
