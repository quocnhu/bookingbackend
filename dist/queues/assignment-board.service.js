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
var AssignmentBoardService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.AssignmentBoardService = void 0;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../prisma/prisma.service");
const audit_service_1 = require("../audit/audit.service");
const distance_1 = require("../geo/distance");
const dispatch_policy_service_1 = require("../dispatch-policy/dispatch-policy.service");
const crew_availability_util_1 = require("../common/utils/crew-availability.util");
const BUS_MAX_PAX = 12;
let AssignmentBoardService = AssignmentBoardService_1 = class AssignmentBoardService {
    prisma;
    auditService;
    dispatchPolicy;
    logger = new common_1.Logger(AssignmentBoardService_1.name);
    constructor(prisma, auditService, dispatchPolicy) {
        this.prisma = prisma;
        this.auditService = auditService;
        this.dispatchPolicy = dispatchPolicy;
    }
    async unassign(bookingId) {
        const booking = await this.prisma.booking.findUnique({
            where: { id: bookingId },
        });
        if (!booking || !booking.assignmentId)
            return { skipped: true };
        const assignmentId = booking.assignmentId;
        await this.prisma.booking.update({
            where: { id: bookingId },
            data: { assignmentId: null, paxSequence: 0 },
        });
        await this.resequence(assignmentId);
        await this.refreshSummary(assignmentId);
        await this.geoSort(assignmentId);
        return { unassigned: true, assignmentId };
    }
    async cleanupAssignmentIfEmpty(assignmentId) {
        const [assignment, bookings] = await Promise.all([
            this.prisma.assignment.findUnique({
                where: { id: assignmentId },
                select: { id: true, status: true, code: true },
            }),
            this.prisma.booking.count({ where: { assignmentId } }),
        ]);
        if (!assignment || bookings > 0)
            return false;
        if (assignment.status !== client_1.AssignmentStatus.WAITING_LIST &&
            assignment.status !== client_1.AssignmentStatus.DRAFT_ASSIGNED &&
            assignment.status !== client_1.AssignmentStatus.PENDING &&
            assignment.status !== client_1.AssignmentStatus.TRANSFERRED) {
            return false;
        }
        await this.prisma.assignment.delete({ where: { id: assignmentId } });
        await this.auditService.log({
            entityType: 'Assignment',
            entityId: assignmentId,
            action: 'DELETE_EMPTY_ASSIGNMENT',
            afterData: { code: assignment.code },
        });
        return true;
    }
    async reorder(assignmentId, bookingIds) {
        const assignment = await this.prisma.assignment.findUnique({
            where: { id: assignmentId },
            include: { bookings: { select: { id: true } } },
        });
        if (!assignment)
            return { error: 'ASSIGNMENT_NOT_FOUND' };
        const owned = new Set(assignment.bookings.map((b) => b.id));
        if (bookingIds.some((id) => !owned.has(id))) {
            return { error: 'BOOKING_NOT_IN_ASSIGNMENT' };
        }
        await this.prisma.$transaction(bookingIds.map((id, i) => this.prisma.booking.update({
            where: { id },
            data: { paxSequence: i + 1 },
        })));
        await this.refreshSummary(assignmentId);
        await this.auditService.log({
            entityType: 'Assignment',
            entityId: assignmentId,
            action: 'REORDER_BOOKINGS',
            afterData: { bookingIds },
        });
        return { reordered: true };
    }
    async move(fromAssignmentId, bookingId, toAssignmentId) {
        const booking = await this.prisma.booking.findUnique({
            where: { id: bookingId },
        });
        if (!booking || booking.assignmentId !== fromAssignmentId) {
            return { error: 'BOOKING_NOT_IN_SOURCE' };
        }
        const target = await this.prisma.assignment.findUnique({
            where: { id: toAssignmentId },
            include: { bookings: true, vehicle: true },
        });
        if (!target)
            return { error: 'TARGET_NOT_FOUND' };
        if (target.status !== client_1.AssignmentStatus.PENDING &&
            target.status !== client_1.AssignmentStatus.DISPATCHED) {
            return { error: 'TARGET_NOT_OPEN' };
        }
        if (target.tourType &&
            booking.tourType &&
            target.tourType !== booking.tourType) {
            return { error: 'TOUR_TYPE_MISMATCH' };
        }
        if (!this.canFit(target, booking.totalPax ?? 0)) {
            return { error: 'TARGET_FULL' };
        }
        await this.prisma.booking.update({
            where: { id: bookingId },
            data: { assignmentId: null, paxSequence: 0 },
        });
        await this.resequence(fromAssignmentId);
        await this.attachBooking(toAssignmentId, bookingId);
        await this.refreshSummary(fromAssignmentId);
        await this.refreshSummary(toAssignmentId);
        await this.geoSort(fromAssignmentId);
        await this.geoSort(toAssignmentId);
        await this.auditService.log({
            entityType: 'Assignment',
            entityId: toAssignmentId,
            action: 'MOVE_BOOKING',
            afterData: { bookingId, fromAssignmentId },
        });
        return { moved: true, toAssignmentId };
    }
    async attachToWaitingList(bookingId) {
        const booking = await this.prisma.booking.findUnique({
            where: { id: bookingId },
            include: { tour: { select: { name: true, durationDays: true, requiresGuide: true } } },
        });
        if (!booking)
            return { error: 'BOOKING_NOT_FOUND' };
        if (booking.assignmentId) {
            return {
                error: 'ALREADY_ASSIGNED',
                assignmentId: booking.assignmentId,
            };
        }
        if (!booking.startingDate)
            return { error: 'NO_START_DATE' };
        const range = this.dispatchPolicy.dayRange(booking.startingDate);
        const tourName = booking.tour?.name ?? booking.tourName ?? 'Late booking';
        const durationDays = Math.max(1, booking.tour?.durationDays ?? 1);
        const endDate = new Date(range.start);
        endDate.setDate(endDate.getDate() + Math.max(1, durationDays - 1));
        endDate.setHours(23, 59, 59, 999);
        const candidates = await this.prisma.assignment.findMany({
            where: {
                status: client_1.AssignmentStatus.WAITING_LIST,
                tourName,
                tourType: booking.tourType ?? null,
                startDate: { gte: range.start, lte: range.end },
            },
            include: {
                bookings: { select: { id: true, totalPax: true, departureTime: true } },
                vehicle: { select: { capacity: true } },
            },
            orderBy: [{ createdAt: 'asc' }],
        });
        const requestedSlot = (booking.departureTime ?? '').trim() || null;
        const sameSlot = (a) => {
            if (!requestedSlot)
                return true;
            const slots = (a.bookings ?? [])
                .map((b) => (b.departureTime ?? '').trim())
                .filter(Boolean);
            return slots.length === 0 || slots.includes(requestedSlot);
        };
        let waiting = candidates.find((a) => sameSlot(a) && this.canFit(a, booking.totalPax ?? 0)) ?? null;
        let created = false;
        if (!waiting) {
            const existing = await this.prisma.assignment.findMany({
                where: { code: { startsWith: 'Waiting List Bus' } },
                select: { code: true },
            });
            const numbers = existing
                .map((row) => {
                const match = /Waiting List Bus\s*(\d+)/i.exec(row.code ?? '');
                return match ? Number(match[1]) : 0;
            })
                .filter((value) => Number.isFinite(value));
            const nextNumber = numbers.length ? Math.max(...numbers) + 1 : 1;
            const createdWaiting = await this.prisma.assignment.create({
                data: {
                    code: `Waiting List Bus ${nextNumber} — ${tourName}`,
                    startDate: range.start,
                    endDate,
                    status: client_1.AssignmentStatus.WAITING_LIST,
                    origin: client_1.AssignmentOrigin.AUTO_ASSIGN,
                    executionMode: booking.tour?.requiresGuide === false
                        ? client_1.AssignmentExecutionMode.COMPANY_DRIVER_ONLY
                        : client_1.AssignmentExecutionMode.COMPANY_GUIDED,
                    tourType: booking.tourType ?? null,
                    tourName,
                    durationDays,
                    totalPax: 0,
                    createdWho: 'Automatic System (late booking)',
                },
                include: {
                    bookings: { select: { id: true, totalPax: true, departureTime: true } },
                    vehicle: { select: { capacity: true } },
                },
            });
            waiting = createdWaiting;
            created = true;
        }
        await this.attachBooking(waiting.id, bookingId, client_1.BookingStatus.PENDING);
        await this.refreshSummary(waiting.id);
        await this.prisma.booking.update({
            where: { id: bookingId },
            data: { lateBooking: true },
        });
        await this.auditService.log({
            entityType: 'Assignment',
            entityId: waiting.id,
            action: 'WAITING_LIST_ATTACH',
            afterData: {
                bookingId,
                bookingRef: booking.bookingRef,
                created,
            },
        });
        return {
            waitingList: true,
            assignmentId: waiting.id,
            created,
        };
    }
    async attach(assignmentId, bookingId) {
        const booking = await this.prisma.booking.findUnique({
            where: { id: bookingId },
        });
        if (!booking || booking.assignmentId)
            return { assigned: false };
        await this.attachBooking(assignmentId, bookingId);
        await this.refreshSummary(assignmentId);
        await this.geoSort(assignmentId);
        return { assigned: true, assignmentId };
    }
    async attachBooking(assignmentId, bookingId, status = client_1.BookingStatus.ASSIGNED) {
        const maxSeq = await this.prisma.booking.aggregate({
            where: { assignmentId },
            _max: { paxSequence: true },
        });
        await this.prisma.booking.update({
            where: { id: bookingId },
            data: {
                assignmentId,
                paxSequence: (maxSeq._max.paxSequence ?? 0) + 1,
                status,
            },
        });
    }
    canFit(assignment, pax) {
        const used = assignment.bookings.reduce((sum, b) => sum + (b.totalPax ?? 0), 0);
        const cap = Math.min(assignment.vehicle?.capacity ?? BUS_MAX_PAX, BUS_MAX_PAX);
        return used + pax <= cap;
    }
    async refreshSummary(assignmentId) {
        const bookings = await this.prisma.booking.findMany({
            where: { assignmentId },
            include: { tour: { select: { durationDays: true, type: true, name: true } } },
            orderBy: { paxSequence: 'asc' },
        });
        if (bookings.length === 0) {
            await this.cleanupAssignmentIfEmpty(assignmentId);
            return;
        }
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
        await this.prisma.assignment.update({
            where: { id: assignmentId },
            data: { tourName, tourType, durationDays, totalPax },
        });
    }
    async syncDatesFromBookings(assignmentId) {
        const assignment = await this.prisma.assignment.findUnique({
            where: { id: assignmentId },
            select: { durationDays: true, guideId: true, driverId: true },
        });
        if (!assignment)
            return { skipped: true };
        const bookings = await this.prisma.booking.findMany({
            where: { assignmentId },
            select: { startingDate: true, tour: { select: { durationDays: true } } },
        });
        const dates = bookings
            .map((b) => b.startingDate?.toISOString().split('T')[0])
            .filter((d) => !!d);
        if (dates.length === 0)
            return { skipped: true };
        const counts = dates.reduce((acc, d) => {
            acc[d] = (acc[d] ?? 0) + 1;
            return acc;
        }, {});
        const maxCount = Math.max(...Object.values(counts));
        const mostCommon = Object.entries(counts)
            .filter(([, c]) => c === maxCount)
            .map(([d]) => d)
            .sort()[0];
        const startDate = new Date(mostCommon);
        const durationDays = assignment.durationDays ?? bookings[0]?.tour?.durationDays ?? 1;
        const endDate = new Date(startDate);
        endDate.setDate(endDate.getDate() + durationDays - 1);
        await (0, crew_availability_util_1.assertCrewAvailableForDates)(this.prisma, assignment.guideId, assignment.driverId, startDate, endDate, assignmentId);
        await this.prisma.assignment.update({
            where: { id: assignmentId },
            data: { startDate, endDate, durationDays },
        });
        await this.refreshSummary(assignmentId);
        return { synced: true, startDate, endDate };
    }
    async resequence(assignmentId) {
        const bookings = await this.prisma.booking.findMany({
            where: { assignmentId },
            orderBy: { paxSequence: 'asc' },
            select: { id: true },
        });
        await this.prisma.$transaction(bookings.map((b, i) => this.prisma.booking.update({
            where: { id: b.id },
            data: { paxSequence: i + 1 },
        })));
    }
    async geoSort(assignmentId) {
        const bookings = await this.prisma.booking.findMany({
            where: { assignmentId },
            select: { id: true, latitude: true, longitude: true },
        });
        if (bookings.length <= 1)
            return;
        const profile = await this.prisma.companyProfile.findFirst();
        const root = (0, distance_1.rootFromProfile)(profile);
        const ordered = (0, distance_1.sortByRootDistance)(bookings, root);
        await this.prisma.$transaction(ordered.map((b, i) => this.prisma.booking.update({
            where: { id: b.id },
            data: { paxSequence: i + 1 },
        })));
    }
};
exports.AssignmentBoardService = AssignmentBoardService;
exports.AssignmentBoardService = AssignmentBoardService = AssignmentBoardService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService,
        dispatch_policy_service_1.DispatchPolicyService])
], AssignmentBoardService);
//# sourceMappingURL=assignment-board.service.js.map