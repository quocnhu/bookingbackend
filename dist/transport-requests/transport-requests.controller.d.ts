import { TransportRequestsService } from './transport-requests.service';
import { AssignTransportRequestDto, CancelTransportRequestDto, DeclineTransportRequestDto, QueryTransportRequestDto, SendTransportRequestDto, UpdateProviderAssignmentModeDto } from './dto/transport-request.dto';
import type { AuthenticatedUser } from "../common/interfaces/authenticated-user.interface";
export declare class TransportRequestsController {
    private readonly service;
    constructor(service: TransportRequestsService);
    list(query: QueryTransportRequestDto, actor: AuthenticatedUser): Promise<{
        id: string;
        code: string | null;
        tourName: string | null;
        tourCode: string | null;
        tourType: import("@prisma/client").$Enums.TourType | null;
        durationDays: number | null;
        totalPax: number;
        startDate: Date;
        endDate: Date;
        status: import("@prisma/client").$Enums.AssignmentStatus;
        executionMode: import("@prisma/client").$Enums.AssignmentExecutionMode;
        groupRef: string | null;
        provider: {
            name: string;
            id: string;
            isCompany: boolean;
            assignmentMode: import("@prisma/client").$Enums.ProviderAssignmentMode;
        } | null;
        driver: {
            name: string | null;
            id: string;
            email: string;
            providerId: string | null;
        } | null;
        vehicle: {
            id: string;
            plateNumber: string;
            capacity: number | null;
            brand: string | null;
        } | null;
        guide: {
            guideProfile: {
                type: import("@prisma/client").$Enums.GuideType;
            } | null;
            name: string | null;
            id: string;
            email: string;
        } | null;
        pickups: import("@prisma/client/runtime/library").JsonArray | {
            bookingRef: string | null | undefined;
            customerName: string | null | undefined;
            pickup: string | null | undefined;
            totalPax: number;
        }[];
        providerRequestStatus: import("@prisma/client").$Enums.TransportRequestStatus;
        providerRequestedAt: Date | null;
        providerViewedAt: Date | null;
        providerRespondedAt: Date | null;
        providerDeadline: Date | null;
        providerWarningAt: Date | null;
        lateBookings: number;
        providerRequestNote: string | null;
        providerResponseNote: string | null;
        providerDeclineReason: string | null;
        providerAssignmentMode: import("@prisma/client").$Enums.ProviderAssignmentMode | null;
    }[]>;
    getProviderSettings(actor: AuthenticatedUser, providerId?: string): Promise<{
        name: string;
        id: string;
        assignmentMode: import("@prisma/client").$Enums.ProviderAssignmentMode;
    }>;
    updateProviderSettings(dto: UpdateProviderAssignmentModeDto, actor: AuthenticatedUser): Promise<{
        name: string;
        id: string;
        assignmentMode: import("@prisma/client").$Enums.ProviderAssignmentMode;
    }>;
    getDriverWorkload(actor: AuthenticatedUser, providerId?: string): Promise<{
        providerId: string;
        workloadWindow: {
            from: Date;
            to: Date;
            days: number;
        };
        drivers: {
            id: string;
            name: string | null;
            email: string;
            licenseNumber: string | null;
            rating: number;
            workloadDays: number;
            workloadTrips: number;
            busyToday: boolean;
            onLeaveToday: boolean;
            availableToday: boolean;
        }[];
    }>;
    getCandidates(assignmentId: string, actor: AuthenticatedUser): Promise<{
        assignmentId: string;
        providerId: string;
        workloadWindow: {
            from: Date;
            to: Date;
            days: number;
        };
        drivers: {
            id: string;
            name: string | null;
            email: string;
            licenseNumber: string | null;
            rating: number;
            workloadDays: number;
            workloadTrips: number;
            available: boolean;
            busy: boolean;
            onLeave: boolean;
        }[];
        vehicles: {
            available: boolean;
            busy: boolean;
            id: string;
            plateNumber: string;
            capacity: number | null;
            brand: string | null;
        }[];
        recommendedDriverId: string | null;
        recommendedVehicleId: string | null;
    }>;
    prepare(date?: string, actor?: AuthenticatedUser): Promise<{
        date: string;
        buses: number;
        crewAssigned: number;
        guideRequestsSent: number;
        companyGuidesAutoConfirmed: number;
        providerRequestsSent: number;
        providerUnavailable: number;
        freelanceAwaiting: number;
        missing: {
            assignmentId: string;
            code: string | null;
            tourName: string | null;
            issues: string[];
        }[];
    }>;
    send(id: string, dto: SendTransportRequestDto, actor: AuthenticatedUser): Promise<void>;
    cancel(id: string, dto: CancelTransportRequestDto, actor: AuthenticatedUser): Promise<{
        id: string;
        code: string | null;
        tourName: string | null;
        tourCode: string | null;
        tourType: import("@prisma/client").$Enums.TourType | null;
        durationDays: number | null;
        totalPax: number;
        startDate: Date;
        endDate: Date;
        status: import("@prisma/client").$Enums.AssignmentStatus;
        executionMode: import("@prisma/client").$Enums.AssignmentExecutionMode;
        groupRef: string | null;
        provider: {
            name: string;
            id: string;
            isCompany: boolean;
            assignmentMode: import("@prisma/client").$Enums.ProviderAssignmentMode;
        } | null;
        driver: {
            name: string | null;
            id: string;
            email: string;
            providerId: string | null;
        } | null;
        vehicle: {
            id: string;
            plateNumber: string;
            capacity: number | null;
            brand: string | null;
        } | null;
        guide: {
            guideProfile: {
                type: import("@prisma/client").$Enums.GuideType;
            } | null;
            name: string | null;
            id: string;
            email: string;
        } | null;
        pickups: import("@prisma/client/runtime/library").JsonArray | {
            bookingRef: string | null | undefined;
            customerName: string | null | undefined;
            pickup: string | null | undefined;
            totalPax: number;
        }[];
        providerRequestStatus: import("@prisma/client").$Enums.TransportRequestStatus;
        providerRequestedAt: Date | null;
        providerViewedAt: Date | null;
        providerRespondedAt: Date | null;
        providerDeadline: Date | null;
        providerWarningAt: Date | null;
        lateBookings: number;
        providerRequestNote: string | null;
        providerResponseNote: string | null;
        providerDeclineReason: string | null;
        providerAssignmentMode: import("@prisma/client").$Enums.ProviderAssignmentMode | null;
    }>;
    markViewed(id: string, actor: AuthenticatedUser): Promise<{
        id: string;
        code: string | null;
        tourName: string | null;
        tourCode: string | null;
        tourType: import("@prisma/client").$Enums.TourType | null;
        durationDays: number | null;
        totalPax: number;
        startDate: Date;
        endDate: Date;
        status: import("@prisma/client").$Enums.AssignmentStatus;
        executionMode: import("@prisma/client").$Enums.AssignmentExecutionMode;
        groupRef: string | null;
        provider: {
            name: string;
            id: string;
            isCompany: boolean;
            assignmentMode: import("@prisma/client").$Enums.ProviderAssignmentMode;
        } | null;
        driver: {
            name: string | null;
            id: string;
            email: string;
            providerId: string | null;
        } | null;
        vehicle: {
            id: string;
            plateNumber: string;
            capacity: number | null;
            brand: string | null;
        } | null;
        guide: {
            guideProfile: {
                type: import("@prisma/client").$Enums.GuideType;
            } | null;
            name: string | null;
            id: string;
            email: string;
        } | null;
        pickups: import("@prisma/client/runtime/library").JsonArray | {
            bookingRef: string | null | undefined;
            customerName: string | null | undefined;
            pickup: string | null | undefined;
            totalPax: number;
        }[];
        providerRequestStatus: import("@prisma/client").$Enums.TransportRequestStatus;
        providerRequestedAt: Date | null;
        providerViewedAt: Date | null;
        providerRespondedAt: Date | null;
        providerDeadline: Date | null;
        providerWarningAt: Date | null;
        lateBookings: number;
        providerRequestNote: string | null;
        providerResponseNote: string | null;
        providerDeclineReason: string | null;
        providerAssignmentMode: import("@prisma/client").$Enums.ProviderAssignmentMode | null;
    }>;
    assign(id: string, dto: AssignTransportRequestDto, actor: AuthenticatedUser): Promise<{
        id: string;
        code: string | null;
        tourName: string | null;
        tourCode: string | null;
        tourType: import("@prisma/client").$Enums.TourType | null;
        durationDays: number | null;
        totalPax: number;
        startDate: Date;
        endDate: Date;
        status: import("@prisma/client").$Enums.AssignmentStatus;
        executionMode: import("@prisma/client").$Enums.AssignmentExecutionMode;
        groupRef: string | null;
        provider: {
            name: string;
            id: string;
            isCompany: boolean;
            assignmentMode: import("@prisma/client").$Enums.ProviderAssignmentMode;
        } | null;
        driver: {
            name: string | null;
            id: string;
            email: string;
            providerId: string | null;
        } | null;
        vehicle: {
            id: string;
            plateNumber: string;
            capacity: number | null;
            brand: string | null;
        } | null;
        guide: {
            guideProfile: {
                type: import("@prisma/client").$Enums.GuideType;
            } | null;
            name: string | null;
            id: string;
            email: string;
        } | null;
        pickups: import("@prisma/client/runtime/library").JsonArray | {
            bookingRef: string | null | undefined;
            customerName: string | null | undefined;
            pickup: string | null | undefined;
            totalPax: number;
        }[];
        providerRequestStatus: import("@prisma/client").$Enums.TransportRequestStatus;
        providerRequestedAt: Date | null;
        providerViewedAt: Date | null;
        providerRespondedAt: Date | null;
        providerDeadline: Date | null;
        providerWarningAt: Date | null;
        lateBookings: number;
        providerRequestNote: string | null;
        providerResponseNote: string | null;
        providerDeclineReason: string | null;
        providerAssignmentMode: import("@prisma/client").$Enums.ProviderAssignmentMode | null;
    }>;
    autoAssign(id: string, actor: AuthenticatedUser): Promise<{
        id: string;
        code: string | null;
        tourName: string | null;
        tourCode: string | null;
        tourType: import("@prisma/client").$Enums.TourType | null;
        durationDays: number | null;
        totalPax: number;
        startDate: Date;
        endDate: Date;
        status: import("@prisma/client").$Enums.AssignmentStatus;
        executionMode: import("@prisma/client").$Enums.AssignmentExecutionMode;
        groupRef: string | null;
        provider: {
            name: string;
            id: string;
            isCompany: boolean;
            assignmentMode: import("@prisma/client").$Enums.ProviderAssignmentMode;
        } | null;
        driver: {
            name: string | null;
            id: string;
            email: string;
            providerId: string | null;
        } | null;
        vehicle: {
            id: string;
            plateNumber: string;
            capacity: number | null;
            brand: string | null;
        } | null;
        guide: {
            guideProfile: {
                type: import("@prisma/client").$Enums.GuideType;
            } | null;
            name: string | null;
            id: string;
            email: string;
        } | null;
        pickups: import("@prisma/client/runtime/library").JsonArray | {
            bookingRef: string | null | undefined;
            customerName: string | null | undefined;
            pickup: string | null | undefined;
            totalPax: number;
        }[];
        providerRequestStatus: import("@prisma/client").$Enums.TransportRequestStatus;
        providerRequestedAt: Date | null;
        providerViewedAt: Date | null;
        providerRespondedAt: Date | null;
        providerDeadline: Date | null;
        providerWarningAt: Date | null;
        lateBookings: number;
        providerRequestNote: string | null;
        providerResponseNote: string | null;
        providerDeclineReason: string | null;
        providerAssignmentMode: import("@prisma/client").$Enums.ProviderAssignmentMode | null;
    }>;
    decline(id: string, dto: DeclineTransportRequestDto, actor: AuthenticatedUser): Promise<{
        id: string;
        code: string | null;
        tourName: string | null;
        tourCode: string | null;
        tourType: import("@prisma/client").$Enums.TourType | null;
        durationDays: number | null;
        totalPax: number;
        startDate: Date;
        endDate: Date;
        status: import("@prisma/client").$Enums.AssignmentStatus;
        executionMode: import("@prisma/client").$Enums.AssignmentExecutionMode;
        groupRef: string | null;
        provider: {
            name: string;
            id: string;
            isCompany: boolean;
            assignmentMode: import("@prisma/client").$Enums.ProviderAssignmentMode;
        } | null;
        driver: {
            name: string | null;
            id: string;
            email: string;
            providerId: string | null;
        } | null;
        vehicle: {
            id: string;
            plateNumber: string;
            capacity: number | null;
            brand: string | null;
        } | null;
        guide: {
            guideProfile: {
                type: import("@prisma/client").$Enums.GuideType;
            } | null;
            name: string | null;
            id: string;
            email: string;
        } | null;
        pickups: import("@prisma/client/runtime/library").JsonArray | {
            bookingRef: string | null | undefined;
            customerName: string | null | undefined;
            pickup: string | null | undefined;
            totalPax: number;
        }[];
        providerRequestStatus: import("@prisma/client").$Enums.TransportRequestStatus;
        providerRequestedAt: Date | null;
        providerViewedAt: Date | null;
        providerRespondedAt: Date | null;
        providerDeadline: Date | null;
        providerWarningAt: Date | null;
        lateBookings: number;
        providerRequestNote: string | null;
        providerResponseNote: string | null;
        providerDeclineReason: string | null;
        providerAssignmentMode: import("@prisma/client").$Enums.ProviderAssignmentMode | null;
    }>;
}
