import { PrismaService } from "../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { GuideConfirmationService } from "../guide-confirmation/guide-confirmation.service";
import { DispatchPolicyService } from "../dispatch-policy/dispatch-policy.service";
export interface AutoCrewOptions {
    ignoreWindow?: boolean;
}
export interface AutoCrewResult {
    assigned: boolean;
    updates?: {
        guideId?: string;
        driverId?: string;
        providerId?: string;
    };
    skipped?: string;
    windowOpensAt?: string;
    windowClosesAt?: string;
}
export declare class AutoCrewService {
    private readonly prisma;
    private readonly audit;
    private readonly guideConfirmation;
    private readonly dispatchPolicy;
    private readonly logger;
    constructor(prisma: PrismaService, audit: AuditService, guideConfirmation: GuideConfirmationService, dispatchPolicy: DispatchPolicyService);
    assignCrewForBus(assignmentId: string, options?: AutoCrewOptions): Promise<AutoCrewResult>;
    assignMissingCrew(input?: number | {
        horizonDays?: number;
        ignoreWindow?: boolean;
    }): Promise<{
        scanned: number;
        guideAssigned: number;
        driverAssigned: number;
    }>;
    private pickUser;
}
