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
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
var AssignmentsService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.AssignmentsService = void 0;
const common_1 = require("@nestjs/common");
const system_clock_util_1 = require("../common/utils/system-clock.util");
const prisma_service_1 = require("../prisma/prisma.service");
const audit_service_1 = require("../audit/audit.service");
const client_1 = require("@prisma/client");
const assignment_board_service_1 = require("../queues/assignment-board.service");
const notification_service_1 = require("../notifications/notification.service");
const notifications_gateway_1 = require("../notifications/notifications.gateway");
const storage_1 = require("../storage");
const drive_service_1 = require("../drive/drive.service");
const mail_service_1 = require("../mail/mail.service");
const transport_alert_template_1 = require("../mail/transport-alert.template");
const mail_format_util_1 = require("../mail/mail-format.util");
const guide_confirmation_service_1 = require("../guide-confirmation/guide-confirmation.service");
const transport_requests_service_1 = require("../transport-requests/transport-requests.service");
const dispatch_policy_service_1 = require("../dispatch-policy/dispatch-policy.service");
const storage_key_util_1 = require("../common/utils/storage-key.util");
const unpaid_booking_util_1 = require("../common/utils/unpaid-booking.util");
const crew_availability_util_1 = require("../common/utils/crew-availability.util");
const BOARD_LOOKBACK_DAYS = 30;
const RECALL_CUTOFF_KEY = 'recallCutoffTime';
const DEFAULT_RECALL_CUTOFF = '06:00';
const HHMM_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;
let AssignmentsService = AssignmentsService_1 = class AssignmentsService {
    prisma;
    auditService;
    board;
    notificationService;
    gateway;
    storage;
    drive;
    mail;
    dispatchPolicy;
    guideConfirmation;
    transportRequests;
    logger = new common_1.Logger(AssignmentsService_1.name);
    constructor(prisma, auditService, board, notificationService, gateway, storage, drive, mail, dispatchPolicy, guideConfirmation, transportRequests) {
        this.prisma = prisma;
        this.auditService = auditService;
        this.board = board;
        this.notificationService = notificationService;
        this.gateway = gateway;
        this.storage = storage;
        this.drive = drive;
        this.mail = mail;
        this.dispatchPolicy = dispatchPolicy;
        this.guideConfirmation = guideConfirmation;
        this.transportRequests = transportRequests;
    }
    include = {
        bookings: {
            orderBy: { paxSequence: 'asc' },
            include: {
                tour: { select: { adultPrice: true } },
                movedFromBus: {
                    select: {
                        code: true,
                        vehicle: { select: { plateNumber: true } },
                    },
                },
            },
        },
        vehicle: true,
        provider: true,
        driver: {
            select: {
                id: true,
                name: true,
                email: true,
                driverProfile: { select: { type: true } },
                provider: { select: { id: true, name: true, isCompany: true } },
            },
        },
        guide: {
            select: {
                id: true,
                name: true,
                email: true,
                guideProfile: { select: { type: true } },
            },
        },
        reportVerifier: { select: { id: true, name: true, email: true } },
        partner: {
            select: {
                id: true,
                name: true,
                contactName: true,
                phone: true,
                email: true,
                isActive: true,
            },
        },
        tourReport: true,
        paymentLines: {
            where: { period: { voidedAt: null } },
            select: {
                id: true,
                tourDate: true,
                periodId: true,
                payableToId: true,
                payableTo: { select: { id: true, name: true } },
            },
        },
    };
    async findBoard(actor) {
        const startOfToday = (0, system_clock_util_1.systemNow)();
        startOfToday.setHours(0, 0, 0, 0);
        const maxDate = new Date(startOfToday);
        maxDate.setDate(maxDate.getDate() + 90);
        const minDate = new Date(startOfToday);
        minDate.setDate(minDate.getDate() - BOARD_LOOKBACK_DAYS);
        const where = {
            startDate: { lte: maxDate },
            endDate: { gte: minDate },
        };
        if (actor.role !== client_1.RoleType.ADMIN && actor.role !== client_1.RoleType.OFFICE) {
            if (actor.role === client_1.RoleType.TRANSPORT_PROVIDER) {
                where.providerId = actor.providerId;
            }
            else {
                where.OR = [{ driverId: actor.id }, { guideId: actor.id }];
            }
        }
        const items = await this.prisma.assignment.findMany({
            where,
            include: this.include,
            orderBy: [{ startDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
            take: 500,
        });
        return items.map((a) => {
            const card = this.decorateBoardCard(a);
            delete card.pickupInfo;
            delete card.pickups;
            delete card.latitude;
            delete card.longitude;
            return card;
        });
    }
    async getBoardCrew() {
        const startOfToday = (0, crew_availability_util_1.hcmStartOfDay)((0, system_clock_util_1.systemNow)());
        const endOfToday = (0, crew_availability_util_1.hcmEndOfDay)((0, system_clock_util_1.systemNow)());
        const active = await this.prisma.assignment.findMany({
            where: {
                status: { not: client_1.AssignmentStatus.CANCELED },
                endDate: { gte: startOfToday },
            },
            select: {
                id: true,
                code: true,
                status: true,
                startDate: true,
                endDate: true,
                guideId: true,
                driverId: true,
            },
        });
        const onToday = active.filter((a) => a.startDate <= endOfToday && a.endDate >= startOfToday);
        const busyGuides = new Set(onToday.map((a) => a.guideId).filter((x) => !!x));
        const busyDrivers = new Set(onToday.map((a) => a.driverId).filter((x) => !!x));
        const guideTrips = new Map();
        const driverTrips = new Map();
        for (const trip of active) {
            if (trip.guideId) {
                const rows = guideTrips.get(trip.guideId) ?? [];
                rows.push(trip);
                guideTrips.set(trip.guideId, rows);
            }
            if (trip.driverId) {
                const rows = driverTrips.get(trip.driverId) ?? [];
                rows.push(trip);
                driverTrips.set(trip.driverId, rows);
            }
        }
        const leaveMap = await this.fetchLeaveMap();
        const holds = await this.prisma.guideHold.findMany({
            where: {
                status: client_1.GuideHoldStatus.ACTIVE,
                endDate: { gte: startOfToday },
            },
            select: {
                id: true,
                guideId: true,
                startDate: true,
                endDate: true,
                note: true,
            },
            orderBy: { startDate: 'asc' },
        });
        const holdMap = new Map();
        for (const hold of holds) {
            const rows = holdMap.get(hold.guideId) ?? [];
            rows.push(hold);
            holdMap.set(hold.guideId, rows);
        }
        const users = await this.prisma.user.findMany({
            where: {
                isActive: true,
                role: { in: [client_1.RoleType.TOUR_GUIDE, client_1.RoleType.DRIVER] },
            },
            select: {
                id: true,
                name: true,
                email: true,
                role: true,
                guideProfile: { select: { type: true, languages: true, rating: true } },
                driverProfile: { select: { type: true, rating: true } },
                provider: { select: { id: true, name: true, isCompany: true } },
            },
            orderBy: { name: 'asc' },
        });
        const guides = users
            .filter((u) => u.role === client_1.RoleType.TOUR_GUIDE)
            .map((u) => ({
            id: u.id,
            name: u.name,
            email: u.email,
            type: u.guideProfile?.type ?? client_1.GuideType.FREELANCE,
            languages: u.guideProfile?.languages ?? [],
            rating: u.guideProfile?.rating ?? null,
            isBusy: busyGuides.has(u.id),
            assignments: guideTrips.get(u.id) ?? [],
            leaves: leaveMap.get(u.id) ?? [],
            holds: holdMap.get(u.id) ?? [],
        }));
        const drivers = users
            .filter((u) => u.role === client_1.RoleType.DRIVER)
            .map((u) => ({
            id: u.id,
            name: u.name,
            email: u.email,
            driverType: u.driverProfile?.type ?? client_1.DriverType.COMPANY,
            rating: u.driverProfile?.rating ?? null,
            provider: u.provider
                ? {
                    id: u.provider.id,
                    name: u.provider.name,
                    isCompany: u.provider.isCompany,
                }
                : null,
            isBusy: busyDrivers.has(u.id),
            assignments: driverTrips.get(u.id) ?? [],
            leaves: leaveMap.get(u.id) ?? [],
        }));
        return { guides, drivers };
    }
    async fetchLeaveMap() {
        const leaves = await this.prisma.userLeave.findMany({
            where: { status: { in: [client_1.LeaveStatus.PENDING, client_1.LeaveStatus.APPROVED] } },
            select: {
                id: true,
                userId: true,
                startDate: true,
                endDate: true,
                status: true,
            },
            orderBy: { startDate: 'asc' },
        });
        const map = new Map();
        for (const l of leaves) {
            const arr = map.get(l.userId) ?? [];
            arr.push(l);
            map.set(l.userId, arr);
        }
        return map;
    }
    async getCrewAvailability(from, to) {
        const maxSpan = new Date(from);
        maxSpan.setDate(maxSpan.getDate() + 90);
        const effectiveTo = to > maxSpan ? maxSpan : to;
        const assignments = await this.prisma.assignment.findMany({
            where: {
                status: { not: client_1.AssignmentStatus.CANCELED },
                startDate: { lte: effectiveTo },
                endDate: { gte: from },
                OR: [{ guideId: { not: null } }, { driverId: { not: null } }],
            },
            select: {
                id: true,
                code: true,
                tourName: true,
                status: true,
                startDate: true,
                endDate: true,
                guideId: true,
                driverId: true,
                vehicle: { select: { plateNumber: true } },
                tourReport: {
                    select: { moneyVerifiedAt: true, moneyPayableToId: true },
                },
                paymentLines: {
                    where: { period: { voidedAt: null } },
                    select: {
                        id: true,
                        payableToId: true,
                        payableTo: { select: { id: true, name: true } },
                        period: { select: { id: true, fromDate: true, toDate: true } },
                    },
                },
            },
            orderBy: { startDate: 'asc' },
        });
        const byGuide = new Map();
        const byDriver = new Map();
        for (const a of assignments) {
            if (a.guideId) {
                const arr = byGuide.get(a.guideId) ?? [];
                arr.push(a);
                byGuide.set(a.guideId, arr);
            }
            if (a.driverId) {
                const arr = byDriver.get(a.driverId) ?? [];
                arr.push(a);
                byDriver.set(a.driverId, arr);
            }
        }
        const users = await this.prisma.user.findMany({
            where: {
                isActive: true,
                role: { in: [client_1.RoleType.TOUR_GUIDE, client_1.RoleType.DRIVER] },
            },
            select: {
                id: true,
                name: true,
                email: true,
                role: true,
                guideProfile: { select: { type: true, rating: true } },
                driverProfile: { select: { type: true, rating: true } },
                provider: { select: { id: true, name: true, isCompany: true } },
            },
            orderBy: { name: 'asc' },
        });
        const toMember = (a) => ({
            id: a.id,
            code: a.code,
            tourName: a.tourName,
            status: a.status,
            startDate: a.startDate,
            endDate: a.endDate,
            plateNumber: a.vehicle?.plateNumber ?? null,
            paid: (a.paymentLines?.length ?? 0) > 0,
            moneyVerifiedAt: a.tourReport?.moneyVerifiedAt ?? null,
            paidToName: a.paymentLines?.[0]?.payableTo?.name ?? null,
        });
        const leaveMap = await this.fetchLeaveMap();
        const holds = await this.prisma.guideHold.findMany({
            where: {
                status: client_1.GuideHoldStatus.ACTIVE,
                startDate: { lte: effectiveTo },
                endDate: { gte: from },
            },
            select: {
                id: true,
                guideId: true,
                startDate: true,
                endDate: true,
                note: true,
            },
            orderBy: { startDate: 'asc' },
        });
        const holdMap = new Map();
        for (const hold of holds) {
            const rows = holdMap.get(hold.guideId) ?? [];
            rows.push(hold);
            holdMap.set(hold.guideId, rows);
        }
        const guides = users
            .filter((u) => u.role === client_1.RoleType.TOUR_GUIDE)
            .map((u) => ({
            id: u.id,
            name: u.name,
            email: u.email,
            type: u.guideProfile?.type ?? client_1.GuideType.FREELANCE,
            rating: u.guideProfile?.rating ?? null,
            assignments: (byGuide.get(u.id) ?? []).map(toMember),
            leaves: leaveMap.get(u.id) ?? [],
            holds: holdMap.get(u.id) ?? [],
        }));
        const drivers = users
            .filter((u) => u.role === client_1.RoleType.DRIVER)
            .map((u) => ({
            id: u.id,
            name: u.name,
            email: u.email,
            driverType: u.driverProfile?.type ?? client_1.DriverType.COMPANY,
            rating: u.driverProfile?.rating ?? null,
            provider: u.provider
                ? {
                    id: u.provider.id,
                    name: u.provider.name,
                    isCompany: u.provider.isCompany,
                }
                : null,
            assignments: (byDriver.get(u.id) ?? []).map(toMember),
            leaves: leaveMap.get(u.id) ?? [],
        }));
        return { from, to, guides, drivers };
    }
    async dispatchAllBoard(targetDate, options) {
        const range = this.dispatchPolicy.dayRange(targetDate ?? (0, system_clock_util_1.systemNow)());
        if (!options?.ignoreWindow) {
            const window = await this.dispatchPolicy.windowFor(range.start);
            if (!window.open) {
                const label = new Intl.DateTimeFormat('en-GB', {
                    day: '2-digit',
                    month: 'short',
                    year: 'numeric',
                    timeZone: 'Asia/Ho_Chi_Minh',
                }).format(range.start);
                throw new common_1.BadRequestException(`Cannot dispatch ${label} — dispatch is open ${window.openTime}–${window.cutoffTime} HCM on the day before departure.`);
            }
        }
        const items = await this.prisma.assignment.findMany({
            where: {
                status: {
                    in: [
                        client_1.AssignmentStatus.PENDING,
                        client_1.AssignmentStatus.DRAFT_ASSIGNED,
                        client_1.AssignmentStatus.TRANSFERRED,
                    ],
                },
                startDate: { gte: range.start, lte: range.end },
                endDate: { gte: range.start },
            },
            select: {
                id: true,
                code: true,
                guideId: true,
                driverId: true,
                vehicleId: true,
                providerId: true,
                provider: { select: { isCompany: true } },
                providerRequestStatus: true,
                guideDeclinedAt: true,
                guideConfirmedAt: true,
                guideConfirmationRequestedAt: true,
                guide: {
                    select: { guideProfile: { select: { type: true } } },
                },
                executionMode: true,
                partnerStatus: true,
                startDate: true,
                endDate: true,
                bookings: {
                    where: { status: { not: client_1.BookingStatus.CANCELED } },
                    select: {
                        id: true,
                        channel: true,
                        status: true,
                        payment: true,
                        paymentMethod: true,
                        payLater: true,
                    },
                },
            },
        });
        if (items.length === 0)
            return {
                dispatched: 0,
                skipped: 0,
                skippedOnLeave: 0,
                skippedUnpaid: 0,
                skippedUnconfirmed: 0,
                skippedProvider: 0,
                providerRequested: 0,
            };
        let providerRequested = 0;
        const providerPendingIds = new Set();
        for (const item of items) {
            if (this.isOutsourced(item) || item.driverId)
                continue;
            const external = !!item.providerId && item.provider?.isCompany === false;
            const chosenProviderId = options?.providerIds?.[item.id] ?? null;
            if (!external && !chosenProviderId && !options?.autoPickProvider) {
                continue;
            }
            const guideType = item.guide?.guideProfile?.type ?? client_1.GuideType.FREELANCE;
            if (item.executionMode !== client_1.AssignmentExecutionMode.COMPANY_DRIVER_ONLY &&
                (!item.guideId || item.guideDeclinedAt)) {
                continue;
            }
            if (item.guideId &&
                guideType === client_1.GuideType.FREELANCE &&
                !item.guideConfirmedAt) {
                continue;
            }
            if (item.bookings.some((booking) => (0, unpaid_booking_util_1.isUnpaidPayPalBooking)(booking))) {
                continue;
            }
            try {
                await this.assertCrewAvailableForDates(item.guideId, null, item.startDate, item.endDate, item.id);
            }
            catch {
                continue;
            }
            try {
                const result = await this.transportRequests.requestForDispatch(item.id, {
                    autoPickProvider: !!options?.autoPickProvider,
                    providerId: chosenProviderId,
                    actorId: options?.actor?.id ?? null,
                });
                if (!result.requested)
                    continue;
                providerRequested += 1;
                const requestedAssignment = await this.findOne(item.id);
                if (requestedAssignment.status === client_1.AssignmentStatus.PENDING) {
                    providerPendingIds.add(item.id);
                    await this.notifyGuideProviderRequested(requestedAssignment);
                    await this.sendDispatchMails(requestedAssignment, {
                        providerRequestSent: true,
                        providerPending: true,
                    });
                }
                else {
                    await this.sendStatusNotifications(requestedAssignment, client_1.AssignmentStatus.PENDING, client_1.AssignmentStatus.DISPATCHED, { skipAdminNotifications: true });
                    await this.sendDispatchMails(requestedAssignment, {
                        providerRequestSent: true,
                    });
                }
            }
            catch (error) {
                this.logger.warn(`Provider request for ${item.code ?? item.id} failed: ${error.message}`);
            }
        }
        const currentItems = await this.prisma.assignment.findMany({
            where: {
                id: { in: items.map((a) => a.id) },
                status: {
                    in: [
                        client_1.AssignmentStatus.PENDING,
                        client_1.AssignmentStatus.DRAFT_ASSIGNED,
                        client_1.AssignmentStatus.TRANSFERRED,
                    ],
                },
            },
            select: {
                id: true,
                status: true,
                guideId: true,
                driverId: true,
                vehicleId: true,
                providerId: true,
                provider: { select: { isCompany: true } },
                providerRequestStatus: true,
                guideDeclinedAt: true,
                guideConfirmedAt: true,
                guideConfirmationRequestedAt: true,
                guide: { select: { guideProfile: { select: { type: true } } } },
                executionMode: true,
                partnerStatus: true,
                startDate: true,
                endDate: true,
                bookings: {
                    where: { status: { not: client_1.BookingStatus.CANCELED } },
                    select: {
                        id: true,
                        channel: true,
                        status: true,
                        payment: true,
                        paymentMethod: true,
                        payLater: true,
                    },
                },
            },
        });
        const externalProvider = (a) => !!a.providerId && a.provider?.isCompany === false;
        const providerBlocked = (a) => externalProvider(a) &&
            (!a.driverId ||
                !a.vehicleId ||
                a.providerRequestStatus !== client_1.TransportRequestStatus.ASSIGNED);
        const providerBlockedCount = currentItems.filter((a) => !providerPendingIds.has(a.id) && providerBlocked(a)).length;
        const withCrew = currentItems.filter((a) => {
            if (providerBlocked(a))
                return false;
            if (this.isOutsourced(a))
                return false;
            if (a.executionMode === client_1.AssignmentExecutionMode.COMPANY_DRIVER_ONLY) {
                return !!a.driverId;
            }
            return !!a.guideId && !!a.driverId && !a.guideDeclinedAt;
        });
        const skipped = currentItems.length -
            withCrew.length -
            providerBlockedCount -
            providerPendingIds.size;
        const collectable = withCrew.filter((a) => !a.bookings.some((booking) => (0, unpaid_booking_util_1.isUnpaidPayPalBooking)(booking)));
        const skippedUnpaid = withCrew.length - collectable.length;
        const guideNeedsConfirmation = (a) => !!a.guideId &&
            (a.guide?.guideProfile?.type ?? client_1.GuideType.FREELANCE) ===
                client_1.GuideType.FREELANCE &&
            !a.guideConfirmedAt &&
            !a.guideDeclinedAt;
        const confirmable = collectable.filter((a) => !guideNeedsConfirmation(a));
        const skippedUnconfirmed = collectable.length - confirmable.length;
        const ready = [];
        let skippedOnLeave = 0;
        for (const a of confirmable) {
            try {
                await this.assertCrewAvailableForDates(a.guideId, a.driverId, a.startDate, a.endDate, a.id);
                ready.push(a);
            }
            catch {
                skippedOnLeave += 1;
            }
        }
        if (ready.length === 0) {
            const skipNotes = [
                skipped > 0 ? `${skipped} missing crew/outsourced` : '',
                skippedOnLeave > 0 ? `${skippedOnLeave} crew on leave/held` : '',
                skippedUnpaid > 0 ? `${skippedUnpaid} unpaid PayPal` : '',
                skippedUnconfirmed > 0 ? `${skippedUnconfirmed} freelance unconfirmed` : '',
                providerBlockedCount > 0 ? `${providerBlockedCount} provider incomplete` : '',
            ]
                .filter(Boolean)
                .join(', ');
            await this.notifyAdminsOfDispatch('No buses dispatched', `No bus for ${new Intl.DateTimeFormat('en-GB', {
                day: '2-digit',
                month: 'short',
                timeZone: 'Asia/Ho_Chi_Minh',
            }).format(range.start)} was ready.${skipNotes ? ` Check: ${skipNotes}.` : ''}`, {
                dispatched: 0,
                skipped,
                skippedOnLeave,
                skippedUnpaid,
                skippedUnconfirmed,
                skippedProvider: providerBlockedCount,
                providerRequested,
            });
            this.gateway.notifyAll('transport:refresh', { action: 'DISPATCH_ALL' });
            return {
                dispatched: 0,
                skipped,
                skippedOnLeave,
                skippedUnpaid,
                skippedUnconfirmed,
                skippedProvider: providerBlockedCount,
                providerRequested,
            };
        }
        const ids = ready.map((a) => a.id);
        await this.prisma.$transaction([
            this.prisma.assignment.updateMany({
                where: { id: { in: ids } },
                data: { status: client_1.AssignmentStatus.DISPATCHED },
            }),
            this.prisma.booking.updateMany({
                where: { assignmentId: { in: ids }, status: client_1.BookingStatus.PENDING },
                data: { status: client_1.BookingStatus.ASSIGNED },
            }),
        ]);
        const dispatchedAssignments = await this.prisma.assignment.findMany({
            where: { id: { in: ids } },
            include: this.include,
        });
        for (const assignment of dispatchedAssignments) {
            await this.sendStatusNotifications(assignment, client_1.AssignmentStatus.PENDING, client_1.AssignmentStatus.DISPATCHED, { skipAdminNotifications: true });
            await this.sendDispatchMails(assignment, {
                includeAdmin: false,
                providerRequestSent: false,
            });
        }
        const skipNotes = [
            skipped > 0 ? `${skipped} missing crew/outsourced` : '',
            skippedOnLeave > 0 ? `${skippedOnLeave} crew on leave/held` : '',
            skippedUnpaid > 0 ? `${skippedUnpaid} unpaid PayPal` : '',
            skippedUnconfirmed > 0 ? `${skippedUnconfirmed} freelance unconfirmed` : '',
            providerBlockedCount > 0 ? `${providerBlockedCount} provider incomplete` : '',
        ]
            .filter(Boolean)
            .join(', ');
        await this.notifyAdminsOfDispatch(`Dispatched ${ids.length} bus(es)`, `${ids.length} bus(es) for ${new Intl.DateTimeFormat('en-GB', {
            day: '2-digit',
            month: 'short',
            timeZone: 'Asia/Ho_Chi_Minh',
        }).format(range.start)} have been confirmed.${skipNotes ? ` Skipped: ${skipNotes}.` : ''}`, { kind: 'DISPATCH_SUMMARY', dispatched: ids.length, skipped, skippedOnLeave, skippedUnpaid, skippedUnconfirmed, skippedProvider: providerBlockedCount, providerRequested });
        await this.mailAdminOffice(`Dispatch summary: ${new Intl.DateTimeFormat('en-GB', {
            day: '2-digit',
            month: 'short',
            timeZone: 'Asia/Ho_Chi_Minh',
        }).format(range.start)}`, `${ids.length} bus(es) were confirmed. ${providerRequested} provider request(s) were sent.${skipNotes ? ` Skipped: ${skipNotes}.` : ''}`, 'DISPATCH_SUMMARY', [
            { label: 'Dispatched', value: `${ids.length}` },
            { label: 'Provider requests', value: `${providerRequested}` },
            ...(skipNotes ? [{ label: 'Skipped', value: skipNotes }] : []),
        ]);
        this.gateway.notifyAll('transport:refresh', { action: 'DISPATCH_ALL' });
        await this.auditService.log({
            entityType: 'Assignment',
            entityId: ids.join(','),
            action: 'DISPATCH_ALL',
            afterData: {
                count: ids.length,
                skipped,
                skippedOnLeave,
                skippedUnpaid,
                skippedUnconfirmed,
                skippedProvider: providerBlockedCount,
                providerRequested,
            },
        });
        return {
            dispatched: ids.length,
            skipped,
            skippedOnLeave,
            skippedUnpaid,
            skippedUnconfirmed,
            skippedProvider: providerBlockedCount,
            providerRequested,
        };
    }
    async getBoardMode() {
        const row = await this.prisma.systemSetting.upsert({
            where: { key: 'assignMode' },
            update: {},
            create: { key: 'assignMode', value: client_1.AssignmentOrigin.AUTO_ASSIGN },
        });
        return {
            mode: row.value === client_1.AssignmentOrigin.MANUAL
                ? client_1.AssignmentOrigin.MANUAL
                : client_1.AssignmentOrigin.AUTO_ASSIGN,
        };
    }
    async getRecallCutoff() {
        const row = await this.prisma.systemSetting.upsert({
            where: { key: RECALL_CUTOFF_KEY },
            update: {},
            create: { key: RECALL_CUTOFF_KEY, value: DEFAULT_RECALL_CUTOFF },
        });
        return {
            time: HHMM_PATTERN.test(row.value) ? row.value : DEFAULT_RECALL_CUTOFF,
        };
    }
    async updateRecallCutoff(dto, actorId) {
        const time = (dto.time ?? '').trim();
        if (!HHMM_PATTERN.test(time)) {
            throw new common_1.BadRequestException(`Invalid recall cutoff "${dto.time}". Use HH:mm (e.g. "06:00").`);
        }
        const before = await this.getRecallCutoff();
        const row = await this.prisma.systemSetting.upsert({
            where: { key: RECALL_CUTOFF_KEY },
            update: { value: time },
            create: { key: RECALL_CUTOFF_KEY, value: time },
        });
        const after = {
            time: HHMM_PATTERN.test(row.value) ? row.value : DEFAULT_RECALL_CUTOFF,
        };
        await this.auditService.log({
            entityType: 'SystemSetting',
            entityId: RECALL_CUTOFF_KEY,
            action: 'UPDATE_RECALL_CUTOFF',
            beforeData: before,
            afterData: after,
            changedBy: actorId ?? null,
        });
        return after;
    }
    async getDispatchOpenTime() {
        const row = await this.prisma.systemSetting.upsert({
            where: { key: dispatch_policy_service_1.DISPATCH_OPEN_KEY },
            update: {},
            create: { key: dispatch_policy_service_1.DISPATCH_OPEN_KEY, value: dispatch_policy_service_1.DEFAULT_DISPATCH_OPEN },
        });
        return {
            time: HHMM_PATTERN.test(row.value) ? row.value : dispatch_policy_service_1.DEFAULT_DISPATCH_OPEN,
        };
    }
    async updateDispatchOpenTime(dto, actorId) {
        const time = (dto.time ?? '').trim();
        if (!HHMM_PATTERN.test(time)) {
            throw new common_1.BadRequestException(`Invalid dispatch opening time "${dto.time}". Use HH:mm (e.g. "12:00").`);
        }
        const { cutoffTime } = await this.dispatchPolicy.getMode();
        if (!this.dispatchPolicy.windowOrderIsValid(time, cutoffTime)) {
            throw new common_1.BadRequestException(`Dispatch must open before the ${cutoffTime} cutoff.`);
        }
        const before = await this.getDispatchOpenTime();
        await this.prisma.systemSetting.upsert({
            where: { key: dispatch_policy_service_1.DISPATCH_OPEN_KEY },
            update: { value: time },
            create: { key: dispatch_policy_service_1.DISPATCH_OPEN_KEY, value: time },
        });
        const after = { time };
        await this.auditService.log({
            entityType: 'SystemSetting',
            entityId: dispatch_policy_service_1.DISPATCH_OPEN_KEY,
            action: 'UPDATE_DISPATCH_OPEN_TIME',
            beforeData: before,
            afterData: after,
            changedBy: actorId ?? null,
        });
        return after;
    }
    async setBoardOrigin(origin) {
        const before = await this.dispatchPolicy.getMode();
        const startOfToday = (0, system_clock_util_1.systemNow)();
        startOfToday.setHours(0, 0, 0, 0);
        const writes = [
            this.prisma.assignment.updateMany({
                where: {
                    status: { notIn: [client_1.AssignmentStatus.CANCELED, client_1.AssignmentStatus.WAITING_LIST] },
                    startDate: { gte: startOfToday },
                },
                data: { origin },
            }),
            this.prisma.systemSetting.upsert({
                where: { key: 'assignMode' },
                update: { value: origin },
                create: { key: 'assignMode', value: origin },
            }),
        ];
        if (origin === client_1.AssignmentOrigin.AUTO_ASSIGN && !before.autoMode) {
            writes.push(this.prisma.systemSetting.upsert({
                where: { key: 'autoModeActivatedAt' },
                update: { value: (0, system_clock_util_1.systemNow)().toISOString() },
                create: {
                    key: 'autoModeActivatedAt',
                    value: (0, system_clock_util_1.systemNow)().toISOString(),
                },
            }));
        }
        const [result] = await this.prisma.$transaction(writes);
        this.gateway.notifyAll('board:refresh', { action: 'origin_changed' });
        return { updated: result.count, mode: origin };
    }
    async assertCrewAvailableForDates(guideId, driverId, startDate, endDate, excludeAssignmentId) {
        await (0, crew_availability_util_1.assertCrewAvailableForDates)(this.prisma, guideId, driverId, startDate, endDate, excludeAssignmentId);
    }
    async resolvePriceOverride(dto) {
        if (dto.vehicleId) {
            const vehicle = await this.prisma.vehicle.findUnique({
                where: { id: dto.vehicleId },
                select: { provider: { select: { isCompany: true } } },
            });
            if (vehicle?.provider?.isCompany)
                return 0;
        }
        return dto.priceOverride ?? null;
    }
    decorateBoardCard(a) {
        const totalPax = a.totalPax ??
            a.bookings.reduce((sum, b) => sum + (b.totalPax ?? 0), 0);
        const type = a.tourType ?? a.bookings.find((b) => b.tourType)?.tourType ?? null;
        const tourName = a.tourName ??
            a.bookings.find((b) => b.tourName)?.tourName ??
            a.code ??
            'Tour';
        const durationDays = a.durationDays ??
            (a.endDate && a.startDate
                ? Math.max(1, Math.round((a.endDate.getTime() - a.startDate.getTime()) / 86400000) + 1)
                : 1);
        const pickups = Array.isArray(a.pickupInfo)
            ? a.pickupInfo
            : a.bookings
                .filter((b) => b.hotelName || b.address)
                .map((b) => ({
                bookingRef: b.bookingRef,
                customerName: b.customerName,
                pickup: b.hotelName || b.address,
                totalPax: b.totalPax ?? 0,
            }));
        const tourReportLocked = a.tourReport
            ? a.tourReport.status === 'SUBMITTED' ||
                a.tourReport.status === 'VERIFIED'
            : false;
        const departureTimes = (a.bookings ?? [])
            .map((b) => String(b.departureTime ?? '').trim())
            .filter((value) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value))
            .sort();
        const departureTime = departureTimes[0] ?? null;
        const hour = departureTime ? Number(departureTime.slice(0, 2)) : null;
        const departureBucket = hour === null
            ? 'UNSCHEDULED'
            : hour < 12
                ? 'MORNING'
                : hour < 17
                    ? 'AFTERNOON'
                    : 'EVENING';
        const lateBookings = (a.bookings ?? []).filter((b) => b.lateBooking).length;
        return {
            ...a,
            totalPax,
            tourType: type,
            tourName,
            durationDays,
            departureTime,
            departureBucket,
            lateBookings,
            pickups,
            tourReport: a.tourReport
                ? { ...a.tourReport, locked: tourReportLocked }
                : null,
        };
    }
    async findAll(query, actor) {
        const { page, limit, status, vehicleId, driverId, guideId, sortOrder } = query;
        const where = {};
        if (status)
            where.status = status;
        if (vehicleId)
            where.vehicleId = vehicleId;
        if (driverId)
            where.driverId = driverId;
        if (guideId)
            where.guideId = guideId;
        if (actor.role !== client_1.RoleType.ADMIN && actor.role !== client_1.RoleType.OFFICE) {
            if (actor.role === client_1.RoleType.TRANSPORT_PROVIDER) {
                where.providerId = actor.providerId;
            }
            else {
                where.OR = [{ driverId: actor.id }, { guideId: actor.id }];
            }
        }
        const [items, total] = await Promise.all([
            this.prisma.assignment.findMany({
                where,
                include: this.include,
                orderBy: [
                    { startDate: sortOrder ?? 'asc' },
                    { createdAt: 'asc' },
                    { id: 'asc' },
                ],
                skip: (page - 1) * limit,
                take: limit,
            }),
            this.prisma.assignment.count({ where }),
        ]);
        return { items, total, page, limit };
    }
    async findOne(id, actor) {
        const assignment = await this.prisma.assignment.findUnique({
            where: { id },
            include: this.include,
        });
        if (!assignment)
            throw new common_1.NotFoundException('Assignment not found');
        if (actor &&
            actor.role !== client_1.RoleType.ADMIN &&
            actor.role !== client_1.RoleType.OFFICE) {
            if (actor.role === client_1.RoleType.TRANSPORT_PROVIDER) {
                if (!actor.providerId || assignment.providerId !== actor.providerId) {
                    throw new common_1.ForbiddenException('You can only view trips assigned to your fleet');
                }
            }
            else if (actor.id !== assignment.guideId &&
                actor.id !== assignment.driverId) {
                throw new common_1.ForbiddenException('You can only view your own trips');
            }
        }
        return assignment;
    }
    async updatePickupReminderMode(id, dto, actor) {
        const before = await this.prisma.assignment.findUnique({
            where: { id },
            select: { id: true, pickupReminderMode: true },
        });
        if (!before)
            throw new common_1.NotFoundException('Assignment not found');
        const updated = await this.prisma.assignment.update({
            where: { id },
            data: { pickupReminderMode: dto.mode },
            select: { id: true, pickupReminderMode: true },
        });
        await this.auditService.log({
            entityType: 'Assignment',
            entityId: id,
            action: 'UPDATE_PICKUP_REMINDER_MODE',
            beforeData: before,
            afterData: updated,
            changedBy: actor.id,
        });
        return updated;
    }
    async sendPickupReminder(id, actor) {
        const assignment = await this.prisma.assignment.findUnique({
            where: { id },
            select: { id: true, code: true, tourName: true },
        });
        if (!assignment)
            throw new common_1.NotFoundException('Assignment not found');
        const result = await this.mail.sendPickupReminders(id, { force: true });
        if (result.reason === 'DISABLED' || result.reason === 'NOT_CONFIGURED') {
            throw new common_1.ServiceUnavailableException(result.reason === 'DISABLED'
                ? 'The template mailbox is disabled. Set TEMPLATE_MAIL_ENABLED=true and restart the backend.'
                : 'The template mailbox is not configured. Fill the TEMPLATE_MAIL_* keys first.');
        }
        if (result.reason === 'ASSIGNMENT_NOT_FOUND') {
            throw new common_1.NotFoundException('Assignment not found');
        }
        if (result.reason === 'ASSIGNMENT_CLOSED') {
            throw new common_1.BadRequestException('This trip is completed or cancelled — no reminder can be sent.');
        }
        await this.auditService.log({
            entityType: 'Assignment',
            entityId: id,
            action: 'SEND_PICKUP_REMINDER',
            afterData: {
                tourName: assignment.tourName,
                code: assignment.code,
                ...result,
            },
            changedBy: actor.id,
        });
        return result;
    }
    assertDetailsUnlocked(assignment, actor) {
        if (actor?.role === client_1.RoleType.ADMIN)
            return;
        const status = assignment?.tourReport?.status;
        if (status !== 'SUBMITTED' && status !== 'VERIFIED')
            return;
        throw new common_1.ConflictException(`"${assignment.code ?? 'Trip'}" is locked because the tour report has been submitted. Only an administrator can change it; accounting can unlock it by rejecting the report.`);
    }
    isOutsourced(assignment) {
        return (assignment?.executionMode ===
            client_1.AssignmentExecutionMode.OUTSOURCED_PARTNER ||
            assignment?.partnerStatus === client_1.PartnerHandoffStatus.HANDED_OFF);
    }
    canVerifyMoney(actor) {
        if (!actor)
            return false;
        if (actor.role === client_1.RoleType.ADMIN)
            return true;
        return (actor.permissions ?? []).includes('accounting.money.verify');
    }
    resolveReportPayee(assignment) {
        if (this.isOutsourced(assignment)) {
            return {
                payeeType: client_1.MoneyPayeeType.PARTNER,
                userId: null,
                partnerId: assignment.partnerId ?? null,
            };
        }
        if (assignment.executionMode === client_1.AssignmentExecutionMode.COMPANY_DRIVER_ONLY) {
            return {
                payeeType: client_1.MoneyPayeeType.DRIVER,
                userId: assignment.driverId ?? null,
                partnerId: null,
            };
        }
        return {
            payeeType: client_1.MoneyPayeeType.GUIDE,
            userId: assignment.guideId ?? null,
            partnerId: null,
        };
    }
    assertPartnerLocked(assignment) {
        if (assignment.partnerStatus === client_1.PartnerHandoffStatus.HANDED_OFF) {
            throw new common_1.ConflictException(`"${assignment.code ?? 'Trip'}" is already handed off to a partner. Return it before changing crew or dates.`);
        }
    }
    async create(dto, actor) {
        if (dto.executionMode === client_1.AssignmentExecutionMode.OUTSOURCED_PARTNER) {
            throw new common_1.BadRequestException('Use the partner handoff action to send a trip to a partner agency.');
        }
        const startDate = new Date(dto.startDate);
        const endDate = new Date(dto.endDate);
        if (dto.guideId) {
            await this.assertCrewWriteWindow(startDate, 'assign the guide');
        }
        await this.assertCrewAvailableForDates(dto.guideId, null, startDate, endDate);
        if (dto.status !== undefined &&
            dto.status !== client_1.AssignmentStatus.PENDING &&
            dto.status !== client_1.AssignmentStatus.DRAFT_ASSIGNED) {
            throw new common_1.BadRequestException('New assignments can only start as PENDING or DRAFT_ASSIGNED. Use PUT /assignments/:id/status to dispatch or complete.');
        }
        await this.assertNotSealed(startDate, 'create a new bus');
        const assignment = await this.prisma.assignment.create({
            data: {
                code: dto.code,
                tourName: dto.tourName,
                startDate,
                endDate,
                guideId: dto.guideId,
                executionMode: dto.executionMode ?? client_1.AssignmentExecutionMode.COMPANY_GUIDED,
                status: dto.status ?? client_1.AssignmentStatus.PENDING,
                sequenceIndex: dto.sequenceIndex,
                priceOverride: await this.resolvePriceOverride(dto),
                tripNotes: dto.tripNotes,
                createdWho: actor?.name ?? actor?.email ?? 'System',
            },
        });
        await this.auditService.log({
            entityType: 'Assignment',
            entityId: assignment.id,
            action: 'CREATE',
            afterData: assignment,
        });
        if (assignment.guideId) {
            void this.guideConfirmation
                .request(assignment.id)
                .catch((error) => this.logger.warn(`Guide confirmation request failed: ${error.message}`));
        }
        return this.findOne(assignment.id);
    }
    async update(id, dto, actor) {
        const before = await this.findOne(id);
        this.assertDetailsUnlocked(before, actor);
        this.assertPartnerLocked(before);
        if (dto.guideId !== undefined ||
            dto.startDate !== undefined ||
            dto.endDate !== undefined) {
            await this.assertDispatchedUpdateAllowed(before, actor);
        }
        if (dto.executionMode === client_1.AssignmentExecutionMode.OUTSOURCED_PARTNER) {
            throw new common_1.BadRequestException('Use the partner handoff action to send a trip to a partner agency.');
        }
        if (dto.startDate !== undefined || dto.endDate !== undefined) {
            await this.assertNotSealed(before.startDate, 'change the trip dates', before.status);
        }
        if (dto.guideId !== undefined) {
            const writeDate = dto.startDate ? new Date(dto.startDate) : before.startDate;
            await this.assertCrewWriteWindow(writeDate, 'change the guide');
        }
        const startDate = dto.startDate
            ? new Date(dto.startDate)
            : before.startDate;
        const endDate = dto.endDate ? new Date(dto.endDate) : before.endDate;
        if (dto.guideId !== undefined ||
            dto.startDate !== undefined ||
            dto.endDate !== undefined) {
            await this.assertCrewAvailableForDates(dto.guideId !== undefined ? dto.guideId : before.guideId, before.driverId, startDate, endDate, id);
        }
        if (dto.status !== undefined && dto.status !== before.status) {
            throw new common_1.BadRequestException('Change assignment status through PUT /assignments/:id/status so dispatch, recall and completion rules are enforced.');
        }
        const assignment = await this.prisma.assignment.update({
            where: { id },
            data: {
                code: dto.code,
                tourName: dto.tourName,
                startDate: dto.startDate ? startDate : undefined,
                endDate: dto.endDate ? endDate : undefined,
                guideId: dto.guideId,
                executionMode: dto.executionMode,
                sequenceIndex: dto.sequenceIndex,
                priceOverride: await this.resolvePriceOverride({
                    vehicleId: before.vehicleId,
                    priceOverride: dto.priceOverride,
                }),
                tripNotes: dto.tripNotes,
            },
        });
        await this.auditService.log({
            entityType: 'Assignment',
            entityId: id,
            action: 'UPDATE',
            beforeData: before,
            afterData: assignment,
        });
        if (before.guideId !== assignment.guideId) {
            if (assignment.guideId) {
                void this.guideConfirmation
                    .request(id, { actorId: actor?.id ?? null })
                    .catch((error) => this.logger.warn(`Guide confirmation request failed: ${error.message}`));
            }
            else {
                await this.guideConfirmation.reset(id);
            }
        }
        this.gateway.notifyAll('board:refresh', {
            assignmentId: id,
            action: 'update',
        });
        const updated = await this.findOne(id);
        await this.notifyAssignmentUpdated(before, updated, actor);
        return updated;
    }
    async assertDispatchableWindow(assignment) {
        const window = await this.dispatchPolicy.windowFor(assignment.startDate);
        if (!window.open) {
            const label = new Intl.DateTimeFormat('en-GB', {
                day: '2-digit',
                month: 'short',
                timeZone: 'Asia/Ho_Chi_Minh',
            }).format(new Date(assignment.startDate));
            throw new common_1.BadRequestException(`Cannot dispatch "${assignment.code ?? 'Bus'}" (${label}) — dispatch is open ${window.openTime}–${window.cutoffTime} HCM on the day before departure.`);
        }
    }
    async assertCrewWriteWindow(startDate, action) {
        const window = await this.dispatchPolicy.windowFor(startDate);
        if (!window.open) {
            const label = new Intl.DateTimeFormat('en-GB', {
                day: '2-digit',
                month: 'short',
                timeZone: 'Asia/Ho_Chi_Minh',
            }).format(new Date(startDate));
            throw new common_1.BadRequestException(`Cannot ${action} for ${label} — crew assignment is open ${window.openTime}–${window.cutoffTime} HCM on the day before departure.`);
        }
    }
    async assertNotSealed(startDate, action, status) {
        const lockedStatuses = [
            client_1.AssignmentStatus.DISPATCHED,
            client_1.AssignmentStatus.VERIFYING,
            client_1.AssignmentStatus.COMPLETED,
        ];
        if (status && lockedStatuses.includes(status)) {
            throw new common_1.ConflictException(`This bus is dispatched and sealed. You cannot ${action} — recall it to PENDING first if you need to change it.`);
        }
        const info = await this.dispatchPolicy.getSealInfo(startDate);
        if (info.sealed) {
            throw new common_1.ConflictException(`This day was sealed at ${info.cutoffTime}. You cannot ${action} after the seal — use the Waiting List and place late bookings on an open bus instead.`);
        }
    }
    async getSealInfo(date) {
        return this.dispatchPolicy.getSealInfo(date);
    }
    assertCrewAssigned(assignment, providerRequestPending = false) {
        if (this.isOutsourced(assignment)) {
            throw new common_1.BadRequestException(`Cannot dispatch "${assignment.code ?? 'Bus'}" — it is handled by the partner agency.`);
        }
        const missing = [];
        if (assignment.executionMode !==
            client_1.AssignmentExecutionMode.COMPANY_DRIVER_ONLY &&
            !assignment.guideId) {
            missing.push('tour guide');
        }
        if (assignment.executionMode !==
            client_1.AssignmentExecutionMode.COMPANY_DRIVER_ONLY &&
            assignment.guideId &&
            assignment.guideDeclinedAt) {
            throw new common_1.BadRequestException(`Cannot dispatch "${assignment.code ?? 'Bus'}" — the tour guide declined this assignment. Reassign a guide or confirm on their behalf first.`);
        }
        if (providerRequestPending)
            return;
        if (!assignment.driverId)
            missing.push('driver');
        const externalProvider = !!assignment.providerId && assignment.provider?.isCompany === false;
        if (externalProvider && !assignment.vehicleId)
            missing.push('vehicle');
        if (missing.length > 0) {
            throw new common_1.BadRequestException(`Cannot dispatch "${assignment.code ?? 'Bus'}" — assign a ${missing.join(' and ')} first.`);
        }
        if (externalProvider &&
            assignment.providerRequestStatus !== client_1.TransportRequestStatus.ASSIGNED) {
            throw new common_1.BadRequestException(`Cannot dispatch "${assignment.code ?? 'Bus'}" — the transport provider has not assigned a driver and vehicle yet.`);
        }
    }
    assertGuideConfirmedForReport(assignment) {
        if (this.isOutsourced(assignment) ||
            assignment.executionMode === client_1.AssignmentExecutionMode.COMPANY_DRIVER_ONLY ||
            !assignment.guideId) {
            return;
        }
        if (assignment.guideDeclinedAt) {
            throw new common_1.BadRequestException(`Cannot finish "${assignment.code ?? 'Bus'}" — the tour guide is not available. Reassign the guide or confirm on their behalf first.`);
        }
        const type = assignment.guide?.guideProfile?.type ?? client_1.GuideType.FREELANCE;
        if (type === client_1.GuideType.FREELANCE && !assignment.guideConfirmedAt) {
            throw new common_1.BadRequestException(`Cannot finish "${assignment.code ?? 'Bus'}" — the freelance tour guide has not confirmed this assignment. Confirm it in Guide confirmations (or reassign) first.`);
        }
    }
    assertFreelanceGuideConfirmed(assignment) {
        if (!assignment.guideId || assignment.guideDeclinedAt) {
            return;
        }
        const type = assignment.guide?.guideProfile?.type ?? client_1.GuideType.FREELANCE;
        if (type !== client_1.GuideType.FREELANCE)
            return;
        if (!assignment.guideConfirmedAt) {
            throw new common_1.BadRequestException(`Cannot dispatch "${assignment.code ?? 'Bus'}" — the freelance tour guide has not confirmed yet. Wait for confirmation or reassign the guide.`);
        }
    }
    async assertRecallAllowed(assignment) {
        const { time } = await this.getRecallCutoff();
        const [hours, minutes] = time.split(':').map(Number);
        const cutoff = new Date(assignment.startDate);
        cutoff.setHours(hours, minutes, 0, 0);
        if ((0, system_clock_util_1.systemNowMs)() > cutoff.getTime()) {
            throw new common_1.BadRequestException(`Recall locked — the ${time} cutoff has passed for "${assignment.code ?? 'Bus'}". The tour is considered departed; cancel it instead if needed.`);
        }
    }
    async assertDispatchedUpdateAllowed(assignment, actor) {
        if (assignment.status !== client_1.AssignmentStatus.DISPATCHED)
            return;
        if (actor?.role === client_1.RoleType.ADMIN)
            return;
        const { time } = await this.getRecallCutoff();
        const [hours, minutes] = time.split(':').map(Number);
        const cutoff = new Date(assignment.startDate);
        cutoff.setHours(hours, minutes, 0, 0);
        if ((0, system_clock_util_1.systemNowMs)() > cutoff.getTime()) {
            throw new common_1.ConflictException(`"${assignment.code ?? 'Bus'}" has departed and the ${time} cutoff has passed. Only an administrator can change crew, vehicle, provider or dates now.`);
        }
    }
    async notifyAssignmentUpdated(before, after, actor) {
        const changes = [];
        if (before.guideId !== after.guideId)
            changes.push('guide');
        if (before.driverId !== after.driverId)
            changes.push('driver');
        if (before.vehicleId !== after.vehicleId)
            changes.push('vehicle');
        if (before.providerId !== after.providerId)
            changes.push('provider');
        if (before.startDate?.getTime?.() !== after.startDate?.getTime?.() ||
            before.endDate?.getTime?.() !== after.endDate?.getTime?.()) {
            changes.push('dates');
        }
        if (before.status !== after.status)
            changes.push('status');
        if (changes.length === 0)
            return;
        const summary = this.buildAssignmentSummary(after);
        const current = new Set([after.guideId, after.driverId].filter(Boolean));
        const removed = new Set();
        if (before.guideId && before.guideId !== after.guideId) {
            removed.add(before.guideId);
        }
        if (before.driverId && before.driverId !== after.driverId) {
            removed.add(before.driverId);
        }
        const providerIds = [before.providerId, after.providerId].filter((id) => Boolean(id));
        if (providerIds.length > 0) {
            const providerUsers = await this.prisma.user.findMany({
                where: {
                    role: client_1.RoleType.TRANSPORT_PROVIDER,
                    providerId: { in: providerIds },
                    isActive: true,
                },
                select: { id: true, providerId: true },
            });
            for (const user of providerUsers) {
                if (user.providerId === after.providerId)
                    current.add(user.id);
                if (before.providerId !== after.providerId &&
                    user.providerId === before.providerId) {
                    removed.add(user.id);
                }
            }
        }
        await this.notifyUserIds([...current], 'Tour updated', `${summary}. Changed: ${changes.join(', ')}.`, {
            kind: 'ASSIGNMENT_UPDATED',
            assignmentId: after.id,
            changed: changes,
            url: '/bookings?tab=assignments',
        });
        if (removed.size > 0) {
            await this.notifyUserIds([...removed], 'Removed from tour', `${summary}. You are no longer assigned to this trip.`, {
                kind: 'ASSIGNMENT_UPDATED',
                assignmentId: after.id,
                changed: changes,
                url: '/bookings?tab=assignments',
            });
        }
    }
    async notifyUserIds(userIds, title, body, data) {
        for (const userId of [...new Set(userIds)]) {
            const notification = await this.notificationService.create(userId, client_1.NotificationType.GENERAL, title, body, data);
            this.gateway.notifyUser(userId, 'notification', notification);
        }
    }
    buildAssignmentSummary(assignment) {
        const crew = [
            assignment.guide?.name ? `Guide: ${assignment.guide.name}` : null,
            assignment.driver?.name ? `Driver: ${assignment.driver.name}` : null,
            assignment.vehicle?.plateNumber
                ? `Vehicle: ${assignment.vehicle.plateNumber}`
                : null,
            assignment.provider?.name
                ? `Provider: ${assignment.provider.name}`
                : null,
        ]
            .filter(Boolean)
            .join(' · ');
        const when = new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Asia/Ho_Chi_Minh',
            dateStyle: 'medium',
            timeStyle: 'short',
        }).format(new Date(assignment.startDate));
        return `${assignment.tourName ?? assignment.code ?? 'Tour'} · ${when}${crew ? ` · ${crew}` : ''}`;
    }
    async updateStatus(id, dto, actor) {
        const before = await this.findOne(id);
        if (dto.status === before.status)
            return before;
        if (before.status === client_1.AssignmentStatus.WAITING_LIST) {
            throw new common_1.BadRequestException('Waiting-list buses are placed onto a real bus by moving their bookings on the Dispatch Board. They cannot change status directly.');
        }
        if (dto.status === client_1.AssignmentStatus.WAITING_LIST) {
            throw new common_1.BadRequestException('WAITING_LIST is reserved for late bookings created after the dispatch seal.');
        }
        if (dto.status === client_1.AssignmentStatus.DISPATCHED) {
            await this.assertDispatchableWindow(before);
            if (!before.driverId && !dto.providerId) {
                throw new common_1.BadRequestException(`Cannot dispatch "${before.code ?? 'Bus'}" — choose a transport provider first. The provider will confirm the driver and vehicle.`);
            }
            this.assertCrewAssigned(before, !before.driverId);
            this.assertFreelanceGuideConfirmed(before);
            if (!before.driverId) {
                await this.transportRequests.requestForDispatch(id, {
                    actorId: actor?.id ?? null,
                    providerId: dto.providerId ?? null,
                });
            }
            await this.assertCrewAvailableForDates(before.guideId, before.driverId, before.startDate, before.endDate, id);
            const unpaid = await this.prisma.booking.count({
                where: {
                    assignmentId: id,
                    status: { not: client_1.BookingStatus.CANCELED },
                    channel: client_1.BookingProvider.WEBSITE,
                    payment: client_1.PaymentStatus.PENDING,
                    paymentMethod: client_1.PaymentMethod.PAYPAL,
                    payLater: false,
                },
            });
            if (unpaid > 0) {
                throw new common_1.BadRequestException('This bus has an unpaid PayPal booking. Complete the payment or cancel the booking before dispatch.');
            }
        }
        if (before.status === client_1.AssignmentStatus.DISPATCHED &&
            dto.status === client_1.AssignmentStatus.PENDING) {
            await this.assertRecallAllowed(before);
        }
        if (dto.status === client_1.AssignmentStatus.COMPLETED) {
            const report = await this.prisma.tourReport.findUnique({
                where: { assignmentId: id },
            });
            if (!report || report.status !== 'VERIFIED') {
                throw new common_1.BadRequestException('Cannot mark COMPLETED without a verified tour report. Guide must submit → Admin verifies → Then mark COMPLETED.');
            }
            if (!report.moneyVerifiedAt) {
                throw new common_1.BadRequestException('Cannot mark COMPLETED before Accounting locks the money. Verify the money sheet in the Accounting Room first.');
            }
        }
        const dispatchResult = await this.prisma.assignment.findUnique({
            where: { id },
            select: {
                status: true,
                driverId: true,
                providerId: true,
                provider: { select: { isCompany: true } },
            },
        });
        const providerRequestSent = dto.status === client_1.AssignmentStatus.DISPATCHED &&
            !!dispatchResult?.providerId &&
            dispatchResult.provider?.isCompany === false &&
            !dispatchResult.driverId;
        const nextStatus = dto.status === client_1.AssignmentStatus.DISPATCHED && providerRequestSent
            ? client_1.AssignmentStatus.PENDING
            : dto.status;
        if (nextStatus !== dto.status) {
            const requestedAssignment = await this.findOne(id);
            await this.notifyGuideProviderRequested(requestedAssignment);
            await this.notifyAdminOffice('Provider requested', `"${requestedAssignment.code ?? 'Bus'}" is waiting for the provider to confirm a driver and vehicle.`, {
                kind: 'PROVIDER_REQUESTED',
                assignmentId: id,
                url: '/bookings?tab=assignments',
            });
            await this.sendDispatchMails(requestedAssignment, {
                includeAdmin: true,
                providerRequestSent: true,
                providerPending: true,
            });
            this.gateway.broadcastAssignmentChange(id, nextStatus, [requestedAssignment.guideId].filter(Boolean));
            await this.auditService.log({
                entityType: 'Assignment',
                entityId: id,
                action: 'DISPATCH_PROVIDER_REQUEST',
                beforeData: { status: before.status },
                afterData: {
                    status: nextStatus,
                    providerId: requestedAssignment.providerId,
                },
            });
            return requestedAssignment;
        }
        if (nextStatus === client_1.AssignmentStatus.DISPATCHED) {
            await this.prisma.booking.updateMany({
                where: { assignmentId: id, status: client_1.BookingStatus.PENDING },
                data: { status: client_1.BookingStatus.ASSIGNED },
            });
        }
        else if (nextStatus === client_1.AssignmentStatus.CANCELED) {
            await this.prisma.booking.updateMany({
                where: { assignmentId: id, status: client_1.BookingStatus.ASSIGNED },
                data: { status: client_1.BookingStatus.PENDING, assignmentId: null },
            });
        }
        const assignment = await this.prisma.assignment.update({
            where: { id },
            data: { status: nextStatus },
            include: this.include,
        });
        const affectedUserIds = [assignment.driverId, assignment.guideId].filter(Boolean);
        const notifResult = await this.sendStatusNotifications(assignment, before.status, nextStatus);
        if (dto.status === client_1.AssignmentStatus.DISPATCHED) {
            await this.sendDispatchMails(assignment, {
                includeAdmin: true,
                providerRequestSent,
            });
        }
        this.gateway.broadcastAssignmentChange(id, nextStatus, affectedUserIds);
        await this.auditService.log({
            entityType: 'Assignment',
            entityId: id,
            action: `UPDATE_STATUS:${nextStatus}`,
            beforeData: { status: before.status },
            afterData: { status: nextStatus, providerRequestSent },
        });
        return this.findOne(id);
    }
    async sendStatusNotifications(assignment, fromStatus, toStatus, options) {
        const code = assignment.code ?? 'Bus';
        const tour = assignment.tourName ?? '';
        const startLabel = new Intl.DateTimeFormat('en-GB', {
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            timeZone: 'Asia/Ho_Chi_Minh',
        }).format(new Date(assignment.startDate));
        const affectedUserIds = [assignment.driverId, assignment.guideId].filter(Boolean);
        const result = [];
        for (const userId of affectedUserIds) {
            let type;
            let title;
            let body;
            let url = '/bookings?tab=assignments';
            switch (toStatus) {
                case client_1.AssignmentStatus.DISPATCHED:
                    type = client_1.NotificationType.ASSIGNED;
                    title = `✅ ${code} — confirmed`;
                    body = `Trip ${tour} on ${startLabel} is confirmed. Check your schedule and pickup details before departure.`;
                    url = userId === assignment.guideId ? '/tour-guide/my-trips' : '/driver/my-trips';
                    break;
                case client_1.AssignmentStatus.TRANSFERRED:
                    type = client_1.NotificationType.TRANSFERRED;
                    title = `🔄 ${code} — Changed`;
                    body = `Trip ${tour} has a new bus/seat. Check the new pickup schedule.`;
                    url = userId === assignment.guideId ? '/tour-guide/my-trips' : '/driver/my-trips';
                    break;
                case client_1.AssignmentStatus.VERIFYING:
                    type = client_1.NotificationType.GENERAL;
                    title = `⏳ ${code} — Awaiting verification`;
                    body = `Trip report for ${tour} has been submitted. Waiting for Admin verification.`;
                    break;
                case client_1.AssignmentStatus.CANCELED:
                    type = client_1.NotificationType.CANCELED;
                    title = `❌ ${code} — Canceled`;
                    body = `Trip ${tour} has been canceled. Passengers were removed from the schedule.`;
                    break;
                case client_1.AssignmentStatus.COMPLETED:
                    type = client_1.NotificationType.GENERAL;
                    title = `✅ ${code} — Completed`;
                    body = `Trip ${tour} has ended.`;
                    break;
                case client_1.AssignmentStatus.DRAFT_ASSIGNED:
                    type = client_1.NotificationType.ASSIGNED;
                    title = `📋 ${code} — Draft assigned`;
                    body = `Trip ${tour} has been assigned a bus. Waiting for confirmation.`;
                    url = userId === assignment.guideId ? '/tour-guide/my-trips' : '/driver/my-trips';
                    break;
                default:
                    type = client_1.NotificationType.GENERAL;
                    title = `${code} — Status updated`;
                    body = `Status changed: ${fromStatus} → ${toStatus}`;
            }
            const notif = await this.notificationService.create(userId, type, title, body, {
                assignmentId: assignment.id,
                fromStatus,
                toStatus,
                kind: 'DISPATCH_STATUS',
                url,
            });
            result.push(notif);
            this.gateway.notifyUser(userId, 'notification', notif);
        }
        if (toStatus === client_1.AssignmentStatus.DISPATCHED) {
            if (assignment.providerId) {
                const providerUsers = await this.prisma.user.findMany({
                    where: {
                        providerId: assignment.providerId,
                        role: client_1.RoleType.TRANSPORT_PROVIDER,
                        isActive: true,
                    },
                    select: { id: true },
                });
                for (const user of providerUsers) {
                    const notif = await this.notificationService.create(user.id, client_1.NotificationType.ASSIGNED, `✅ ${code} — transport confirmed`, `${tour} on ${startLabel} has been dispatched. The driver and vehicle on this route are confirmed.`, {
                        assignmentId: assignment.id,
                        kind: 'DISPATCH_STATUS',
                        url: '/transport-provider/requests',
                    });
                    result.push(notif);
                    this.gateway.notifyUser(user.id, 'notification', notif);
                }
            }
            if (!options?.skipAdminNotifications) {
                await this.notifyAdminsOfDispatch(`✅ ${code} — dispatched`, `${tour || code} on ${startLabel} has been confirmed.`, { assignmentId: assignment.id });
            }
            this.gateway.notifyAll('transport:refresh', {
                assignmentId: assignment.id,
                action: 'DISPATCHED',
            });
        }
        return result;
    }
    async notifyAdminsOfDispatch(title, body, data) {
        const admins = await this.prisma.user.findMany({
            where: {
                role: { in: [client_1.RoleType.ADMIN, client_1.RoleType.OFFICE] },
                isActive: true,
            },
            select: { id: true },
        });
        for (const admin of admins) {
            const notif = await this.notificationService.create(admin.id, client_1.NotificationType.GENERAL, title, body, {
                ...data,
                kind: 'DISPATCH_SUMMARY',
                url: '/bookings?tab=assignments',
            });
            this.gateway.notifyUser(admin.id, 'notification', notif);
        }
    }
    async notifyAdminOffice(title, message, data) {
        const admins = await this.prisma.user.findMany({
            where: {
                role: { in: [client_1.RoleType.ADMIN, client_1.RoleType.OFFICE] },
                isActive: true,
            },
            select: { id: true },
        });
        for (const admin of admins) {
            const notif = await this.notificationService.create(admin.id, client_1.NotificationType.GENERAL, title, message, data);
            this.gateway.notifyUser(admin.id, 'notification', notif);
        }
    }
    async notifyGuideProviderRequested(assignment) {
        if (!assignment.guideId)
            return;
        const code = assignment.code ?? assignment.id;
        const tour = assignment.tourName ?? 'Tour';
        const notif = await this.notificationService.create(assignment.guideId, client_1.NotificationType.ASSIGNED, `✅ ${code} — dispatched to provider`, `${tour} has been dispatched to the transport provider. The driver and vehicle will be confirmed before departure.`, {
            kind: 'DISPATCH_STATUS',
            assignmentId: assignment.id,
            toStatus: client_1.AssignmentStatus.DISPATCHED,
            url: '/tour-guide/my-trips',
        });
        this.gateway.notifyUser(assignment.guideId, 'notification', notif);
    }
    async mailUsersByIds(userIds, title, message, note, reference, details = []) {
        const ids = [...new Set(userIds.filter(Boolean))];
        if (ids.length === 0)
            return;
        const users = await this.prisma.user.findMany({
            where: { id: { in: ids }, isActive: true },
            select: { email: true },
        });
        const to = users
            .map((user) => user.email)
            .filter((email) => !!email);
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
            this.logger.warn(`Dispatch e-mail to ${to.join(', ')} failed: ${error.message}`);
        }
    }
    async mailAdminOffice(title, message, reference, details = []) {
        const users = await this.prisma.user.findMany({
            where: {
                role: { in: [client_1.RoleType.ADMIN, client_1.RoleType.OFFICE] },
                isActive: true,
            },
            select: { email: true },
        });
        const to = users
            .map((user) => user.email)
            .filter((email) => !!email);
        if (to.length === 0)
            return;
        try {
            await this.mail.sendTransportAlert({
                to,
                title,
                message,
                note: transport_alert_template_1.MAIL_LOGIN_DETAIL_NOTE,
                reference,
                details,
            });
        }
        catch (error) {
            this.logger.warn(`Dispatch summary e-mail failed: ${error.message}`);
        }
    }
    async mailProviderUsers(providerId, title, message, note, reference, details = []) {
        const users = await this.prisma.user.findMany({
            where: {
                providerId,
                role: client_1.RoleType.TRANSPORT_PROVIDER,
                isActive: true,
            },
            select: { id: true },
        });
        await this.mailUsersByIds(users.map((user) => user.id), title, message, note, reference, details);
    }
    dispatchMailDetails(assignment) {
        const pickup = (0, mail_format_util_1.formatMailPickup)(assignment.pickupInfo, assignment.bookings);
        return [
            {
                label: 'Bus',
                value: assignment.code ?? assignment.id,
                highlight: true,
            },
            { label: 'Tour', value: assignment.tourName ?? 'Tour' },
            {
                label: 'Departure',
                value: (0, mail_format_util_1.formatMailDateTime)(assignment.startDate),
            },
            { label: 'Guests', value: `${assignment.totalPax ?? 0} pax` },
            { label: 'Guide', value: assignment.guide?.name ?? '-' },
            { label: 'Driver', value: assignment.driver?.name ?? '-' },
            { label: 'Vehicle', value: assignment.vehicle?.plateNumber ?? '-' },
            { label: 'Provider', value: assignment.provider?.name ?? '-' },
            ...(pickup ? [{ label: 'Pickup', value: pickup }] : []),
        ];
    }
    async sendDispatchMails(assignment, options) {
        const ref = assignment.code ?? assignment.id;
        const details = this.dispatchMailDetails(assignment);
        const providerPending = !!options?.providerPending;
        if (assignment.guideId) {
            await this.mailUsersByIds([assignment.guideId], `Trip confirmed: ${ref}`, providerPending
                ? 'Your trip has been dispatched to the transport provider. The driver and vehicle will be confirmed before departure.'
                : 'Your trip has been confirmed. Review the trip details below.', transport_alert_template_1.MAIL_LOGIN_DETAIL_NOTE, ref, details);
        }
        if (assignment.driverId) {
            await this.mailUsersByIds([assignment.driverId], `Trip confirmed: ${ref}`, 'Your trip has been confirmed. Review the trip details below.', transport_alert_template_1.MAIL_LOGIN_DETAIL_NOTE, ref, details);
        }
        if (assignment.providerId && !options?.providerRequestSent) {
            await this.mailProviderUsers(assignment.providerId, `Transport confirmed: ${ref}`, 'This transport route has been confirmed. Review the trip details below.', transport_alert_template_1.MAIL_LOGIN_CONFIRM_NOTE, ref, details);
        }
        if (options?.includeAdmin) {
            await this.mailAdminOffice(providerPending ? `Provider requested: ${ref}` : `Dispatched: ${ref}`, providerPending
                ? 'The trip below has been handed to a transport provider. It will be confirmed once the provider assigns a driver and vehicle.'
                : 'The trip below has been dispatched.', ref, details);
        }
    }
    async assignBookings(id, dto, actor) {
        const assignment = await this.findOne(id);
        this.assertDetailsUnlocked(assignment, actor);
        if (assignment.status !== client_1.AssignmentStatus.WAITING_LIST) {
            await this.assertNotSealed(assignment.startDate, 'add bookings to a bus', assignment.status);
        }
        const bookingsToAssign = await this.prisma.booking.findMany({
            where: { id: { in: dto.bookingIds } },
            select: {
                id: true,
                assignmentId: true,
                startingDate: true,
                tour: { select: { durationDays: true, name: true } },
            },
        });
        const busy = bookingsToAssign.find((b) => b.assignmentId && b.assignmentId !== id);
        if (busy) {
            throw new common_1.BadRequestException(`Booking ${busy.id} is already assigned to another assignment`);
        }
        const tourNames = [
            ...new Set(bookingsToAssign
                .map((b) => b.tour?.name)
                .filter((n) => !!n)),
        ];
        if (tourNames.length > 1) {
            throw new common_1.BadRequestException(`Cannot assign bookings with different tours to the same assignment. Tours: ${tourNames.join(', ')}`);
        }
        const uniqueStartDates = [
            ...new Set(bookingsToAssign
                .map((b) => b.startingDate?.toISOString().split('T')[0])
                .filter((d) => !!d)),
        ];
        if (uniqueStartDates.length > 1) {
            throw new common_1.BadRequestException(`Cannot assign bookings with different dates to the same assignment. Dates: ${uniqueStartDates.join(', ')}`);
        }
        const maxSeq = await this.prisma.booking.aggregate({
            where: { assignmentId: id },
            _max: { paxSequence: true },
        });
        await this.prisma.$transaction(bookingsToAssign.map((booking, i) => this.prisma.booking.update({
            where: { id: booking.id },
            data: {
                assignmentId: id,
                paxSequence: (maxSeq._max.paxSequence ?? 0) + i + 1,
                status: client_1.BookingStatus.ASSIGNED,
            },
        })));
        if (uniqueStartDates.length === 1) {
            const startDate = new Date(uniqueStartDates[0]);
            const durationDays = bookingsToAssign[0]?.tour?.durationDays ?? 1;
            const endDate = new Date(startDate);
            endDate.setDate(endDate.getDate() + durationDays - 1);
            await this.assertCrewAvailableForDates(assignment.guideId, assignment.driverId, startDate, endDate, id);
            await this.prisma.assignment.update({
                where: { id },
                data: {
                    startDate,
                    endDate,
                    durationDays,
                    tourName: tourNames[0] ?? assignment.tourName,
                },
            });
        }
        await this.refreshSummary(id);
        await this.auditService.log({
            entityType: 'Assignment',
            entityId: id,
            action: 'ASSIGN_BOOKINGS',
            afterData: { bookingIds: dto.bookingIds },
        });
        this.gateway.notifyAll('board:refresh', {
            assignmentId: id,
            action: 'assign_bookings',
        });
        await this.confirmLateBookings(dto.bookingIds);
        return this.findOne(id);
    }
    async removeBooking(id, bookingId, actor) {
        const assignment = await this.findOne(id);
        this.assertDetailsUnlocked(assignment, actor);
        if (assignment.status !== client_1.AssignmentStatus.WAITING_LIST) {
            await this.assertNotSealed(assignment.startDate, 'remove bookings from a bus', assignment.status);
        }
        const booking = await this.prisma.booking.findUnique({
            where: { id: bookingId },
        });
        if (!booking || booking.assignmentId !== id) {
            throw new common_1.NotFoundException('Booking not in this assignment');
        }
        await this.prisma.booking.update({
            where: { id: bookingId },
            data: {
                assignmentId: null,
                paxSequence: 0,
                status: client_1.BookingStatus.PENDING,
            },
        });
        await this.refreshSummary(id);
        this.gateway.notifyAll('board:refresh', {
            assignmentId: id,
            action: 'remove_booking',
        });
        return this.findOne(id);
    }
    async reorderBookings(id, bookingIds, actor) {
        const assignment = await this.findOne(id);
        this.assertDetailsUnlocked(assignment, actor);
        await this.assertNotSealed(assignment.startDate, 'reorder passengers', assignment.status);
        const result = await this.board.reorder(id, bookingIds);
        if (result.error)
            throw new common_1.BadRequestException(result.error);
        this.gateway.notifyAll('board:refresh', {
            assignmentId: id,
            action: 'reorder',
        });
        return this.findOne(id);
    }
    async moveBooking(fromAssignmentId, bookingId, toAssignmentId, actor) {
        const [fromAssignment, toAssignment] = await Promise.all([
            this.findOne(fromAssignmentId),
            this.findOne(toAssignmentId),
        ]);
        this.assertDetailsUnlocked(fromAssignment, actor);
        this.assertDetailsUnlocked(toAssignment, actor);
        if (fromAssignment.status !== client_1.AssignmentStatus.WAITING_LIST) {
            await this.assertNotSealed(fromAssignment.startDate, 'move bookings', fromAssignment.status);
            await this.assertNotSealed(toAssignment.startDate, 'move bookings', toAssignment.status);
        }
        const booking = await this.prisma.booking.findUnique({
            where: { id: bookingId },
            select: { tour: { select: { name: true } } },
        });
        if (booking?.tour?.name &&
            toAssignment?.tourName &&
            booking.tour.name !== toAssignment.tourName) {
            throw new common_1.BadRequestException(`Cannot move booking to a bus with a different tour. Booking tour: ${booking.tour.name}, Target bus tour: ${toAssignment.tourName}`);
        }
        const result = await this.board.move(fromAssignmentId, bookingId, toAssignmentId);
        if (result.error)
            throw new common_1.BadRequestException(result.error);
        const sourceStillExists = await this.prisma.assignment.findUnique({
            where: { id: fromAssignmentId },
            select: { id: true },
        });
        await this.prisma.booking.update({
            where: { id: bookingId },
            data: {
                movedFromBusId: sourceStillExists ? fromAssignmentId : null,
                movedFromBusCode: fromAssignment?.code ?? null,
            },
        });
        await this.confirmLateBookings([bookingId]);
        await this.notifyMoveBooking(fromAssignment, toAssignment, bookingId);
        this.gateway.notifyAll('board:refresh', {
            assignmentId: fromAssignmentId,
            action: 'move_out',
        });
        this.gateway.notifyAll('board:refresh', {
            assignmentId: toAssignmentId,
            action: 'move_in',
        });
        return this.findOne(toAssignmentId);
    }
    async confirmLateBookings(bookingIds) {
        if (bookingIds.length === 0)
            return;
        try {
            const bookings = await this.prisma.booking.findMany({
                where: {
                    id: { in: bookingIds },
                    lateBooking: true,
                    confirmationEmailSentAt: null,
                    OR: [
                        { payment: client_1.PaymentStatus.PAID },
                        { payLater: true },
                    ],
                },
                select: { id: true },
            });
            for (const booking of bookings) {
                void this.mail.sendBookingConfirmation(booking.id);
            }
        }
        catch (error) {
            this.logger.warn(`Could not release late-booking confirmation: ${error.message}`);
        }
    }
    async notifyMoveBooking(from, to, bookingId) {
        const booking = await this.prisma.booking.findUnique({
            where: { id: bookingId },
            select: { bookingRef: true, customerName: true },
        });
        const fromCode = from?.code ?? 'Bus A';
        const toCode = to?.code ?? 'Bus B';
        const guest = `${booking?.customerName ?? 'Passenger'}${booking?.bookingRef ? ` (${booking.bookingRef})` : ''}`;
        const title = `🔄 ${fromCode} → ${toCode} — Passenger moved`;
        const commonData = {
            kind: 'MOVE_BOOKING',
            bookingId,
            fromAssignmentId: from?.id ?? null,
            toAssignmentId: to?.id ?? null,
            fromCode,
            toCode,
        };
        const recipients = [];
        const addUsers = (ids, side, role) => {
            for (const id of ids) {
                if (!id)
                    continue;
                if (!recipients.some((r) => r.id === id)) {
                    recipients.push({ id, side, role });
                }
            }
        };
        addUsers([from?.guideId], 'from', 'guide');
        addUsers([from?.driverId], 'from', 'driver');
        addUsers([to?.guideId], 'to', 'guide');
        addUsers([to?.driverId], 'to', 'driver');
        const providerIds = new Set([from?.providerId, to?.providerId].filter(Boolean));
        if (providerIds.size > 0) {
            const providerUsers = await this.prisma.user.findMany({
                where: {
                    role: client_1.RoleType.TRANSPORT_PROVIDER,
                    providerId: { in: [...providerIds] },
                    isActive: true,
                },
                select: { id: true, providerId: true },
            });
            for (const user of providerUsers) {
                addUsers([user.id], user.providerId === from?.providerId ? 'from' : 'to', 'provider');
            }
        }
        if (from?.status === client_1.AssignmentStatus.WAITING_LIST) {
            await this.notifyAdminOffice(`🔄 Late booking placed — ${fromCode} → ${toCode}`, `Booking ${guest} was placed from ${fromCode} into ${toCode}. Check the passenger list before departure.`, { ...commonData, kind: 'LATE_BOOKING_PLACED', url: '/bookings?tab=assignments' });
        }
        for (const r of recipients) {
            const url = r.role === 'guide'
                ? '/tour-guide/my-trips'
                : r.role === 'driver'
                    ? '/driver/my-trips'
                    : '/transport-provider/requests';
            const body = r.side === 'from'
                ? `Booking ${guest} was moved out of bus ${fromCode} into bus ${toCode}.`
                : `Booking ${guest} was placed into your bus ${toCode} from ${fromCode}. Check the passenger list before departure.`;
            try {
                const notif = await this.notificationService.create(r.id, client_1.NotificationType.TRANSFERRED, title, body, { ...commonData, url });
                this.gateway.notifyUser(r.id, 'notification', notif);
            }
            catch (error) {
                this.logger.warn(`Could not notify passenger move for user ${r.id}: ${error.message}`);
            }
        }
    }
    async refreshSummary(assignmentId) {
        const bookings = await this.prisma.booking.findMany({
            where: { assignmentId },
            include: {
                tour: { select: { durationDays: true, type: true, name: true } },
            },
        });
        for (const b of bookings) {
            if (b.latitude != null && b.longitude != null)
                continue;
            const key = b.hotelName ?? b.address;
            if (!key)
                continue;
            const match = await this.prisma.coordinate.findFirst({
                where: {
                    OR: [
                        { hotelName: { equals: key, mode: 'insensitive' } },
                        { address: { equals: key, mode: 'insensitive' } },
                    ],
                },
            });
            if (!match)
                continue;
            await this.prisma.booking.update({
                where: { id: b.id },
                data: {
                    latitude: match.latitude,
                    longitude: match.longitude,
                    address: b.address ?? match.address,
                },
            });
            b.latitude = match.latitude;
            b.longitude = match.longitude;
        }
        const first = bookings[0];
        const tourName = bookings.find((b) => b.tour?.name)?.tour?.name ??
            bookings.find((b) => b.tourName)?.tourName ??
            first?.tour?.name ??
            undefined;
        const tourType = bookings.find((b) => b.tourType)?.tourType ??
            first?.tour?.type ??
            undefined;
        const durationDays = first?.tour?.durationDays ?? 1;
        const totalPax = bookings.reduce((sum, b) => sum + (b.totalPax ?? 0), 0);
        if (bookings.length === 0) {
            await this.board.cleanupAssignmentIfEmpty(assignmentId);
            return;
        }
        const activeBookings = bookings.filter((b) => b.status !== client_1.BookingStatus.CANCELED);
        if (activeBookings.length === 0 && bookings.length > 0) {
            await this.prisma.assignment.update({
                where: { id: assignmentId },
                data: { status: client_1.AssignmentStatus.CANCELED },
            });
            this.gateway.notifyAll('board:refresh', {
                assignmentId,
                action: 'auto_cancel',
            });
            return;
        }
        const geo = bookings.filter((b) => b.latitude != null && b.longitude != null);
        const latitude = geo.length > 0
            ? geo.reduce((s, b) => s + b.latitude, 0) / geo.length
            : null;
        const longitude = geo.length > 0
            ? geo.reduce((s, b) => s + b.longitude, 0) / geo.length
            : null;
        await this.prisma.assignment.update({
            where: { id: assignmentId },
            data: { tourName, tourType, durationDays, totalPax, latitude, longitude },
        });
    }
    async syncDatesFromBookings(assignmentId, actor) {
        const assignment = await this.findOne(assignmentId);
        this.assertDetailsUnlocked(assignment, actor);
        if (assignment.status !== client_1.AssignmentStatus.WAITING_LIST) {
            await this.assertNotSealed(assignment.startDate, 'change the trip dates', assignment.status);
        }
        const bookings = await this.prisma.booking.findMany({
            where: { assignmentId },
            select: { startingDate: true },
        });
        if (bookings.length === 0) {
            throw new common_1.BadRequestException('Assignment has no bookings to sync dates from');
        }
        const hasDate = bookings.some((b) => b.startingDate);
        if (!hasDate) {
            throw new common_1.BadRequestException('No bookings with valid startingDate');
        }
        await this.board.syncDatesFromBookings(assignmentId);
        return this.findOne(assignmentId);
    }
    async confirmPartnerHandoff(id, dto, actor) {
        if (actor.role !== client_1.RoleType.ADMIN && actor.role !== client_1.RoleType.OFFICE) {
            throw new common_1.ForbiddenException('Only management (ADMIN/OFFICE) can hand a trip to a partner agency');
        }
        const assignment = await this.findOne(id);
        if (assignment.status === client_1.AssignmentStatus.COMPLETED) {
            throw new common_1.BadRequestException('Tour already completed');
        }
        if (assignment.status === client_1.AssignmentStatus.CANCELED) {
            throw new common_1.BadRequestException('Canceled assignment cannot be outsourced');
        }
        if (assignment.status === client_1.AssignmentStatus.DISPATCHED ||
            assignment.status === client_1.AssignmentStatus.VERIFYING) {
            throw new common_1.ConflictException('A dispatched or submitted trip cannot be handed to a partner. Return/reopen it first.');
        }
        if (assignment.tourReport?.moneyVerifiedAt) {
            throw new common_1.ConflictException('Money is already locked for this trip');
        }
        const amount = Number(dto.amount);
        if (!Number.isFinite(amount) || amount <= 0) {
            throw new common_1.BadRequestException('Partner amount must be greater than 0');
        }
        const partner = await this.prisma.partnerAgency.findUnique({
            where: { id: dto.partnerId },
        });
        if (!partner)
            throw new common_1.NotFoundException('Partner agency not found');
        if (!partner.isActive) {
            throw new common_1.BadRequestException('Partner agency is inactive');
        }
        const now = (0, system_clock_util_1.systemNow)();
        const currency = (dto.currency ?? 'VND').trim().toUpperCase() || 'VND';
        await this.prisma.$transaction(async (tx) => {
            await tx.assignment.update({
                where: { id },
                data: {
                    executionMode: client_1.AssignmentExecutionMode.OUTSOURCED_PARTNER,
                    partnerId: partner.id,
                    partnerStatus: client_1.PartnerHandoffStatus.HANDED_OFF,
                    partnerContractRef: dto.contractRef?.trim() || null,
                    partnerAmount: new client_1.Prisma.Decimal(amount),
                    partnerCurrency: currency,
                    partnerMoneyFlow: dto.moneyFlow,
                    partnerConfirmedById: actor.id,
                    partnerConfirmedByName: actor.name ?? actor.email ?? null,
                    partnerConfirmedAt: now,
                    partnerReturnedAt: null,
                    partnerReturnNote: null,
                    guideId: null,
                    driverId: null,
                    vehicleId: null,
                    providerId: null,
                    reportVerifierId: null,
                    status: client_1.AssignmentStatus.VERIFYING,
                },
            });
            await tx.tourReport.upsert({
                where: { assignmentId: id },
                update: {
                    submittedById: actor.id,
                    submittedByName: actor.name ?? actor.email ?? null,
                    submittedAt: now,
                    notes: dto.note?.trim() || null,
                    status: 'SUBMITTED',
                    sourceType: client_1.TourReportSource.OUTSOURCED_PARTNER,
                    verifiedById: null,
                    verifiedByName: null,
                    verifiedAt: null,
                    verificationNotes: null,
                    settlementFlow: null,
                    netAmount: null,
                    moneyVerifiedById: null,
                    moneyVerifiedByName: null,
                    moneyVerifiedAt: null,
                    moneyVerificationNote: null,
                    moneyPayableToId: null,
                    moneyPayeeType: client_1.MoneyPayeeType.PARTNER,
                    moneyPartnerId: partner.id,
                    moneyRejectedAt: null,
                    moneyRejectedById: null,
                    moneyRejectedByName: null,
                    moneyRejectionReason: null,
                    finalizedById: null,
                    finalizedByName: null,
                    finalizedAt: null,
                },
                create: {
                    assignmentId: id,
                    submittedById: actor.id,
                    submittedByName: actor.name ?? actor.email ?? null,
                    submittedAt: now,
                    notes: dto.note?.trim() || null,
                    status: 'SUBMITTED',
                    sourceType: client_1.TourReportSource.OUTSOURCED_PARTNER,
                    moneyPayeeType: client_1.MoneyPayeeType.PARTNER,
                    moneyPartnerId: partner.id,
                },
            });
        });
        await this.auditService.log({
            entityType: 'Assignment',
            entityId: id,
            action: 'PARTNER_HANDOFF',
            afterData: {
                partnerId: partner.id,
                partnerName: partner.name,
                amount,
                currency,
                moneyFlow: dto.moneyFlow,
                contractRef: dto.contractRef ?? null,
            },
            changedBy: actor.id,
        });
        this.gateway.notifyAll('board:refresh', {
            assignmentId: id,
            action: 'partner_handoff',
        });
        return this.findOne(id);
    }
    async returnPartnerHandoff(id, dto, actor) {
        if (actor.role !== client_1.RoleType.ADMIN && actor.role !== client_1.RoleType.OFFICE) {
            throw new common_1.ForbiddenException('Only management (ADMIN/OFFICE) can return a partner trip');
        }
        const reason = dto.reason?.trim();
        if (!reason || reason.length < 5) {
            throw new common_1.BadRequestException('A return reason is required');
        }
        const assignment = await this.findOne(id);
        if (assignment.partnerStatus !== client_1.PartnerHandoffStatus.HANDED_OFF) {
            throw new common_1.BadRequestException('This trip is not handed off to a partner');
        }
        if (assignment.tourReport?.moneyVerifiedAt) {
            throw new common_1.ConflictException('Money is already locked — the partner trip cannot be returned');
        }
        const booking = await this.prisma.booking.findFirst({
            where: { assignmentId: id },
            select: { tour: { select: { requiresGuide: true } } },
        });
        const nextMode = booking?.tour?.requiresGuide === false
            ? client_1.AssignmentExecutionMode.COMPANY_DRIVER_ONLY
            : client_1.AssignmentExecutionMode.COMPANY_GUIDED;
        await this.prisma.$transaction(async (tx) => {
            await tx.tourReport.deleteMany({ where: { assignmentId: id } });
            await tx.assignment.update({
                where: { id },
                data: {
                    executionMode: nextMode,
                    partnerStatus: client_1.PartnerHandoffStatus.RETURNED,
                    partnerReturnedAt: (0, system_clock_util_1.systemNow)(),
                    partnerReturnNote: reason,
                    status: client_1.AssignmentStatus.PENDING,
                    guideId: null,
                    driverId: null,
                },
            });
        });
        await this.auditService.log({
            entityType: 'Assignment',
            entityId: id,
            action: 'PARTNER_RETURN',
            afterData: {
                reason,
                partnerId: assignment.partnerId,
                partnerName: assignment.partner?.name ?? null,
            },
            changedBy: actor.id,
        });
        this.gateway.notifyAll('board:refresh', {
            assignmentId: id,
            action: 'partner_return',
        });
        return this.findOne(id);
    }
    async submitTourReport(id, dto, actor) {
        const assignment = await this.findOne(id);
        if (this.isOutsourced(assignment)) {
            throw new common_1.BadRequestException('This trip is handled by a partner agency — use the partner handoff accounting flow.');
        }
        if (assignment.status === client_1.AssignmentStatus.COMPLETED) {
            throw new common_1.BadRequestException('Tour already completed');
        }
        if (assignment.status === client_1.AssignmentStatus.CANCELED) {
            throw new common_1.BadRequestException('Canceled assignment cannot submit a report');
        }
        this.assertGuideConfirmedForReport(assignment);
        if (actor.role !== client_1.RoleType.ADMIN &&
            actor.role !== client_1.RoleType.OFFICE &&
            assignment.guideId !== actor.id) {
            throw new common_1.BadRequestException('Only the assigned tour guide or office staff can submit the tour report');
        }
        if (actor.role !== client_1.RoleType.ADMIN && actor.role !== client_1.RoleType.OFFICE) {
            const tourStart = this.dispatchPolicy.dayRange(assignment.startDate).start;
            if ((0, system_clock_util_1.systemNowMs)() < tourStart.getTime()) {
                throw new common_1.BadRequestException('This tour has not started yet. Submit the report after the tour begins.');
            }
        }
        const latest = await this.prisma.tourReport.findUnique({
            where: { assignmentId: id },
        });
        const entryCount = await this.prisma.settlement.count({
            where: { assignmentId: id },
        });
        if (entryCount === 0 && !assignment.groupRef) {
            throw new common_1.BadRequestException('Add at least one Collect/Expense entry before submitting the report to Accounting.');
        }
        const report = await this.prisma.tourReport.upsert({
            where: { assignmentId: id },
            update: {
                submittedById: actor.id,
                submittedByName: actor.name,
                submittedAt: (0, system_clock_util_1.systemNow)(),
                actualPax: dto.actualPax,
                pickupNotes: dto.pickupNotes,
                distanceKm: dto.distanceKm,
                fuelCost: dto.fuelCost,
                tollParking: dto.tollParking,
                notes: dto.notes,
                status: 'SUBMITTED',
                sourceType: assignment.executionMode ===
                    client_1.AssignmentExecutionMode.COMPANY_DRIVER_ONLY
                    ? client_1.TourReportSource.DRIVER_ONLY_DIRECT
                    : client_1.TourReportSource.GUIDE_REPORT,
                evidenceImages: (dto.evidenceImages ??
                    (Array.isArray(latest?.evidenceImages)
                        ? latest.evidenceImages
                        : [])),
                verifiedById: null,
                verifiedByName: null,
                verifiedAt: null,
                verificationNotes: null,
                moneyRejectedAt: null,
                moneyRejectedById: null,
                moneyRejectedByName: null,
                moneyRejectionReason: null,
            },
            create: {
                assignmentId: id,
                submittedById: actor.id,
                submittedByName: actor.name,
                actualPax: dto.actualPax,
                pickupNotes: dto.pickupNotes,
                distanceKm: dto.distanceKm,
                fuelCost: dto.fuelCost,
                tollParking: dto.tollParking,
                notes: dto.notes,
                status: 'SUBMITTED',
                sourceType: assignment.executionMode ===
                    client_1.AssignmentExecutionMode.COMPANY_DRIVER_ONLY
                    ? client_1.TourReportSource.DRIVER_ONLY_DIRECT
                    : client_1.TourReportSource.GUIDE_REPORT,
                evidenceImages: (dto.evidenceImages ?? []),
            },
        });
        if (assignment.status === client_1.AssignmentStatus.DISPATCHED ||
            (assignment.executionMode ===
                client_1.AssignmentExecutionMode.COMPANY_DRIVER_ONLY &&
                (assignment.status === client_1.AssignmentStatus.PENDING ||
                    assignment.status === client_1.AssignmentStatus.DRAFT_ASSIGNED ||
                    assignment.status === client_1.AssignmentStatus.TRANSFERRED))) {
            await this.prisma.assignment.update({
                where: { id },
                data: { status: client_1.AssignmentStatus.VERIFYING },
            });
        }
        await this.auditService.log({
            entityType: 'Assignment',
            entityId: id,
            action: 'SUBMIT_TOUR_REPORT',
            afterData: { reportId: report.id, submittedByName: actor.name },
            changedBy: actor.id,
        });
        return report;
    }
    async uploadReportImage(id, file, actor) {
        if (!file?.buffer) {
            throw new common_1.BadRequestException('No file uploaded');
        }
        const assignment = await this.findOne(id);
        if (assignment.status === client_1.AssignmentStatus.COMPLETED) {
            throw new common_1.BadRequestException('Tour already completed');
        }
        if (assignment.status === client_1.AssignmentStatus.CANCELED) {
            throw new common_1.BadRequestException('Canceled assignment cannot upload evidence');
        }
        if (actor.role !== client_1.RoleType.ADMIN &&
            actor.role !== client_1.RoleType.OFFICE &&
            assignment.guideId !== actor.id) {
            throw new common_1.BadRequestException('Only the assigned tour guide or office staff can upload evidence');
        }
        const owner = assignment.guide ??
            assignment.driver ?? { id: actor.id, email: null, name: null };
        const ownerDir = (0, storage_key_util_1.userStorageDir)(owner.id, owner.email, owner.name);
        const ext = (file.originalname.split('.').pop() || '').toLowerCase();
        const safeName = (file.originalname.split('/').pop() || 'file').replace(/[^\w.\- ]/g, '_');
        const storageKey = (0, storage_key_util_1.pendingEvidenceKey)(ownerDir, assignment.id, file.originalname);
        const { url } = await this.storage.save(storageKey, file.buffer, {
            contentType: file.mimetype || undefined,
        });
        const entry = {
            name: safeName,
            url,
            ext,
            mimeType: file.mimetype || null,
            size: file.size ?? file.buffer.length,
            storageKey,
            uploadedAt: (0, system_clock_util_1.systemNow)().toISOString(),
            uploadedByName: actor.name ?? actor.email ?? null,
        };
        await this.auditService.log({
            entityType: 'Assignment',
            entityId: id,
            action: 'UPLOAD_TOUR_REPORT_IMAGE',
            afterData: { url },
            changedBy: actor.id,
        });
        return entry;
    }
    async verifyTourReport(id, dto, actor) {
        if (actor.role !== client_1.RoleType.ADMIN && actor.role !== client_1.RoleType.OFFICE) {
            throw new common_1.BadRequestException('Only management (ADMIN/OFFICE) can verify tour reports');
        }
        const assignment = await this.findOne(id);
        const report = await this.prisma.tourReport.findUnique({
            where: { assignmentId: id },
        });
        if (!report) {
            throw new common_1.NotFoundException('No tour report submitted for this assignment');
        }
        if (report.status === 'VERIFIED') {
            throw new common_1.BadRequestException('Tour report already verified');
        }
        const updated = await this.prisma.tourReport.update({
            where: { id: report.id },
            data: {
                status: dto.status,
                verifiedById: actor.id,
                verifiedByName: actor.name,
                verifiedAt: (0, system_clock_util_1.systemNow)(),
                verificationNotes: dto.verificationNotes,
            },
        });
        if (dto.status === 'VERIFIED' && report.moneyVerifiedAt) {
            await this.prisma.$transaction([
                this.prisma.assignment.update({
                    where: { id },
                    data: { status: client_1.AssignmentStatus.COMPLETED },
                }),
                this.prisma.tourReport.update({
                    where: { id: report.id },
                    data: {
                        finalizedById: actor.id,
                        finalizedByName: actor.name,
                        finalizedAt: (0, system_clock_util_1.systemNow)(),
                    },
                }),
            ]);
        }
        else if (dto.status === 'VERIFIED' &&
            !report.moneyVerifiedAt &&
            !report.moneyRejectedAt &&
            !this.isOutsourced(assignment) &&
            this.canVerifyMoney(actor)) {
            const lines = await this.prisma.settlement.findMany({
                where: { assignmentId: id },
                include: { category: { select: { flowType: true } } },
            });
            let collected = 0;
            let paid = 0;
            for (const r of lines) {
                const amount = Number(r.amount);
                if (r.category?.flowType === client_1.FeeFlowType.COLLECT_MONEY)
                    collected += amount;
                else
                    paid += amount;
            }
            const round2 = (v) => Math.round(v * 100) / 100;
            const payee = this.resolveReportPayee(assignment);
            if (lines.length > 0 && payee.userId) {
                const net = round2(collected - paid);
                const flow = collected >= paid ? client_1.FeeFlowType.COLLECT_MONEY : client_1.FeeFlowType.PAY_MONEY;
                const now = (0, system_clock_util_1.systemNow)();
                await this.prisma.$transaction([
                    this.prisma.tourReport.update({
                        where: { id: report.id },
                        data: {
                            settlementFlow: flow,
                            netAmount: new client_1.Prisma.Decimal(net),
                            moneyPayableToId: payee.userId,
                            moneyPayeeType: payee.payeeType,
                            moneyPartnerId: null,
                            moneyVerifiedById: actor.id,
                            moneyVerifiedByName: actor.name ?? null,
                            moneyVerifiedAt: now,
                            moneyVerificationNote: dto.verificationNotes ?? null,
                            moneyRejectedAt: null,
                            moneyRejectedById: null,
                            moneyRejectedByName: null,
                            moneyRejectionReason: null,
                            finalizedById: actor.id,
                            finalizedByName: actor.name,
                            finalizedAt: now,
                        },
                    }),
                    this.prisma.assignment.update({
                        where: { id },
                        data: {
                            status: client_1.AssignmentStatus.COMPLETED,
                            reportVerifierId: actor.id,
                        },
                    }),
                ]);
                await this.auditService.log({
                    entityType: 'TourReport',
                    entityId: report.id,
                    action: 'VERIFY_MONEY',
                    afterData: {
                        netAmount: net,
                        flow,
                        payableToId: payee.userId,
                        payeeType: payee.payeeType,
                        fromBoardVerify: true,
                    },
                    changedBy: actor.id,
                });
                const payeeName = assignment.guide?.name ?? assignment.driver?.name ?? payee.userId;
                if (report.submittedById) {
                    const notif = await this.notificationService.create(report.submittedById, client_1.NotificationType.MONEY_VERIFIED, `✅ Money sheet "${assignment.code}" has been confirmed`, `Accounting has checked the money for trip ${assignment.tourName ?? ''} and locked the money for ${payeeName}.`, { assignmentId: id });
                    this.gateway.notifyUser(report.submittedById, 'notification', notif);
                }
            }
        }
        if (dto.status === 'REJECTED') {
            await this.prisma.assignment.update({
                where: { id },
                data: { reportVerifierId: null },
            });
        }
        if (dto.status === 'VERIFIED') {
            await this.drive.publishTourReportEvidence(id).catch((error) => {
                this.logger.warn(`Could not publish evidence for assignment ${id}: ${error.message}`);
            });
        }
        {
            const isVerified = dto.status === 'VERIFIED';
            const notifType = isVerified
                ? client_1.NotificationType.REPORT_VERIFIED
                : client_1.NotificationType.REPORT_REJECTED;
            const title = isVerified
                ? `✅ Report "${assignment.code}" has been confirmed`
                : `❌ Report "${assignment.code}" was rejected`;
            const body = isVerified
                ? `Tour report ${assignment.tourName ?? ''} has been confirmed.`
                : `Tour report ${assignment.tourName ?? ''} was rejected. ${dto.verificationNotes ?? ''}`;
            const ids = new Set();
            if (assignment.guideId)
                ids.add(assignment.guideId);
            if (assignment.driverId)
                ids.add(assignment.driverId);
            if (assignment.providerId) {
                const providerUsers = await this.prisma.user.findMany({
                    where: { role: client_1.RoleType.TRANSPORT_PROVIDER, providerId: assignment.providerId, isActive: true },
                    select: { id: true },
                });
                for (const u of providerUsers)
                    ids.add(u.id);
            }
            for (const userId of ids) {
                try {
                    const notif = await this.notificationService.create(userId, notifType, title, body, {
                        assignmentId: id,
                        reportStatus: dto.status,
                    });
                    this.gateway.notifyUser(userId, 'notification', notif);
                }
                catch {
                }
            }
        }
        await this.auditService.log({
            entityType: 'Assignment',
            entityId: id,
            action: `VERIFY_TOUR_REPORT:${dto.status}`,
            beforeData: { reportStatus: report.status },
            afterData: { reportId: updated.id, verifiedByName: actor.name },
            changedBy: actor.id,
        });
        this.gateway.notifyAll('board:refresh', {
            assignmentId: id,
            action: `verify_report_${dto.status}`,
        });
        return this.findOne(id);
    }
    async finalize(id, dto, actor) {
        const assignment = await this.findOne(id);
        if (assignment.status === client_1.AssignmentStatus.COMPLETED) {
            throw new common_1.BadRequestException('Tour already completed');
        }
        if (assignment.status === client_1.AssignmentStatus.CANCELED) {
            throw new common_1.BadRequestException('Canceled assignment cannot be closed');
        }
        this.assertGuideConfirmedForReport(assignment);
        const report = await this.prisma.tourReport.findUnique({
            where: { assignmentId: id },
        });
        if (!report) {
            throw new common_1.BadRequestException('No tour report submitted for this assignment');
        }
        if (report.status !== 'VERIFIED') {
            throw new common_1.BadRequestException('Tour report must be verified by accounting before completing');
        }
        if (!report.moneyVerifiedAt) {
            throw new common_1.BadRequestException('Tour money must be verified and locked by accounting before completing');
        }
        await this.prisma.$transaction(async (tx) => {
            await tx.assignment.update({
                where: { id },
                data: { status: client_1.AssignmentStatus.COMPLETED },
            });
            const existingReport = await tx.tourReport.findUnique({
                where: { assignmentId: id },
                select: { evidenceImages: true },
            });
            const prevEvidence = Array.isArray(existingReport?.evidenceImages)
                ? existingReport.evidenceImages
                : [];
            const mergedEvidence = [...prevEvidence, ...(dto.evidenceImages ?? [])];
            const data = {
                evidenceImages: mergedEvidence,
                finalizedById: actor.id,
                finalizedByName: actor.name,
                finalizedAt: (0, system_clock_util_1.systemNow)(),
            };
            await tx.tourReport.update({
                where: { assignmentId: id },
                data,
            });
        });
        await this.drive.publishTourReportEvidence(id).catch((error) => {
            this.logger.warn(`Could not publish evidence for assignment ${id}: ${error.message}`);
        });
        if (assignment.guideId) {
            const notif = await this.notificationService.create(assignment.guideId, client_1.NotificationType.REPORT_VERIFIED, `✅ Trip "${assignment.code ?? 'Bus'}" is completed`, `${assignment.tourName ?? 'Tour'} — closed by: ${actor.name ?? '—'}`, { assignmentId: id });
            this.gateway.notifyUser(assignment.guideId, 'notification', notif);
        }
        await this.auditService.log({
            entityType: 'Assignment',
            entityId: id,
            action: 'FINALIZE',
            afterData: {
                evidenceCount: dto.evidenceImages?.length ?? 0,
                finalizedByName: actor.name,
            },
            changedBy: actor.id,
        });
        return this.findOne(id);
    }
    async findMyAssignments(actor) {
        const cutoff = (0, system_clock_util_1.systemNow)();
        cutoff.setMonth(cutoff.getMonth() - 3);
        cutoff.setHours(0, 0, 0, 0);
        const where = {
            status: {
                notIn: [client_1.AssignmentStatus.CANCELED, client_1.AssignmentStatus.WAITING_LIST],
            },
            endDate: { gte: cutoff },
        };
        if (actor.role === client_1.RoleType.TRANSPORT_PROVIDER) {
            where.providerId = actor.providerId;
        }
        else {
            where.OR = [{ driverId: actor.id }, { guideId: actor.id }];
        }
        const items = await this.prisma.assignment.findMany({
            where,
            include: {
                bookings: { orderBy: { paxSequence: 'asc' } },
                vehicle: true,
                provider: true,
                driver: { select: { id: true, name: true, email: true } },
                guide: {
                    select: {
                        id: true,
                        name: true,
                        email: true,
                        guideProfile: { select: { type: true } },
                    },
                },
                tourReport: true,
            },
            orderBy: [{ startDate: 'asc' }],
            take: 100,
        });
        const tourIds = [
            ...new Set(items
                .map((a) => a.bookings?.[0]?.tourId)
                .filter((id) => !!id)),
        ];
        const tours = tourIds.length > 0
            ? await this.prisma.tour.findMany({
                where: { id: { in: tourIds } },
                select: {
                    id: true,
                    itineraries: {
                        orderBy: [
                            { dayNumber: 'asc' },
                            { orderIndex: 'asc' },
                        ],
                    },
                },
            })
            : [];
        const tourMap = new Map(tours.map((t) => [t.id, t.itineraries]));
        const enriched = items.map((a) => {
            const firstBooking = a.bookings?.[0];
            const itinerary = firstBooking?.tourId
                ? (tourMap.get(firstBooking.tourId) ?? [])
                : [];
            return this.decorateBoardCard({ ...a, itinerary });
        });
        return enriched;
    }
    async findMyCalendar(actor, year, month) {
        const now = (0, system_clock_util_1.systemNow)();
        const y = year ?? now.getFullYear();
        const m = month ?? now.getMonth() + 1;
        const start = new Date(y, m - 1, 1);
        const end = new Date(y, m, 0, 23, 59, 59, 999);
        const where = {
            status: { not: client_1.AssignmentStatus.CANCELED },
            startDate: { lte: end },
            endDate: { gte: start },
        };
        if (actor.role === client_1.RoleType.TRANSPORT_PROVIDER) {
            where.providerId = actor.providerId;
        }
        else {
            where.OR = [{ driverId: actor.id }, { guideId: actor.id }];
        }
        const items = await this.prisma.assignment.findMany({
            where,
            include: {
                vehicle: { select: { plateNumber: true } },
                driver: { select: { id: true, name: true } },
                guide: { select: { id: true, name: true } },
            },
            orderBy: { startDate: 'asc' },
        });
        const leaves = await this.prisma.userLeave.findMany({
            where: {
                userId: actor.id,
                status: { in: [client_1.LeaveStatus.PENDING, client_1.LeaveStatus.APPROVED] },
                startDate: { lte: end },
                endDate: { gte: start },
            },
            select: {
                id: true,
                startDate: true,
                endDate: true,
                status: true,
                reason: true,
            },
            orderBy: { startDate: 'asc' },
        });
        return {
            assignments: items.map((a) => {
                const tourName = a.tourName ?? a.code ?? 'Tour';
                return {
                    id: a.id,
                    code: a.code,
                    tourName,
                    status: a.status,
                    startDate: a.startDate,
                    endDate: a.endDate,
                    tourType: a.tourType,
                    durationDays: a.durationDays,
                    vehiclePlate: a.vehicle?.plateNumber ?? null,
                    isDriver: a.driverId === actor.id,
                    isGuide: a.guideId === actor.id,
                };
            }),
            leaves: leaves.map((l) => ({
                id: l.id,
                startDate: l.startDate,
                endDate: l.endDate,
                status: l.status,
                reason: l.reason,
            })),
        };
    }
    async findMyFleet(actor, startDate, endDate) {
        if (!actor.providerId) {
            return { providerId: null, items: [] };
        }
        const where = {
            providerId: actor.providerId,
            status: { not: client_1.AssignmentStatus.CANCELED },
        };
        if (startDate)
            where.startDate = { gte: new Date(startDate) };
        if (endDate)
            where.endDate = { lte: new Date(endDate + 'T23:59:59.999') };
        const items = await this.prisma.assignment.findMany({
            where,
            include: {
                vehicle: {
                    select: { id: true, plateNumber: true, capacity: true, brand: true },
                },
                driver: { select: { id: true, name: true, email: true } },
                provider: { select: { id: true, name: true } },
                tourReport: { select: { id: true, status: true } },
            },
            orderBy: { startDate: 'asc' },
        });
        return {
            providerId: actor.providerId,
            items: items.map((a) => ({
                id: a.id,
                code: a.code,
                tourName: a.tourName,
                status: a.status,
                startDate: a.startDate,
                endDate: a.endDate,
                totalPax: a.totalPax,
                tourType: a.tourType,
                vehicle: a.vehicle,
                driver: a.driver,
                tourReport: a.tourReport,
            })),
        };
    }
    async remove(id) {
        const assignment = await this.prisma.assignment.findUnique({
            where: { id },
            select: {
                id: true,
                code: true,
                status: true,
                startDate: true,
                tourReport: { select: { moneyVerifiedAt: true } },
            },
        });
        if (!assignment)
            throw new common_1.NotFoundException('Assignment not found');
        if (assignment.status !== client_1.AssignmentStatus.WAITING_LIST) {
            await this.assertNotSealed(assignment.startDate, 'delete a bus', assignment.status);
        }
        const [paymentLines, partnerPayment] = await Promise.all([
            this.prisma.paymentPeriodLine.count({ where: { assignmentId: id } }),
            this.prisma.partnerPayment.findUnique({
                where: { assignmentId: id },
                select: { id: true },
            }),
        ]);
        const hasMoneyHistory = !!assignment.tourReport?.moneyVerifiedAt ||
            paymentLines > 0 ||
            !!partnerPayment;
        const lockedStatus = assignment.status === client_1.AssignmentStatus.DISPATCHED ||
            assignment.status === client_1.AssignmentStatus.VERIFYING ||
            assignment.status === client_1.AssignmentStatus.COMPLETED;
        if (hasMoneyHistory || lockedStatus) {
            throw new common_1.ConflictException(`"${assignment.code ?? 'Trip'}" cannot be deleted because it has a trip report, locked/exported money or settlement history. Cancel it instead so the audit trail is kept.`);
        }
        await this.prisma.booking.updateMany({
            where: { assignmentId: id },
            data: {
                assignmentId: null,
                paxSequence: 0,
                status: client_1.BookingStatus.PENDING,
            },
        });
        await this.prisma.assignment.delete({ where: { id } });
        await this.auditService.log({
            entityType: 'Assignment',
            entityId: id,
            action: 'DELETE',
        });
        return { message: 'Assignment deleted' };
    }
};
exports.AssignmentsService = AssignmentsService;
exports.AssignmentsService = AssignmentsService = AssignmentsService_1 = __decorate([
    (0, common_1.Injectable)(),
    __param(5, (0, common_1.Inject)(storage_1.STORAGE)),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService,
        assignment_board_service_1.AssignmentBoardService,
        notification_service_1.NotificationService,
        notifications_gateway_1.NotificationsGateway, Object, drive_service_1.DriveService,
        mail_service_1.MailService,
        dispatch_policy_service_1.DispatchPolicyService,
        guide_confirmation_service_1.GuideConfirmationService,
        transport_requests_service_1.TransportRequestsService])
], AssignmentsService);
//# sourceMappingURL=assignments.service.js.map