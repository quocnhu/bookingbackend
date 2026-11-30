"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var TransportRequestsService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.TransportRequestsService = void 0;
const common_1 = require("@nestjs/common");
const system_clock_util_1 = require("../common/utils/system-clock.util");
const schedule_1 = require("@nestjs/schedule");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../prisma/prisma.service");
const audit_service_1 = require("../audit/audit.service");
const notification_service_1 = require("../notifications/notification.service");
const notifications_gateway_1 = require("../notifications/notifications.gateway");
const auto_crew_service_1 = require("../queues/auto-crew.service");
const mail_service_1 = require("../mail/mail.service");
const transport_alert_template_1 = require("../mail/transport-alert.template");
const mail_format_util_1 = require("../mail/mail-format.util");
const dispatch_policy_service_1 = require("../dispatch-policy/dispatch-policy.service");
const guide_confirmation_service_1 = require("../guide-confirmation/guide-confirmation.service");
const unpaid_booking_util_1 = require("../common/utils/unpaid-booking.util");
const crew_availability_util_1 = require("../common/utils/crew-availability.util");
const HHMM_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;
const HCM_OFFSET_MINUTES = 7 * 60;
const DAY_MS = 24 * 60 * 60 * 1000;
const WORKLOAD_WINDOW_DAYS = 30;
const PROVIDER_DEADLINE_TIME = '21:00';
const PROVIDER_MIN_LEAD_HOURS = 3;
const RECALL_CUTOFF_KEY = 'recallCutoffTime';
const DEFAULT_RECALL_CUTOFF = '06:00';
const assignmentInclude = {
    bookings: {
        orderBy: { paxSequence: 'asc' },
        include: {
            tour: {
                select: { id: true, code: true, name: true, durationDays: true },
            },
        },
    },
    vehicle: {
        select: { id: true, plateNumber: true, capacity: true, brand: true },
    },
    provider: {
        select: { id: true, name: true, isCompany: true, assignmentMode: true },
    },
    driver: { select: { id: true, name: true, email: true, providerId: true } },
    guide: {
        select: {
            id: true,
            name: true,
            email: true,
            guideProfile: { select: { type: true } },
        },
    },
};
let TransportRequestsService = TransportRequestsService_1 = class TransportRequestsService {
    prisma;
    audit;
    notificationService;
    gateway;
    autoCrew;
    mail;
    dispatchPolicy;
    guideConfirmation;
    logger = new common_1.Logger(TransportRequestsService_1.name);
    runningScheduledTick = false;
    constructor(prisma, audit, notificationService, gateway, autoCrew, mail, dispatchPolicy, guideConfirmation) {
        this.prisma = prisma;
        this.audit = audit;
        this.notificationService = notificationService;
        this.gateway = gateway;
        this.autoCrew = autoCrew;
        this.mail = mail;
        this.dispatchPolicy = dispatchPolicy;
        this.guideConfirmation = guideConfirmation;
    }
    include = assignmentInclude;
    async list(query, actor) {
        const where = {
            executionMode: { not: client_1.AssignmentExecutionMode.OUTSOURCED_PARTNER },
            status: { not: client_1.AssignmentStatus.CANCELED },
            endDate: { gte: this.daysAgo(30) },
        };
        const and = [];
        if (this.isProvider(actor)) {
            if (!actor.providerId) {
                throw new common_1.ForbiddenException('Your account is not linked to a transportation provider');
            }
            where.providerId = actor.providerId;
            and.push({
                providerRequestStatus: {
                    in: [
                        client_1.TransportRequestStatus.REQUESTED,
                        client_1.TransportRequestStatus.VIEWED,
                        client_1.TransportRequestStatus.ASSIGNED,
                        client_1.TransportRequestStatus.DECLINED,
                        client_1.TransportRequestStatus.EXPIRED,
                    ],
                },
            });
        }
        else if (this.isAdminOrOffice(actor)) {
            if (query.status)
                where.providerRequestStatus = query.status;
            if (query.providerId)
                where.providerId = query.providerId;
        }
        else {
            throw new common_1.ForbiddenException('Only Admin, Office or Transport Provider can view transport requests');
        }
        if (query.search?.trim()) {
            const search = query.search.trim();
            and.push({
                OR: [
                    { code: { contains: search, mode: 'insensitive' } },
                    { tourName: { contains: search, mode: 'insensitive' } },
                    { provider: { name: { contains: search, mode: 'insensitive' } } },
                    { driver: { name: { contains: search, mode: 'insensitive' } } },
                ],
            });
        }
        if (query.from)
            and.push({ startDate: { gte: new Date(query.from) } });
        if (query.to)
            and.push({ startDate: { lte: new Date(`${query.to}T23:59:59.999`) } });
        if (and.length)
            where.AND = and;
        const items = await this.prisma.assignment.findMany({
            where,
            include: this.include,
            orderBy: [{ startDate: 'asc' }, { providerDeadline: 'asc' }],
            take: 500,
        });
        return items.map((item) => this.toView(item));
    }
    async getCandidates(assignmentId, actor) {
        const assignment = await this.loadAssignment(assignmentId);
        this.assertProviderAccess(actor, assignment);
        return this.buildCandidates(assignment);
    }
    async buildCandidates(assignment) {
        const providerId = assignment.providerId;
        if (!providerId) {
            throw new common_1.BadRequestException('This assignment has no transportation provider');
        }
        const start = this.startOfDay(assignment.startDate);
        const end = this.endOfDay(assignment.endDate);
        const windowStart = this.daysAgo(WORKLOAD_WINDOW_DAYS);
        const windowEnd = this.daysAhead(WORKLOAD_WINDOW_DAYS);
        const drivers = await this.prisma.user.findMany({
            where: {
                role: client_1.RoleType.DRIVER,
                isActive: true,
                providerId,
            },
            select: {
                id: true,
                name: true,
                email: true,
                driverProfile: { select: { rating: true, licenseNumber: true } },
            },
            orderBy: { name: 'asc' },
        });
        const driverIds = drivers.map((d) => d.id);
        const [busyDrivers, workload, leaves] = await Promise.all([
            this.busyDriverIds(driverIds, start, end, assignment.id),
            this.driverWorkload(driverIds, windowStart, windowEnd, assignment.id),
            this.leaveMap(driverIds, start, end),
        ]);
        const driverRows = drivers.map((driver) => {
            const busy = busyDrivers.has(driver.id);
            const onLeave = leaves.has(driver.id);
            const load = workload.get(driver.id) ?? { days: 0, trips: 0 };
            return {
                id: driver.id,
                name: driver.name,
                email: driver.email,
                licenseNumber: driver.driverProfile?.licenseNumber ?? null,
                rating: driver.driverProfile?.rating ?? 0,
                workloadDays: load.days,
                workloadTrips: load.trips,
                available: !busy && !onLeave,
                busy,
                onLeave,
            };
        });
        driverRows.sort((a, b) => Number(b.available) - Number(a.available) ||
            a.workloadDays - b.workloadDays ||
            a.workloadTrips - b.workloadTrips ||
            b.rating - a.rating ||
            (a.name ?? '').localeCompare(b.name ?? ''));
        const vehicles = await this.prisma.vehicle.findMany({
            where: { providerId },
            select: { id: true, plateNumber: true, capacity: true, brand: true },
            orderBy: [{ capacity: 'asc' }, { plateNumber: 'asc' }],
        });
        const busyVehicles = await this.busyVehicleIds(vehicles.map((v) => v.id), start, end, assignment.id);
        const vehicleRows = vehicles
            .map((vehicle) => ({
            ...vehicle,
            available: !busyVehicles.has(vehicle.id) &&
                (!assignment.totalPax ||
                    (vehicle.capacity ?? 0) >= assignment.totalPax),
            busy: busyVehicles.has(vehicle.id),
        }))
            .sort((a, b) => Number(b.available) - Number(a.available) ||
            (a.capacity ?? 0) - (b.capacity ?? 0) ||
            a.plateNumber.localeCompare(b.plateNumber));
        return {
            assignmentId: assignment.id,
            providerId,
            workloadWindow: {
                from: windowStart,
                to: windowEnd,
                days: WORKLOAD_WINDOW_DAYS,
            },
            drivers: driverRows,
            vehicles: vehicleRows,
            recommendedDriverId: driverRows.find((d) => d.available)?.id ?? null,
            recommendedVehicleId: vehicleRows.find((v) => v.available)?.id ?? null,
        };
    }
    async suggestionText(assignment) {
        try {
            const candidates = await this.buildCandidates(assignment);
            const driver = candidates.drivers.find((d) => d.id === candidates.recommendedDriverId);
            const vehicle = candidates.vehicles.find((v) => v.id === candidates.recommendedVehicleId);
            if (!driver)
                return 'No available driver found — please assign manually.';
            return `Suggested driver: ${driver.name ?? driver.email ?? driver.id}${vehicle?.plateNumber ? ` · vehicle ${vehicle.plateNumber}` : ''}. Accept or change this before the deadline.`;
        }
        catch {
            return 'Log in to choose a driver and vehicle.';
        }
    }
    async send(assignmentId, dto, actor) {
        void assignmentId;
        void dto;
        void actor;
        throw new common_1.BadRequestException('Transport requests are opened by Dispatch. Dispatch the bus on the board to send the request.');
    }
    async requestForDispatch(assignmentId, options = {}) {
        let assignment = await this.loadAssignment(assignmentId);
        if (options.providerId) {
            const provider = await this.prisma.transportationProvider.findUnique({
                where: { id: options.providerId },
                select: { id: true, isCompany: true },
            });
            if (!provider || provider.isCompany) {
                throw new common_1.BadRequestException('Choose an active external transportation provider');
            }
            if (assignment.providerId !== provider.id) {
                assignment = await this.prisma.assignment.update({
                    where: { id: assignmentId },
                    data: {
                        providerId: provider.id,
                        providerRequestStatus: client_1.TransportRequestStatus.NOT_REQUIRED,
                        providerRequestedAt: null,
                        providerViewedAt: null,
                        providerRespondedAt: null,
                        providerDeadline: null,
                        providerDeclineReason: null,
                        providerResponseNote: null,
                        providerWarningAt: null,
                        providerAssignedById: null,
                        driverId: null,
                        vehicleId: null,
                    },
                    include: this.include,
                });
                await this.audit.log({
                    entityType: 'Assignment',
                    entityId: assignmentId,
                    action: 'DISPATCH_PROVIDER_SELECT',
                    afterData: { providerId: provider.id },
                    changedBy: options.actorId ?? null,
                });
            }
        }
        if (assignment.executionMode === client_1.AssignmentExecutionMode.OUTSOURCED_PARTNER) {
            throw new common_1.BadRequestException('Outsourced partner trips do not use transport requests');
        }
        if ([
            client_1.AssignmentStatus.CANCELED,
            client_1.AssignmentStatus.COMPLETED,
            client_1.AssignmentStatus.VERIFYING,
        ].includes(assignment.status)) {
            throw new common_1.BadRequestException('This trip is already closed');
        }
        if (assignment.providerRequestStatus === client_1.TransportRequestStatus.ASSIGNED &&
            assignment.driverId &&
            assignment.vehicleId) {
            return {
                requested: false,
                assigned: true,
                providerId: assignment.providerId,
                status: assignment.providerRequestStatus,
            };
        }
        const external = !!assignment.providerId && assignment.provider?.isCompany === false;
        if (!external && assignment.driverId) {
            return {
                requested: false,
                assigned: true,
                providerId: assignment.providerId,
                status: assignment.providerRequestStatus,
            };
        }
        let current = assignment;
        if (!external) {
            if (!options.autoPickProvider) {
                return {
                    requested: false,
                    assigned: false,
                    providerId: null,
                    status: assignment.providerRequestStatus,
                    reason: 'Select a transportation provider before dispatch',
                };
            }
            const picked = await this.pickExternalProvider(current);
            if (!picked) {
                await this.warnNoProvider(current);
                return {
                    requested: false,
                    assigned: false,
                    providerId: null,
                    status: assignment.providerRequestStatus,
                    reason: 'No external provider is available for this date',
                };
            }
            current = await this.prisma.assignment.update({
                where: { id: current.id },
                data: {
                    providerId: picked.id,
                    providerRequestStatus: client_1.TransportRequestStatus.NOT_REQUIRED,
                    providerWarningAt: null,
                    providerViewedAt: null,
                    providerRespondedAt: null,
                    providerDeadline: null,
                    driverId: null,
                    vehicleId: null,
                },
                include: this.include,
            });
            await this.audit.log({
                entityType: 'Assignment',
                entityId: current.id,
                action: 'DISPATCH_PROVIDER_SELECT',
                afterData: { providerId: picked.id },
                changedBy: options.actorId ?? null,
            });
        }
        if (current.providerRequestStatus === client_1.TransportRequestStatus.REQUESTED ||
            current.providerRequestStatus === client_1.TransportRequestStatus.VIEWED) {
            return {
                requested: false,
                assigned: false,
                providerId: current.providerId,
                status: current.providerRequestStatus,
                reason: 'Provider request is already open',
            };
        }
        let deadline = this.computeDeadline(current.startDate);
        const now = (0, system_clock_util_1.systemNowMs)();
        if (deadline.getTime() <= now) {
            const tripStart = new Date(current.startDate).getTime();
            const leadMs = PROVIDER_MIN_LEAD_HOURS * 60 * 60 * 1000;
            const fallback = Math.min(now + leadMs, tripStart);
            if (fallback <= now) {
                return {
                    requested: false,
                    assigned: false,
                    providerId: current.providerId,
                    status: current.providerRequestStatus,
                    reason: 'The trip already departed — no new request can be sent',
                };
            }
            deadline = new Date(fallback);
        }
        await this.sendInternal(current, deadline);
        let assigned = false;
        if (current.provider?.assignmentMode === client_1.ProviderAssignmentMode.FULLY_AUTO) {
            assigned = await this.tryAutoAssignInternal(current.id);
        }
        const updated = await this.reloadAssignment(current.id);
        if (assigned && updated) {
            await this.completeProviderRequest(updated);
        }
        return {
            requested: true,
            assigned,
            providerId: updated?.providerId ?? current.providerId,
            status: updated?.providerRequestStatus ?? client_1.TransportRequestStatus.REQUESTED,
            reason: assigned
                ? undefined
                : 'Provider request sent — waiting for driver and vehicle',
        };
    }
    async completeProviderRequest(assignment) {
        if (assignment.status !== client_1.AssignmentStatus.PENDING ||
            !assignment.providerRequestedAt ||
            assignment.providerRequestStatus !== client_1.TransportRequestStatus.ASSIGNED) {
            return;
        }
        await this.prisma.$transaction([
            this.prisma.assignment.update({
                where: { id: assignment.id },
                data: { status: client_1.AssignmentStatus.DISPATCHED },
            }),
            this.prisma.booking.updateMany({
                where: {
                    assignmentId: assignment.id,
                    status: client_1.BookingStatus.PENDING,
                },
                data: { status: client_1.BookingStatus.ASSIGNED },
            }),
        ]);
        await this.audit.log({
            entityType: 'Assignment',
            entityId: assignment.id,
            action: 'UPDATE_STATUS:DISPATCHED',
            beforeData: { status: assignment.status },
            afterData: {
                status: client_1.AssignmentStatus.DISPATCHED,
                source: 'PROVIDER_ASSIGNED',
            },
            changedBy: assignment.providerAssignedById ?? null,
        });
        const ref = assignment.code ?? assignment.id;
        const tour = assignment.tourName ?? 'Tour';
        const when = this.formatDateTime(assignment.startDate);
        const details = this.dispatchMailDetails(assignment);
        const crew = [assignment.guideId, assignment.driverId].filter((id) => Boolean(id));
        if (assignment.guideId) {
            await this.notifyUsers([assignment.guideId], `✅ ${ref} — confirmed`, `${tour} · ${when} is confirmed with the provider's driver and vehicle.`, {
                kind: 'DISPATCH_STATUS',
                assignmentId: assignment.id,
                toStatus: client_1.AssignmentStatus.DISPATCHED,
                url: '/tour-guide/my-trips',
            });
        }
        if (assignment.driverId) {
            await this.notifyUsers([assignment.driverId], `✅ ${ref} — confirmed`, `${tour} · ${when} is confirmed. Review the trip details before departure.`, {
                kind: 'DISPATCH_STATUS',
                assignmentId: assignment.id,
                toStatus: client_1.AssignmentStatus.DISPATCHED,
                url: '/driver/my-trips',
            });
        }
        if (assignment.providerId) {
            await this.notifyProvider(assignment.providerId, `Transport confirmed: ${ref}`, `${tour} · ${when} has been confirmed with your driver and vehicle.`, {
                kind: 'TRANSPORT_CONFIRMED',
                assignmentId: assignment.id,
                url: '/transport-provider/requests',
            });
        }
        await this.notifyAdmins(`Dispatched: ${ref}`, `${tour} · ${when} was confirmed after the provider assigned a driver and vehicle.`, {
            kind: 'DISPATCH_SUMMARY',
            assignmentId: assignment.id,
            url: '/bookings?tab=assignments',
        });
        await this.mailUsersByIds(crew, `Trip confirmed: ${ref}`, 'Your trip has been confirmed. Review the trip details below.', transport_alert_template_1.MAIL_LOGIN_DETAIL_NOTE, ref, details);
        if (assignment.providerId) {
            await this.sendProviderEmail(assignment.providerId, {
                title: `Transport confirmed: ${ref}`,
                message: 'This transport route has been confirmed. Review the trip details below.',
                note: transport_alert_template_1.MAIL_LOGIN_CONFIRM_NOTE,
                reference: ref,
                details,
            });
        }
        await this.mailAdmins(`Dispatched: ${ref}`, 'The trip below was confirmed after the provider assigned a driver and vehicle.', ref, details);
        this.gateway.notifyAll('board:refresh', {
            assignmentId: assignment.id,
            action: 'provider-confirmed',
        });
        this.gateway.notifyAll('transport:refresh', {
            assignmentId: assignment.id,
            action: 'provider-confirmed',
        });
    }
    dispatchMailDetails(assignment) {
        const pickup = (0, mail_format_util_1.formatMailPickup)(assignment.pickupInfo, assignment.bookings ?? []);
        return [
            {
                label: 'Bus',
                value: assignment.code ?? assignment.id,
                highlight: true,
            },
            { label: 'Tour', value: assignment.tourName ?? 'Tour' },
            { label: 'Departure', value: this.formatDateTime(assignment.startDate) },
            { label: 'Guests', value: `${assignment.totalPax ?? 0} pax` },
            { label: 'Guide', value: assignment.guide?.name ?? '-' },
            { label: 'Driver', value: assignment.driver?.name ?? '-' },
            { label: 'Vehicle', value: assignment.vehicle?.plateNumber ?? '-' },
            { label: 'Provider', value: assignment.provider?.name ?? '-' },
            ...(pickup ? [{ label: 'Pickup', value: pickup }] : []),
        ];
    }
    async cancel(assignmentId, dto, actor) {
        this.assertAdminOrOffice(actor);
        const assignment = await this.loadAssignment(assignmentId);
        const updated = await this.prisma.assignment.update({
            where: { id: assignment.id },
            data: {
                providerRequestStatus: client_1.TransportRequestStatus.CANCELLED,
                providerRespondedAt: (0, system_clock_util_1.systemNow)(),
                providerResponseNote: dto.note ?? null,
            },
            include: this.include,
        });
        await this.audit.log({
            entityType: 'Assignment',
            entityId: assignment.id,
            action: 'TRANSPORT_REQUEST_CANCEL',
            beforeData: { status: assignment.providerRequestStatus },
            afterData: { status: updated.providerRequestStatus },
            changedBy: actor.id,
        });
        if (assignment.providerId) {
            await this.notifyProvider(assignment.providerId, 'Transport request cancelled', `${updated.tourName ?? updated.code ?? 'Tour'} · ${this.formatDateTime(updated.startDate)} was cancelled.`, {
                kind: 'TRANSPORT_CANCELLED',
                assignmentId: updated.id,
                status: updated.providerRequestStatus,
                url: '/transport-provider/requests',
            });
            await this.sendProviderEmail(assignment.providerId, {
                title: 'Transport request cancelled',
                message: 'This transport request was cancelled by the travel agent. Review the trip details below.',
                reference: updated.code ?? updated.id,
                details: this.requestMailDetails(updated, [
                    { label: 'Status', value: 'Cancelled', highlight: true },
                    ...(updated.providerResponseNote
                        ? [{ label: 'Note', value: updated.providerResponseNote }]
                        : []),
                ]),
            });
        }
        this.gateway.notifyAll('transport:refresh', { assignmentId: updated.id });
        return this.toView(updated);
    }
    async markViewed(assignmentId, actor) {
        const assignment = await this.loadAssignment(assignmentId);
        this.assertProviderResponder(actor, assignment);
        if (assignment.providerRequestStatus !== client_1.TransportRequestStatus.REQUESTED) {
            return this.toView(assignment);
        }
        const updated = await this.prisma.assignment.update({
            where: { id: assignment.id },
            data: {
                providerRequestStatus: client_1.TransportRequestStatus.VIEWED,
                providerViewedAt: (0, system_clock_util_1.systemNow)(),
            },
            include: this.include,
        });
        this.gateway.notifyAll('transport:refresh', { assignmentId: updated.id });
        return this.toView(updated);
    }
    async assign(assignmentId, dto, actor) {
        const assignment = await this.loadAssignment(assignmentId);
        this.assertProviderResponder(actor, assignment);
        this.assertProviderCanRespond(assignment);
        await this.applyAssignment(assignment, {
            providerId: assignment.providerId,
            driverId: dto.driverId,
            vehicleId: dto.vehicleId,
            note: dto.note,
            actor,
            source: 'PROVIDER_MANUAL',
        });
        const updated = await this.loadAssignment(assignmentId);
        await this.notifyAdmins('Transport request assigned', `${updated.provider?.name ?? 'Provider'} assigned ${updated.driver?.name ?? 'a driver'} for ${updated.tourName ?? updated.code ?? 'tour'} · ${this.formatDateTime(updated.startDate)}.`, {
            kind: 'TRANSPORT_ASSIGNED',
            assignmentId: updated.id,
            status: updated.providerRequestStatus,
            url: '/service/transport-requests',
        });
        this.gateway.notifyAll('transport:refresh', { assignmentId: updated.id });
        return this.toView(updated);
    }
    async autoAssign(assignmentId, actor) {
        const assignment = await this.loadAssignment(assignmentId);
        this.assertProviderResponder(actor, assignment);
        this.assertProviderCanRespond(assignment);
        const candidates = await this.getCandidates(assignmentId, actor);
        const driverId = candidates.recommendedDriverId;
        const vehicleId = candidates.recommendedVehicleId;
        if (!driverId) {
            throw new common_1.BadRequestException('No available driver found for this trip');
        }
        if (!vehicleId) {
            throw new common_1.BadRequestException('No available vehicle found for this trip');
        }
        await this.applyAssignment(assignment, {
            providerId: assignment.providerId,
            driverId,
            vehicleId,
            note: 'Automatically assigned by the provider portal',
            actor,
            source: 'PROVIDER_AUTO',
        });
        const updated = await this.loadAssignment(assignmentId);
        await this.notifyAdmins('Transport request auto-assigned', `${updated.provider?.name ?? 'Provider'} auto-assigned ${updated.driver?.name ?? 'a driver'} for ${updated.tourName ?? updated.code ?? 'tour'} · ${this.formatDateTime(updated.startDate)}.`, {
            kind: 'TRANSPORT_ASSIGNED',
            assignmentId: updated.id,
            status: updated.providerRequestStatus,
            url: '/service/transport-requests',
        });
        this.gateway.notifyAll('transport:refresh', { assignmentId: updated.id });
        return this.toView(updated);
    }
    async decline(assignmentId, dto, actor) {
        const assignment = await this.loadAssignment(assignmentId);
        this.assertProviderResponder(actor, assignment);
        this.assertProviderCanRespond(assignment);
        const updated = await this.prisma.assignment.update({
            where: { id: assignment.id },
            data: {
                providerRequestStatus: client_1.TransportRequestStatus.DECLINED,
                providerRespondedAt: (0, system_clock_util_1.systemNow)(),
                providerDeclineReason: dto.reason,
            },
            include: this.include,
        });
        await this.audit.log({
            entityType: 'Assignment',
            entityId: assignment.id,
            action: 'TRANSPORT_REQUEST_DECLINE',
            beforeData: { status: assignment.providerRequestStatus },
            afterData: { status: updated.providerRequestStatus, reason: dto.reason },
            changedBy: actor.id,
        });
        await this.notifyAdmins('Transport request declined', `${updated.provider?.name ?? 'Provider'} declined ${updated.tourName ?? updated.code ?? 'tour'} · ${this.formatDateTime(updated.startDate)}: ${dto.reason}`, {
            kind: 'TRANSPORT_DECLINED',
            assignmentId: updated.id,
            status: updated.providerRequestStatus,
            url: '/service/transport-requests',
        });
        this.gateway.notifyAll('transport:refresh', { assignmentId: updated.id });
        return this.toView(updated);
    }
    async getProviderSettings(actor, providerId) {
        const targetId = this.resolveProviderId(actor, providerId);
        const provider = await this.prisma.transportationProvider.findUnique({
            where: { id: targetId },
            select: { id: true, name: true, assignmentMode: true },
        });
        if (!provider)
            throw new common_1.NotFoundException('Transportation provider not found');
        return provider;
    }
    async getDriverWorkload(actor, providerId) {
        const targetId = this.resolveProviderId(actor, providerId);
        const windowStart = this.daysAgo(WORKLOAD_WINDOW_DAYS);
        const windowEnd = this.daysAhead(WORKLOAD_WINDOW_DAYS);
        const todayStart = this.startOfDay((0, system_clock_util_1.systemNow)());
        const todayEnd = this.endOfDay((0, system_clock_util_1.systemNow)());
        const drivers = await this.prisma.user.findMany({
            where: { role: client_1.RoleType.DRIVER, isActive: true, providerId: targetId },
            select: {
                id: true,
                name: true,
                email: true,
                driverProfile: { select: { rating: true, licenseNumber: true } },
            },
            orderBy: { name: 'asc' },
        });
        const driverIds = drivers.map((d) => d.id);
        const [workload, busyToday, leaveToday] = await Promise.all([
            this.driverWorkload(driverIds, windowStart, windowEnd, ''),
            this.busyDriverIds(driverIds, todayStart, todayEnd, ''),
            this.leaveMap(driverIds, todayStart, todayEnd),
        ]);
        const rows = drivers
            .map((driver) => {
            const load = workload.get(driver.id) ?? { days: 0, trips: 0 };
            const busy = busyToday.has(driver.id);
            const onLeave = leaveToday.has(driver.id);
            return {
                id: driver.id,
                name: driver.name,
                email: driver.email,
                licenseNumber: driver.driverProfile?.licenseNumber ?? null,
                rating: driver.driverProfile?.rating ?? 0,
                workloadDays: load.days,
                workloadTrips: load.trips,
                busyToday: busy,
                onLeaveToday: onLeave,
                availableToday: !busy && !onLeave,
            };
        })
            .sort((a, b) => a.workloadDays - b.workloadDays ||
            a.workloadTrips - b.workloadTrips ||
            b.rating - a.rating ||
            (a.name ?? '').localeCompare(b.name ?? ''));
        return {
            providerId: targetId,
            workloadWindow: {
                from: windowStart,
                to: windowEnd,
                days: WORKLOAD_WINDOW_DAYS,
            },
            drivers: rows,
        };
    }
    async updateProviderSettings(dto, actor) {
        const targetId = this.resolveProviderId(actor, dto.providerId);
        const provider = await this.prisma.transportationProvider.update({
            where: { id: targetId },
            data: { assignmentMode: dto.assignmentMode },
            select: { id: true, name: true, assignmentMode: true },
        });
        await this.audit.log({
            entityType: 'TransportationProvider',
            entityId: targetId,
            action: 'UPDATE_ASSIGNMENT_MODE',
            afterData: { assignmentMode: dto.assignmentMode },
            changedBy: actor.id,
        });
        return provider;
    }
    async scheduledTick() {
        if (this.runningScheduledTick)
            return;
        this.runningScheduledTick = true;
        try {
            await this.processDueRequests();
        }
        catch (error) {
            this.logger.error(`Transport request scheduler failed: ${error.message}`);
        }
        finally {
            this.runningScheduledTick = false;
        }
    }
    async processDueRequests() {
        const now = (0, system_clock_util_1.systemNow)();
        const assignments = await this.prisma.assignment.findMany({
            where: {
                status: {
                    in: [client_1.AssignmentStatus.DRAFT_ASSIGNED, client_1.AssignmentStatus.PENDING],
                },
                executionMode: { not: client_1.AssignmentExecutionMode.OUTSOURCED_PARTNER },
                startDate: { gt: now },
                OR: [{ driverId: null }, { vehicleId: null }],
                providerRequestStatus: {
                    in: [client_1.TransportRequestStatus.REQUESTED, client_1.TransportRequestStatus.VIEWED],
                },
            },
            include: this.include,
            orderBy: { startDate: 'asc' },
            take: 200,
        });
        const sent = 0;
        let expired = 0;
        let autoAssigned = 0;
        let warned = 0;
        for (const current of assignments) {
            if (current.provider?.isCompany)
                continue;
            const deadline = this.computeDeadline(current.startDate);
            if (now.getTime() >= deadline.getTime()) {
                await this.expire(current, 'No driver/vehicle confirmed before the deadline');
                expired++;
                continue;
            }
            const warningAt = deadline.getTime() - 3 * 60 * 60 * 1000;
            if (now.getTime() >= warningAt && !current.providerWarningAt) {
                await this.warnProviderBeforeDeadline(current, deadline);
                warned++;
            }
            if (!current.driverId &&
                current.provider?.assignmentMode === client_1.ProviderAssignmentMode.FULLY_AUTO) {
                const window = await this.dispatchPolicy.windowFor(current.startDate);
                if (window.open) {
                    const didAssign = await this.tryAutoAssignInternal(current.id);
                    if (didAssign)
                        autoAssigned++;
                }
            }
        }
        return { sent, expired, autoAssigned, warned };
    }
    async prepareTomorrow(dateInput, actor) {
        const range = this.prepareRange(dateInput);
        const dateKey = this.dispatchPolicy.dayKey(range.start);
        const assignments = await this.prisma.assignment.findMany({
            where: {
                status: {
                    in: [
                        client_1.AssignmentStatus.PENDING,
                        client_1.AssignmentStatus.DRAFT_ASSIGNED,
                        client_1.AssignmentStatus.TRANSFERRED,
                    ],
                },
                executionMode: { not: client_1.AssignmentExecutionMode.OUTSOURCED_PARTNER },
                startDate: { gte: range.start, lte: range.end },
                bookings: { some: {} },
            },
            include: this.include,
            orderBy: { startDate: 'asc' },
            take: 200,
        });
        const summary = {
            date: dateKey,
            buses: assignments.length,
            crewAssigned: 0,
            guideRequestsSent: 0,
            companyGuidesAutoConfirmed: 0,
            providerRequestsSent: 0,
            providerUnavailable: 0,
            freelanceAwaiting: 0,
            missing: [],
        };
        for (const booked of assignments) {
            let current = booked;
            let guideJustAssigned = false;
            const needsGuide = current.executionMode !== client_1.AssignmentExecutionMode.COMPANY_DRIVER_ONLY;
            if ((needsGuide && !current.guideId) || !current.driverId) {
                try {
                    const crew = await this.autoCrew.assignCrewForBus(current.id);
                    if (crew.assigned) {
                        summary.crewAssigned += 1;
                        guideJustAssigned = !!crew.updates?.guideId;
                        current = await this.reloadAssignment(current.id);
                    }
                }
                catch (error) {
                    this.logger.warn(`Prepare auto-crew failed for ${booked.code ?? booked.id}: ${error.message}`);
                }
            }
            if (!current)
                continue;
            if (!guideJustAssigned &&
                current.guideId &&
                !current.guideConfirmedAt &&
                !current.guideDeclinedAt) {
                const guideType = current.guide?.guideProfile?.type ?? client_1.GuideType.FREELANCE;
                if (guideType === client_1.GuideType.OFFICIAL) {
                    const changed = await this.guideConfirmation.ensureCompanyGuideConfirmed(current.id);
                    if (changed) {
                        summary.companyGuidesAutoConfirmed += 1;
                        current = await this.reloadAssignment(current.id);
                    }
                }
                else if (!current.guideConfirmationRequestedAt) {
                    const result = await this.guideConfirmation.request(current.id);
                    if (result.requested)
                        summary.guideRequestsSent += 1;
                    current = await this.reloadAssignment(current.id);
                }
            }
            if (!current)
                continue;
        }
        const finalRows = await this.prisma.assignment.findMany({
            where: { id: { in: assignments.map((a) => a.id) } },
            include: this.include,
        });
        for (const row of finalRows) {
            const issues = [];
            const needsGuide = row.executionMode !== client_1.AssignmentExecutionMode.COMPANY_DRIVER_ONLY;
            if (needsGuide && !row.guideId)
                issues.push('No tour guide');
            if (needsGuide && row.guideId) {
                const guideType = row.guide?.guideProfile?.type ?? client_1.GuideType.FREELANCE;
                if (row.guideDeclinedAt)
                    issues.push('Guide declined');
                if (guideType === client_1.GuideType.FREELANCE &&
                    !row.guideConfirmedAt &&
                    !row.guideDeclinedAt) {
                    issues.push('Freelance guide not confirmed');
                    summary.freelanceAwaiting += 1;
                }
            }
            if (!row.driverId)
                issues.push('No driver');
            for (const [kind, userId] of [
                ['guide', row.guideId],
                ['driver', row.driverId],
            ]) {
                if (!userId)
                    continue;
                const conflict = await (0, crew_availability_util_1.findCrewConflict)(this.prisma, kind, userId, row.startDate, row.endDate, row.id);
                if (conflict?.type === 'ASSIGNMENT') {
                    issues.push(`${kind} ${conflict.name} is already on ${conflict.assignment?.code ?? 'another trip'}`);
                }
                else if (conflict?.type === 'LEAVE') {
                    issues.push(`${kind} ${conflict.name} is on leave`);
                }
                else if (conflict?.type === 'HOLD') {
                    issues.push(`${kind} ${conflict.name} is on hold`);
                }
            }
            if (row.bookings.some((booking) => (0, unpaid_booking_util_1.isUnpaidPayPalBooking)(booking))) {
                issues.push('Unpaid PayPal booking');
            }
            const external = !!row.providerId && row.provider?.isCompany === false;
            if (external) {
                if (!row.vehicleId)
                    issues.push('No vehicle');
                if (row.providerRequestStatus !== client_1.TransportRequestStatus.ASSIGNED) {
                    issues.push('Provider request not assigned');
                }
            }
            if (issues.length > 0) {
                summary.missing.push({
                    assignmentId: row.id,
                    code: row.code ?? null,
                    tourName: row.tourName ?? null,
                    issues: Array.from(new Set(issues)),
                });
            }
        }
        await this.audit.log({
            entityType: 'Assignment',
            entityId: `PREPARE_${dateKey}`,
            action: 'PREPARE_DEPARTURE_DAY',
            afterData: summary,
            changedBy: actor?.id ?? null,
        });
        this.gateway.notifyAll('board:refresh', { action: 'prepare_day' });
        return summary;
    }
    prepareRange(dateInput) {
        if (dateInput?.trim()) {
            const date = new Date(dateInput);
            if (Number.isNaN(date.getTime())) {
                throw new common_1.BadRequestException('Invalid prepare date');
            }
            return this.dispatchPolicy.dayRange(date);
        }
        const today = this.dispatchPolicy.todayHcm();
        return this.dispatchPolicy.dayRange(this.dispatchPolicy.addDays(today.start, 1));
    }
    async reloadAssignment(id) {
        return this.prisma.assignment.findUnique({
            where: { id },
            include: this.include,
        });
    }
    async pickExternalProvider(assignment) {
        const range = {
            start: this.startOfDay(assignment.startDate),
            end: this.endOfDay(assignment.startDate),
        };
        const [providers, used, workload] = await Promise.all([
            this.prisma.transportationProvider.findMany({
                where: {
                    isCompany: false,
                    users: { some: { isActive: true, role: client_1.RoleType.DRIVER } },
                },
                select: { id: true, name: true },
            }),
            this.prisma.assignment.findMany({
                where: {
                    id: { not: assignment.id },
                    providerId: { not: null },
                    status: { not: client_1.AssignmentStatus.CANCELED },
                    startDate: { gte: range.start, lte: range.end },
                },
                select: { providerId: true },
            }),
            this.prisma.assignment.groupBy({
                by: ['providerId'],
                where: {
                    providerId: { not: null },
                    status: { not: client_1.AssignmentStatus.CANCELED },
                    startDate: { gte: this.daysAgo(30), lte: this.daysAhead(30) },
                },
                _count: { _all: true },
            }),
        ]);
        const usedIds = new Set(used.map((row) => row.providerId));
        const workloadMap = new Map(workload.map((row) => [row.providerId, row._count._all]));
        const candidates = providers.filter((provider) => !usedIds.has(provider.id));
        if (candidates.length === 0)
            return null;
        candidates.sort((a, b) => (workloadMap.get(a.id) ?? 0) - (workloadMap.get(b.id) ?? 0) ||
            a.name.localeCompare(b.name));
        return candidates[0];
    }
    async warnProviderBeforeDeadline(assignment, deadline) {
        await this.prisma.assignment.update({
            where: { id: assignment.id },
            data: { providerWarningAt: (0, system_clock_util_1.systemNow)() },
        });
        const deadlineLabel = this.formatDateTime(deadline);
        const tour = assignment.tourName ?? assignment.code ?? 'Tour';
        const notificationMessage = `${tour} on ${this.formatDateTime(assignment.startDate)} still has no driver/vehicle. Confirm before ${deadlineLabel} or the travel agent will assign another provider.`;
        await this.notifyProvider(assignment.providerId, 'Driver assignment deadline approaching', notificationMessage, {
            kind: 'TRANSPORT_WARNING',
            assignmentId: assignment.id,
            status: assignment.providerRequestStatus,
            url: '/transport-provider/requests',
        });
        await this.sendAlertEmails(assignment, {
            title: 'Provider has not assigned a driver yet',
            message: 'A driver and vehicle have not been assigned yet. Please confirm before the deadline.',
            audience: 'both',
            details: [
                { label: 'Status', value: 'Awaiting driver and vehicle' },
                { label: 'Deadline', value: deadlineLabel, highlight: true },
            ],
        });
        this.gateway.notifyAll('transport:refresh', {
            assignmentId: assignment.id,
        });
    }
    async warnNoProvider(assignment) {
        const recent = assignment.providerWarningAt &&
            (0, system_clock_util_1.systemNowMs)() - assignment.providerWarningAt.getTime() <
                6 * 60 * 60 * 1000;
        if (recent)
            return;
        await this.prisma.assignment.update({
            where: { id: assignment.id },
            data: { providerWarningAt: (0, system_clock_util_1.systemNow)() },
        });
        const tour = assignment.tourName ?? assignment.code ?? 'Tour';
        const notificationMessage = `${tour} on ${this.formatDateTime(assignment.startDate)} has no available company driver and no external provider left for that date. Assign a provider manually.`;
        await this.notifyAdmins('No transport provider available', notificationMessage, {
            kind: 'TRANSPORT_NO_PROVIDER',
            assignmentId: assignment.id,
            url: '/service/transport-requests',
        });
        await this.sendAlertEmails(assignment, {
            title: 'No transport provider available',
            message: 'No company driver and no external provider are available for this date. Assign a provider manually.',
            audience: 'admin',
            details: [{ label: 'Status', value: 'Action needed', highlight: true }],
        });
    }
    requestMailDetails(assignment, extra = []) {
        const pickup = (0, mail_format_util_1.formatMailPickup)(assignment.pickupInfo, assignment.bookings);
        return [
            {
                label: 'Bus',
                value: assignment.code ?? assignment.id,
                highlight: true,
            },
            {
                label: 'Tour',
                value: assignment.tourName ?? assignment.bookings?.[0]?.tour?.name ?? 'Tour',
            },
            { label: 'Departure', value: (0, mail_format_util_1.formatMailDateTime)(assignment.startDate) },
            { label: 'Guests', value: `${assignment.totalPax ?? 0} pax` },
            { label: 'Provider', value: assignment.provider?.name ?? '-' },
            { label: 'Driver', value: assignment.driver?.name ?? '-' },
            { label: 'Vehicle', value: assignment.vehicle?.plateNumber ?? '-' },
            ...(pickup ? [{ label: 'Pickup', value: pickup }] : []),
            ...extra,
        ];
    }
    async sendAlertEmails(assignment, input) {
        const adminEmails = input.audience === 'provider'
            ? []
            : (await this.prisma.user.findMany({
                where: {
                    role: { in: [client_1.RoleType.ADMIN, client_1.RoleType.OFFICE] },
                    isActive: true,
                },
                select: { email: true },
            })).map((user) => user.email);
        const providerEmails = input.audience === 'admin' || !assignment.providerId
            ? []
            : (await this.prisma.user.findMany({
                where: {
                    role: client_1.RoleType.TRANSPORT_PROVIDER,
                    providerId: assignment.providerId,
                    isActive: true,
                },
                select: { email: true },
            })).map((user) => user.email);
        const details = this.requestMailDetails(assignment, input.details ?? []);
        if (adminEmails.length > 0) {
            await this.mail.sendTransportAlert({
                to: adminEmails,
                title: input.title,
                message: input.message,
                reference: assignment.code ?? assignment.id,
                details,
            });
        }
        if (providerEmails.length > 0) {
            await this.mail.sendTransportAlert({
                to: providerEmails,
                title: input.title,
                message: input.message,
                note: transport_alert_template_1.MAIL_LOGIN_DETAIL_NOTE,
                reference: assignment.code ?? assignment.id,
                details,
            });
        }
    }
    async sendInternal(assignment, deadline) {
        await this.prisma.assignment.update({
            where: { id: assignment.id },
            data: {
                providerRequestStatus: client_1.TransportRequestStatus.REQUESTED,
                providerRequestedAt: (0, system_clock_util_1.systemNow)(),
                providerRequestedById: null,
                providerDeadline: deadline,
                providerWarningAt: null,
                providerViewedAt: null,
                providerRespondedAt: null,
                providerResponseNote: null,
                providerDeclineReason: null,
                providerAssignedById: null,
                driverId: null,
                vehicleId: null,
            },
        });
        await this.audit.log({
            entityType: 'Assignment',
            entityId: assignment.id,
            action: 'TRANSPORT_REQUEST_AUTO_SEND',
            afterData: { deadline },
            changedBy: null,
        });
        if (assignment.providerId) {
            const suggestion = await this.suggestionText(assignment);
            await this.notifyProvider(assignment.providerId, 'New transport request', `${assignment.tourName ?? assignment.code ?? 'Tour'} · ${this.formatDateTime(assignment.startDate)} · ${assignment.totalPax} pax. ${suggestion} Deadline ${this.formatDateTime(deadline)}.`, {
                kind: 'TRANSPORT_REQUESTED',
                assignmentId: assignment.id,
                status: client_1.TransportRequestStatus.REQUESTED,
                url: '/transport-provider/requests',
            });
            await this.sendProviderEmail(assignment.providerId, {
                title: 'New transport request',
                message: 'A route is waiting for your confirmation. Review the trip details below.',
                note: transport_alert_template_1.MAIL_LOGIN_CONFIRM_NOTE,
                reference: assignment.code ?? assignment.id,
                details: this.requestMailDetails(assignment, [
                    { label: 'Suggested driver', value: suggestion },
                    { label: 'Deadline', value: this.formatDateTime(deadline) },
                ]),
            });
        }
        this.gateway.notifyAll('transport:refresh', {
            assignmentId: assignment.id,
        });
    }
    async expire(assignment, reason) {
        await this.prisma.assignment.update({
            where: { id: assignment.id },
            data: {
                providerRequestStatus: client_1.TransportRequestStatus.EXPIRED,
                providerRespondedAt: (0, system_clock_util_1.systemNow)(),
                providerResponseNote: reason,
            },
        });
        await this.audit.log({
            entityType: 'Assignment',
            entityId: assignment.id,
            action: 'TRANSPORT_REQUEST_EXPIRE',
            afterData: { reason },
            changedBy: null,
        });
        const expiredMessage = `${assignment.tourName ?? assignment.code ?? 'Tour'} · ${this.formatDateTime(assignment.startDate)} has no provider driver/vehicle. ${reason}. Assign another transportation provider or place the trip on the Waiting List.`;
        await this.notifyAdmins('Transport request expired', expiredMessage, {
            kind: 'TRANSPORT_EXPIRED',
            assignmentId: assignment.id,
            status: client_1.TransportRequestStatus.EXPIRED,
            url: '/service/transport-requests',
        });
        await this.sendAlertEmails(assignment, {
            title: 'Transport request expired — assign another provider',
            message: 'The provider did not assign a driver and vehicle before the deadline. Assign another provider or use the Waiting List.',
            audience: 'both',
            details: [
                { label: 'Status', value: 'Expired', highlight: true },
                { label: 'Reason', value: reason },
                ...(assignment.providerDeadline
                    ? [
                        {
                            label: 'Deadline',
                            value: this.formatDateTime(assignment.providerDeadline),
                        },
                    ]
                    : []),
            ],
        });
        if (assignment.providerId) {
            await this.notifyProvider(assignment.providerId, 'Transport request expired', `${assignment.tourName ?? assignment.code ?? 'Tour'} · ${this.formatDateTime(assignment.startDate)} expired without an assignment.`, {
                kind: 'TRANSPORT_EXPIRED',
                assignmentId: assignment.id,
                status: client_1.TransportRequestStatus.EXPIRED,
                url: '/transport-provider/requests',
            });
        }
        this.gateway.notifyAll('transport:refresh', {
            assignmentId: assignment.id,
        });
    }
    async tryAutoAssignInternal(assignmentId, ignoreWindow = false) {
        const assignment = await this.loadAssignment(assignmentId);
        if (!assignment.providerId)
            return false;
        if (!ignoreWindow) {
            const window = await this.dispatchPolicy.windowFor(assignment.startDate);
            if (!window.open)
                return false;
        }
        const start = this.startOfDay(assignment.startDate);
        const end = this.endOfDay(assignment.endDate);
        const drivers = await this.prisma.user.findMany({
            where: {
                role: client_1.RoleType.DRIVER,
                isActive: true,
                providerId: assignment.providerId,
            },
            select: { id: true },
        });
        const driverIds = drivers.map((d) => d.id);
        const [busyDrivers, workload, leaves] = await Promise.all([
            this.busyDriverIds(driverIds, start, end, assignment.id),
            this.driverWorkload(driverIds, this.daysAgo(WORKLOAD_WINDOW_DAYS), this.daysAhead(WORKLOAD_WINDOW_DAYS), assignment.id),
            this.leaveMap(driverIds, start, end),
        ]);
        const ranked = drivers
            .filter((d) => !busyDrivers.has(d.id) && !leaves.has(d.id))
            .map((d) => {
            const load = workload.get(d.id) ?? { days: 0, trips: 0 };
            return { id: d.id, ...load };
        })
            .sort((a, b) => a.days - b.days || a.trips - b.trips);
        const driverId = ranked[0]?.id;
        if (!driverId)
            return false;
        const vehicles = await this.prisma.vehicle.findMany({
            where: {
                providerId: assignment.providerId,
                ...(assignment.totalPax
                    ? { capacity: { gte: assignment.totalPax } }
                    : {}),
            },
            select: { id: true, capacity: true },
            orderBy: [{ capacity: 'asc' }, { plateNumber: 'asc' }],
        });
        const busyVehicles = await this.busyVehicleIds(vehicles.map((v) => v.id), start, end, assignment.id);
        const vehicleId = vehicles.find((v) => !busyVehicles.has(v.id))?.id;
        if (!vehicleId)
            return false;
        await this.prisma.assignment.update({
            where: { id: assignment.id },
            data: {
                driverId,
                vehicleId,
                providerRequestStatus: client_1.TransportRequestStatus.ASSIGNED,
                providerWarningAt: null,
                providerRespondedAt: (0, system_clock_util_1.systemNow)(),
                providerResponseNote: 'Automatically assigned by provider settings',
                providerAssignedById: null,
                providerDeclineReason: null,
            },
        });
        await this.audit.log({
            entityType: 'Assignment',
            entityId: assignment.id,
            action: 'TRANSPORT_REQUEST_AUTO_ASSIGN',
            afterData: { driverId, vehicleId },
            changedBy: null,
        });
        await this.notifyAdmins('Transport request auto-assigned', `${assignment.provider?.name ?? 'Provider'} auto-assigned ${assignment.tourName ?? assignment.code ?? 'tour'} · ${this.formatDateTime(assignment.startDate)}.`, {
            kind: 'TRANSPORT_ASSIGNED',
            assignmentId: assignment.id,
            status: client_1.TransportRequestStatus.ASSIGNED,
            url: '/service/transport-requests',
        });
        this.gateway.notifyAll('transport:refresh', {
            assignmentId: assignment.id,
        });
        return true;
    }
    async applyAssignment(assignment, input) {
        await this.assertChangeWindowOpen(assignment);
        const driver = await this.prisma.user.findUnique({
            where: { id: input.driverId },
            select: {
                id: true,
                name: true,
                role: true,
                isActive: true,
                providerId: true,
            },
        });
        if (!driver)
            throw new common_1.NotFoundException('Driver not found');
        if (driver.role !== client_1.RoleType.DRIVER) {
            throw new common_1.BadRequestException('Only DRIVER accounts can be assigned');
        }
        if (!driver.isActive)
            throw new common_1.BadRequestException('This driver is inactive');
        if (driver.providerId !== input.providerId) {
            throw new common_1.BadRequestException('This driver does not belong to the selected provider');
        }
        const start = this.startOfDay(assignment.startDate);
        const end = this.endOfDay(assignment.endDate);
        await (0, crew_availability_util_1.assertCrewAvailableForDates)(this.prisma, null, driver.id, assignment.startDate, assignment.endDate, assignment.id);
        const vehicle = await this.prisma.vehicle.findUnique({
            where: { id: input.vehicleId },
            select: {
                id: true,
                providerId: true,
                capacity: true,
                plateNumber: true,
            },
        });
        if (!vehicle)
            throw new common_1.NotFoundException('Vehicle not found');
        if (vehicle.providerId !== input.providerId) {
            throw new common_1.BadRequestException('This vehicle does not belong to the selected provider');
        }
        if (assignment.totalPax && (vehicle.capacity ?? 0) < assignment.totalPax) {
            throw new common_1.BadRequestException(`Vehicle ${vehicle.plateNumber} seats ${vehicle.capacity ?? 0}, but the trip has ${assignment.totalPax} pax`);
        }
        const busyVehicles = await this.busyVehicleIds([vehicle.id], start, end, assignment.id);
        if (busyVehicles.has(vehicle.id)) {
            throw new common_1.BadRequestException('This vehicle is already assigned to another trip on these dates');
        }
        const vehicleId = vehicle.id;
        await this.prisma.assignment.update({
            where: { id: assignment.id },
            data: {
                providerId: input.providerId,
                driverId: driver.id,
                vehicleId,
                providerRequestStatus: client_1.TransportRequestStatus.ASSIGNED,
                providerWarningAt: null,
                providerRespondedAt: (0, system_clock_util_1.systemNow)(),
                providerResponseNote: input.note ?? null,
                providerDeclineReason: null,
                providerAssignedById: input.actor.id,
            },
        });
        await this.audit.log({
            entityType: 'Assignment',
            entityId: assignment.id,
            action: 'TRANSPORT_REQUEST_ASSIGN',
            beforeData: {
                driverId: assignment.driverId,
                vehicleId: assignment.vehicleId,
                status: assignment.providerRequestStatus,
            },
            afterData: {
                driverId: driver.id,
                vehicleId,
                source: input.source,
                note: input.note ?? null,
            },
            changedBy: input.actor.id,
        });
        await this.notifyCrewAssigned(assignment, driver.id, driver.name ?? 'Driver', vehicle.plateNumber ?? 'vehicle');
        const confirmed = await this.reloadAssignment(assignment.id);
        if (confirmed)
            await this.completeProviderRequest(confirmed);
    }
    async notifyCrewAssigned(assignment, driverId, driverName, vehiclePlate) {
        const recipients = [driverId, assignment.guideId].filter((id) => Boolean(id));
        if (recipients.length === 0)
            return;
        const crew = [
            assignment.guide?.name ? `Guide: ${assignment.guide.name}` : null,
            `Driver: ${driverName}`,
            `Vehicle: ${vehiclePlate}`,
        ]
            .filter(Boolean)
            .join(' · ');
        await this.notifyUsers(recipients, 'Tour assignment confirmed', `${assignment.tourName ?? assignment.code ?? 'Tour'} · ${this.formatDateTime(assignment.startDate)} · ${crew}.`, {
            kind: 'TRANSPORT_ASSIGNED',
            assignmentId: assignment.id,
            status: client_1.TransportRequestStatus.ASSIGNED,
        });
    }
    async notifyUsers(userIds, title, body, data) {
        for (const userId of [...new Set(userIds)]) {
            const notification = await this.notificationService.create(userId, client_1.NotificationType.GENERAL, title, body, data);
            this.gateway.notifyUser(userId, 'notification', notification);
        }
    }
    async loadAssignment(id) {
        const assignment = await this.prisma.assignment.findUnique({
            where: { id },
            include: this.include,
        });
        if (!assignment)
            throw new common_1.NotFoundException('Assignment not found');
        return assignment;
    }
    assertRequestable(assignment) {
        if (assignment.executionMode === client_1.AssignmentExecutionMode.OUTSOURCED_PARTNER) {
            throw new common_1.BadRequestException('Outsourced partner trips do not use transport requests');
        }
        if (assignment.status === client_1.AssignmentStatus.CANCELED ||
            assignment.status === client_1.AssignmentStatus.COMPLETED ||
            assignment.status === client_1.AssignmentStatus.DISPATCHED ||
            assignment.status === client_1.AssignmentStatus.VERIFYING) {
            throw new common_1.BadRequestException('This trip is already dispatched or closed — driver/provider changes are locked.');
        }
    }
    assertProviderCanRespond(assignment) {
        if (assignment.status === client_1.AssignmentStatus.VERIFYING ||
            assignment.status === client_1.AssignmentStatus.COMPLETED ||
            assignment.status === client_1.AssignmentStatus.CANCELED) {
            throw new common_1.BadRequestException('This trip is closed — the request is no longer available.');
        }
        if (assignment.providerRequestStatus !== client_1.TransportRequestStatus.REQUESTED &&
            assignment.providerRequestStatus !== client_1.TransportRequestStatus.VIEWED) {
            throw new common_1.BadRequestException('This transport request is not open for a response');
        }
        if (assignment.providerDeadline &&
            assignment.providerDeadline.getTime() < (0, system_clock_util_1.systemNowMs)()) {
            throw new common_1.BadRequestException('The response deadline has passed');
        }
    }
    async assertChangeWindowOpen(assignment) {
        const row = await this.prisma.systemSetting.findUnique({
            where: { key: RECALL_CUTOFF_KEY },
        });
        const time = row?.value && HHMM_PATTERN.test(row.value)
            ? row.value
            : DEFAULT_RECALL_CUTOFF;
        const [hours, minutes] = time.split(':').map(Number);
        const cutoff = new Date(assignment.startDate);
        cutoff.setHours(hours, minutes, 0, 0);
        if ((0, system_clock_util_1.systemNowMs)() > cutoff.getTime()) {
            throw new common_1.BadRequestException(`Driver/vehicle changes are locked after ${time} on the departure day for "${assignment.code ?? 'Bus'}"`);
        }
    }
    isAdminOrOffice(actor) {
        return actor.role === client_1.RoleType.ADMIN || actor.role === client_1.RoleType.OFFICE;
    }
    isProvider(actor) {
        return actor.role === client_1.RoleType.TRANSPORT_PROVIDER;
    }
    assertAdminOrOffice(actor) {
        if (!this.isAdminOrOffice(actor)) {
            throw new common_1.ForbiddenException('Only Admin or Office can manage transport requests');
        }
    }
    assertProviderResponder(actor, assignment) {
        if (!this.isProvider(actor) ||
            !actor.providerId ||
            assignment.providerId !== actor.providerId) {
            throw new common_1.ForbiddenException('Only the assigned transportation provider can confirm a driver and vehicle');
        }
    }
    assertProviderAccess(actor, assignment) {
        if (this.isAdminOrOffice(actor))
            return;
        if (!this.isProvider(actor)) {
            throw new common_1.ForbiddenException('Only the transportation provider can respond to this request');
        }
        if (!actor.providerId || assignment.providerId !== actor.providerId) {
            throw new common_1.ForbiddenException('This transport request belongs to another provider');
        }
    }
    resolveProviderId(actor, providerId) {
        if (this.isProvider(actor)) {
            if (!actor.providerId) {
                throw new common_1.ForbiddenException('Your account is not linked to a transportation provider');
            }
            return actor.providerId;
        }
        if (!this.isAdminOrOffice(actor)) {
            throw new common_1.ForbiddenException('Only Admin, Office or Transport Provider can change this setting');
        }
        if (!providerId) {
            throw new common_1.BadRequestException('providerId is required');
        }
        return providerId;
    }
    toView(a) {
        const booking = a.bookings?.[0];
        const bookings = a.bookings ?? [];
        const pickups = Array.isArray(a.pickupInfo) && a.pickupInfo.length > 0
            ? a.pickupInfo
            : bookings
                .filter((item) => item.hotelName || item.address)
                .map((item) => ({
                bookingRef: item.bookingRef,
                customerName: item.customerName,
                pickup: item.hotelName || item.address,
                totalPax: item.totalPax ?? 0,
            }));
        return {
            id: a.id,
            code: a.code,
            tourName: a.tourName ?? booking?.tour?.name ?? null,
            tourCode: booking?.tour?.code ?? null,
            tourType: a.tourType,
            durationDays: a.durationDays,
            totalPax: a.totalPax,
            startDate: a.startDate,
            endDate: a.endDate,
            status: a.status,
            executionMode: a.executionMode,
            groupRef: a.groupRef,
            provider: a.provider,
            driver: a.driver,
            vehicle: a.vehicle,
            guide: a.guide,
            pickups,
            providerRequestStatus: a.providerRequestStatus,
            providerRequestedAt: a.providerRequestedAt,
            providerViewedAt: a.providerViewedAt,
            providerRespondedAt: a.providerRespondedAt,
            providerDeadline: a.providerDeadline,
            providerWarningAt: a.providerWarningAt,
            lateBookings: bookings.filter((b) => b.lateBooking).length,
            providerRequestNote: a.providerRequestNote,
            providerResponseNote: a.providerResponseNote,
            providerDeclineReason: a.providerDeclineReason,
            providerAssignmentMode: a.provider?.assignmentMode ?? null,
        };
    }
    async sendProviderEmail(providerId, input) {
        const users = await this.prisma.user.findMany({
            where: {
                role: client_1.RoleType.TRANSPORT_PROVIDER,
                providerId,
                isActive: true,
            },
            select: { email: true },
        });
        const emails = users
            .map((user) => (user.email ?? '').trim())
            .filter((email) => email.length > 0);
        if (emails.length === 0)
            return;
        await this.mail.sendTransportAlert({
            to: emails,
            title: input.title,
            message: input.message,
            note: input.note ?? transport_alert_template_1.MAIL_LOGIN_DETAIL_NOTE,
            reference: input.reference ?? null,
            details: input.details,
        });
    }
    async mailUsersByIds(userIds, title, message, note, reference, details) {
        const ids = [...new Set(userIds.filter(Boolean))];
        if (ids.length === 0)
            return;
        const users = await this.prisma.user.findMany({
            where: { id: { in: ids }, isActive: true },
            select: { email: true },
        });
        const to = users
            .map((user) => (user.email ?? '').trim())
            .filter((email) => email.length > 0);
        if (to.length === 0)
            return;
        try {
            await this.mail.sendTransportAlert({
                to,
                title,
                message,
                note,
                reference,
                details,
            });
        }
        catch (error) {
            this.logger.warn(`Dispatch confirmation e-mail failed: ${error.message}`);
        }
    }
    async mailAdmins(title, message, reference, details) {
        const users = await this.prisma.user.findMany({
            where: {
                role: { in: [client_1.RoleType.ADMIN, client_1.RoleType.OFFICE] },
                isActive: true,
            },
            select: { id: true },
        });
        await this.mailUsersByIds(users.map((user) => user.id), title, message, transport_alert_template_1.MAIL_LOGIN_DETAIL_NOTE, reference, details);
    }
    async notifyProvider(providerId, title, body, data) {
        const users = await this.prisma.user.findMany({
            where: {
                role: client_1.RoleType.TRANSPORT_PROVIDER,
                providerId,
                isActive: true,
            },
            select: { id: true },
        });
        for (const user of users) {
            const notification = await this.notificationService.create(user.id, client_1.NotificationType.GENERAL, title, body, data);
            this.gateway.notifyUser(user.id, 'notification', notification);
        }
    }
    async notifyAdmins(title, body, data) {
        const users = await this.prisma.user.findMany({
            where: {
                role: { in: [client_1.RoleType.ADMIN, client_1.RoleType.OFFICE] },
                isActive: true,
            },
            select: { id: true },
        });
        for (const user of users) {
            const notification = await this.notificationService.create(user.id, client_1.NotificationType.GENERAL, title, body, data);
            this.gateway.notifyUser(user.id, 'notification', notification);
        }
    }
    async busyDriverIds(driverIds, start, end, excludeAssignmentId) {
        return (0, crew_availability_util_1.busyCrewIds)(this.prisma, 'driver', driverIds, start, end, excludeAssignmentId);
    }
    async busyVehicleIds(vehicleIds, start, end, excludeAssignmentId) {
        if (!vehicleIds.length)
            return new Set();
        const rows = await this.prisma.assignment.findMany({
            where: {
                id: { not: excludeAssignmentId },
                status: { not: client_1.AssignmentStatus.CANCELED },
                vehicleId: { in: vehicleIds },
                startDate: { lte: end },
                endDate: { gte: start },
            },
            select: { vehicleId: true },
        });
        return new Set(rows.map((r) => r.vehicleId).filter((x) => !!x));
    }
    async driverWorkload(driverIds, windowStart, windowEnd, excludeAssignmentId) {
        const map = new Map();
        if (!driverIds.length)
            return map;
        const rows = await this.prisma.assignment.findMany({
            where: {
                id: { not: excludeAssignmentId },
                status: { not: client_1.AssignmentStatus.CANCELED },
                driverId: { in: driverIds },
                startDate: { lte: windowEnd },
                endDate: { gte: windowStart },
            },
            select: { driverId: true, startDate: true, endDate: true },
        });
        for (const row of rows) {
            if (!row.driverId)
                continue;
            const current = map.get(row.driverId) ?? { days: 0, trips: 0 };
            const start = Math.max(this.startOfDay(row.startDate).getTime(), windowStart.getTime());
            const end = Math.min(this.endOfDay(row.endDate).getTime(), windowEnd.getTime());
            current.days += Math.max(1, Math.floor((end - start) / DAY_MS) + 1);
            current.trips += 1;
            map.set(row.driverId, current);
        }
        return map;
    }
    async leaveMap(driverIds, start, end) {
        return (0, crew_availability_util_1.leaveConflictIds)(this.prisma, driverIds, start, end);
    }
    computeDeadline(startDate) {
        const dayBefore = this.hcmDateTime(startDate, -1, PROVIDER_DEADLINE_TIME);
        const latest = new Date(startDate.getTime() - PROVIDER_MIN_LEAD_HOURS * 60 * 60 * 1000);
        return new Date(Math.min(dayBefore.getTime(), latest.getTime()));
    }
    hcmDateTime(date, dayOffset, time) {
        const shifted = new Date(date.getTime() + HCM_OFFSET_MINUTES * 60 * 1000);
        const year = shifted.getUTCFullYear();
        const month = shifted.getUTCMonth();
        const day = shifted.getUTCDate();
        const [hours, minutes] = time.split(':').map(Number);
        return new Date(Date.UTC(year, month, day + dayOffset, hours, minutes) -
            HCM_OFFSET_MINUTES * 60 * 1000);
    }
    startOfDay(date) {
        return (0, crew_availability_util_1.hcmStartOfDay)(date);
    }
    endOfDay(date) {
        return (0, crew_availability_util_1.hcmEndOfDay)(date);
    }
    daysAgo(days) {
        const d = this.startOfDay((0, system_clock_util_1.systemNow)());
        d.setDate(d.getDate() - days);
        return d;
    }
    daysAhead(days) {
        const d = this.endOfDay((0, system_clock_util_1.systemNow)());
        d.setDate(d.getDate() + days);
        return d;
    }
    formatDateTime(value) {
        if (!value)
            return '—';
        const date = new Date(value);
        return date.toLocaleString('en-GB', {
            timeZone: 'Asia/Ho_Chi_Minh',
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
        });
    }
};
exports.TransportRequestsService = TransportRequestsService;
__decorate([
    (0, schedule_1.Cron)('*/10 * * * *', { timeZone: 'Asia/Ho_Chi_Minh' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", Promise)
], TransportRequestsService.prototype, "scheduledTick", null);
exports.TransportRequestsService = TransportRequestsService = TransportRequestsService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService,
        notification_service_1.NotificationService,
        notifications_gateway_1.NotificationsGateway,
        auto_crew_service_1.AutoCrewService,
        mail_service_1.MailService,
        dispatch_policy_service_1.DispatchPolicyService,
        guide_confirmation_service_1.GuideConfirmationService])
], TransportRequestsService);
//# sourceMappingURL=transport-requests.service.js.map