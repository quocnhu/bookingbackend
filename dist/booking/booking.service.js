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
var BookingService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.BookingService = void 0;
const common_1 = require("@nestjs/common");
const system_clock_util_1 = require("../common/utils/system-clock.util");
const node_crypto_1 = require("node:crypto");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../prisma/prisma.service");
const audit_service_1 = require("../audit/audit.service");
const booking_normalizer_service_1 = require("../parsing/booking-normalizer.service");
const assignment_board_service_1 = require("../queues/assignment-board.service");
const assignment_queue_1 = require("../queues/assignment.queue");
const mail_service_1 = require("../mail/mail.service");
const dispatch_policy_service_1 = require("../dispatch-policy/dispatch-policy.service");
const cancellation_1 = require("../common/constants/cancellation");
const unpaid_booking_util_1 = require("../common/utils/unpaid-booking.util");
const crew_availability_util_1 = require("../common/utils/crew-availability.util");
const email_merge_util_1 = require("./email-merge.util");
const raw_data_entity_1 = require("../raw-data/raw-data.entity");
const TOUR_MATCH_MIN_SCORE = 0.5;
function normalizeTourName(name) {
    return name
        .toLowerCase()
        .replace(/^\s*[a-z0-9]{4,}\s*[-–—:]\s*/i, ' ')
        .replace(/\([^)]*\)/g, ' ')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim()
        .replace(/\s+/g, ' ');
}
function tokenOverlap(a, b) {
    const A = new Set(a.split(' ').filter(Boolean));
    const B = new Set(b.split(' ').filter(Boolean));
    if (A.size === 0 || B.size === 0)
        return 0;
    let common = 0;
    for (const t of A)
        if (B.has(t))
            common += 1;
    return common / Math.min(A.size, B.size);
}
let BookingService = class BookingService {
    static { BookingService_1 = this; }
    prisma;
    auditService;
    normalizer;
    board;
    assignmentQueue;
    mail;
    dispatchPolicy;
    logger = new common_1.Logger(BookingService_1.name);
    static CANCELLATION_WINDOW_KEY = 'cancellationWindowHours';
    constructor(prisma, auditService, normalizer, board, assignmentQueue, mail, dispatchPolicy) {
        this.prisma = prisma;
        this.auditService = auditService;
        this.normalizer = normalizer;
        this.board = board;
        this.assignmentQueue = assignmentQueue;
        this.mail = mail;
        this.dispatchPolicy = dispatchPolicy;
    }
    async upsert(data, rawDataId, actorId, createdWho, emailDate) {
        const bookingRef = data.bookingRef;
        const existing = await this.findExisting(data.source, bookingRef);
        const isAmendment = data.action === 'MODIFY';
        let tourName = data.tourName;
        let tourType = data.tourType;
        let tourId = data.tourId;
        if (tourId && (!tourName || !tourType)) {
            const tour = await this.prisma.tour.findUnique({
                where: { id: tourId },
                select: { name: true, type: true },
            });
            if (tour) {
                tourName ??= tour.name;
                tourType ??= tour.type;
            }
        }
        if (!tourId && tourName) {
            const matched = await this.resolveTourByName(tourName, tourType);
            if (matched) {
                tourId = matched.id;
                tourType ??= matched.type;
                this.logger.log(`Linked booking ${bookingRef} to tour "${matched.name}" (name match)`);
            }
        }
        const parsed = {
            bookingRef,
            source: data.source,
            channel: data.channel ??
                this.normalizer.channelForSource(data.source) ??
                client_1.BookingProvider.WEBSITE,
            tourId,
            tourName,
            tourType,
            address: data.address,
            latitude: data.latitude,
            longitude: data.longitude,
            startingDate: data.startingDate ? new Date(data.startingDate) : undefined,
            departureTime: data.departureTime,
            customerName: data.customerName,
            hotelName: data.hotelName,
            phone: data.phone,
            mail: data.mail,
            totalPax: data.totalPax,
            paxDetail: data.paxDetail,
            payment: data.payment,
            isNoShow: data.isNoShow,
            noShowReason: data.noShowReason,
            extra: data.extra,
            emailDate: emailDate ?? existing?.emailDate ?? undefined,
        };
        const _createdWho = createdWho ?? (actorId ? undefined : 'Pub-Sub System');
        if (existing) {
            if (emailDate &&
                existing.emailDate &&
                emailDate.getTime() < existing.emailDate.getTime()) {
                this.logger.log(`Skipped stale email for ${bookingRef}: email ${emailDate.toISOString()} older than applied ${existing.emailDate.toISOString()}`);
                return {
                    booking: existing,
                    created: false,
                    outcome: raw_data_entity_1.RAW_DATA_OUTCOME.SKIPPED,
                };
            }
            if (existing.status === client_1.BookingStatus.CANCELED &&
                data.action !== 'CANCEL' &&
                !(emailDate &&
                    existing.emailDate &&
                    emailDate.getTime() > existing.emailDate.getTime())) {
                this.logger.log(`Ignored reactivation of canceled booking ${bookingRef}: no newer email date to justify leaving terminal state`);
                return {
                    booking: existing,
                    created: false,
                    outcome: raw_data_entity_1.RAW_DATA_OUTCOME.SKIPPED,
                };
            }
            const updateData = this.buildEmailUpdateData(parsed, existing, data.action);
            const changed = (0, email_merge_util_1.hasBookingChanges)(updateData, existing);
            const booking = await this.prisma.booking.update({
                where: { id: existing.id },
                data: updateData,
            });
            await this.auditService.log({
                entityType: 'Booking',
                entityId: booking.id,
                action: isAmendment ? 'AMEND_EMAIL' : 'UPSERT_EMAIL',
                beforeData: existing,
                afterData: booking,
                changedBy: actorId ?? null,
            });
            if (isAmendment) {
                this.logger.log(`Applied amendment to booking ${bookingRef} (${data.source})`);
            }
            await this.linkHotelIfMissing(booking.id);
            if (booking.assignmentId &&
                this.dateChanged(existing.startingDate, booking.startingDate)) {
                await this.board.syncDatesFromBookings(booking.assignmentId);
            }
            await this.postWrite(booking);
            return {
                booking,
                created: false,
                outcome: this.outcomeFor(data.action, changed),
            };
        }
        if (isAmendment) {
            this.logger.warn(`Amendment email for unknown booking ${bookingRef} (${data.source}) — created from the amendment`);
        }
        const booking = await this.prisma.booking.create({
            data: {
                ...parsed,
                confirmationCode: data.bookingRef,
                status: data.action === 'CANCEL'
                    ? client_1.BookingStatus.CANCELED
                    : (data.status ?? client_1.BookingStatus.PENDING),
                hotelName: parsed.hotelName ?? '',
                phone: parsed.phone ?? '',
                totalPax: parsed.totalPax ?? 0,
                rawDataId,
                createdWho: _createdWho,
            },
        });
        await this.linkHotelIfMissing(booking.id);
        await this.auditService.log({
            entityType: 'Booking',
            entityId: booking.id,
            action: 'CREATE_EMAIL',
            afterData: booking,
            changedBy: actorId ?? null,
        });
        this.logger.log(`Upserted booking ${booking.bookingRef} (${data.source})`);
        await this.postWrite(booking);
        return {
            booking,
            created: true,
            outcome: raw_data_entity_1.RAW_DATA_OUTCOME.CREATED,
        };
    }
    outcomeFor(action, changed) {
        if (action === 'CANCEL')
            return raw_data_entity_1.RAW_DATA_OUTCOME.CANCELLED;
        return changed ? raw_data_entity_1.RAW_DATA_OUTCOME.UPDATED : raw_data_entity_1.RAW_DATA_OUTCOME.UNCHANGED;
    }
    buildEmailUpdateData(parsed, existing, action) {
        return (0, email_merge_util_1.buildEmailUpdateData)(parsed, existing, action);
    }
    dateChanged(a, b) {
        if (!a || !b)
            return false;
        return a.getTime() !== b.getTime();
    }
    async postWrite(booking) {
        if (booking.status === client_1.BookingStatus.CANCELED) {
            await this.board.unassign(booking.id);
            return;
        }
        if (!booking.assignmentId && booking.startingDate) {
            if ((0, unpaid_booking_util_1.isUnpaidPayPalBooking)(booking))
                return;
            if (!booking.lateBooking) {
                const seal = await this.dispatchPolicy.getSealInfo(booking.startingDate);
                if (seal.sealed) {
                    await this.prisma.booking.update({
                        where: { id: booking.id },
                        data: { lateBooking: true },
                    });
                }
            }
            await this.assignmentQueue.enqueue(booking.id);
        }
    }
    async createManual(data, actorId) {
        this.assertNotPastDeparture(data.startingDate);
        const bookingRef = data.bookingRef ||
            data.confirmationCode ||
            this.randomBookingRef(data.tourType);
        const existing = await this.prisma.booking.findUnique({
            where: { bookingRef },
        });
        if (existing)
            throw new common_1.ConflictException('Booking reference already exists');
        const clean = {
            action: 'CREATE',
            bookingRef,
            source: data.source ?? 'manual',
            channel: data.channel ?? client_1.BookingProvider.MANUAL,
            tourId: data.tourId,
            tourName: data.tourName,
            tourType: data.tourType,
            address: data.address,
            latitude: data.latitude,
            longitude: data.longitude,
            startingDate: data.startingDate
                ? new Date(data.startingDate + 'T00:00:00.000+07:00').toISOString()
                : undefined,
            departureTime: data.departureTime,
            customerName: data.customerName,
            hotelName: data.hotelName,
            phone: data.phone,
            mail: data.mail,
            totalPax: data.totalPax,
            paxDetail: data.paxDetail,
            payment: data.payment ?? client_1.PaymentStatus.PAID,
            isNoShow: data.isNoShow,
            noShowReason: data.noShowReason,
        };
        const { booking } = await this.upsert(clean, undefined, actorId, data.createdWho ?? 'Manual Entry');
        if (booking.channel === client_1.BookingProvider.MANUAL &&
            !booking.parentBookingId) {
            void this.mail.sendBookingConfirmation(booking.id);
        }
        return booking;
    }
    async findExisting(source, bookingRef) {
        if (source && bookingRef) {
            const byKey = await this.prisma.booking.findUnique({
                where: {
                    source_confirmationCode: { source, confirmationCode: bookingRef },
                },
            });
            if (byKey)
                return byKey;
        }
        return this.prisma.booking.findUnique({ where: { bookingRef } });
    }
    async resolveTourByName(rawName, tourType) {
        const target = normalizeTourName(rawName);
        if (!target)
            return null;
        const tours = await this.prisma.tour.findMany({
            select: { id: true, name: true, type: true },
        });
        let best = null;
        let bestScore = 0;
        for (const tour of tours) {
            const norm = normalizeTourName(tour.name);
            if (!norm)
                continue;
            let score = tokenOverlap(norm, target);
            if (norm === target)
                score = 1;
            else if (norm.includes(target) || target.includes(norm))
                score = Math.max(score, 0.85);
            if (tourType && tour.type === tourType)
                score += 0.05;
            if (score > bestScore) {
                bestScore = score;
                best = { id: tour.id, name: tour.name, type: tour.type };
            }
        }
        return bestScore >= TOUR_MATCH_MIN_SCORE ? best : null;
    }
    async previewBookingRef(tourType) {
        return this.randomBookingRef(tourType);
    }
    randomBookingRef(tourType) {
        const prefixCode = tourType === client_1.TourType.PRIVATE_TOUR
            ? 'PRV'
            : tourType === client_1.TourType.GROUP_TOUR
                ? 'GR'
                : 'MB';
        return `${prefixCode}-${(0, node_crypto_1.randomUUID)()}`;
    }
    async findAll(query, actor) {
        const { page, limit, status, channel, payment, unpaid, tourId, assignmentId, } = query;
        const where = {};
        if (unpaid) {
            where.channel = client_1.BookingProvider.WEBSITE;
            where.payment = client_1.PaymentStatus.PENDING;
            where.paymentMethod = client_1.PaymentMethod.PAYPAL;
            where.payLater = false;
            where.status = { not: client_1.BookingStatus.CANCELED };
        }
        if (status)
            where.status = status;
        if (channel)
            where.channel = channel;
        if (payment)
            where.payment = payment;
        if (tourId)
            where.tourId = tourId;
        if (assignmentId)
            where.assignmentId = assignmentId;
        if (actor.role !== client_1.RoleType.ADMIN) {
            where.assignment = {
                OR: [{ driverId: actor.id }, { guideId: actor.id }],
            };
        }
        const [items, total] = await Promise.all([
            this.prisma.booking.findMany({
                where,
                include: {
                    tour: {
                        select: { id: true, name: true, type: true, durationDays: true },
                    },
                    parentBooking: { select: { id: true, bookingRef: true } },
                    childBookings: {
                        select: {
                            id: true,
                            bookingRef: true,
                            totalPax: true,
                            assignment: { select: { id: true, code: true, status: true } },
                        },
                    },
                },
                orderBy: { createdAt: 'desc' },
                skip: (page - 1) * limit,
                take: limit,
            }),
            this.prisma.booking.count({ where }),
        ]);
        return { items, total, page, limit };
    }
    async findMine(actor) {
        if (!actor?.id)
            throw new common_1.ForbiddenException('Please sign in');
        const mode = await this.dispatchPolicy.getMode();
        const bookings = await this.prisma.booking.findMany({
            where: { customerUserId: actor.id, parentBookingId: null },
            include: {
                tour: {
                    select: {
                        id: true,
                        name: true,
                        slug: true,
                        type: true,
                        durationDays: true,
                        thumbnailUrl: true,
                    },
                },
                assignment: { select: { id: true, code: true, status: true } },
                payments: {
                    where: { provider: 'PAYPAL' },
                    orderBy: { createdAt: 'desc' },
                    take: 5,
                    select: {
                        id: true,
                        status: true,
                        providerOrderId: true,
                        providerCaptureId: true,
                        amount: true,
                        currency: true,
                        providerAmount: true,
                        providerCurrency: true,
                        createdAt: true,
                        paidAt: true,
                        note: true,
                    },
                },
            },
            orderBy: { createdAt: 'desc' },
            take: 100,
        });
        return bookings.map((booking) => {
            const unpaid = (0, unpaid_booking_util_1.isUnpaidPayPalBooking)(booking);
            const cutoffAt = booking.startingDate
                ? this.dispatchPolicy.cutoffFor(booking.startingDate, mode.cutoffTime)
                : null;
            const autoCancelAt = unpaid
                ? (0, unpaid_booking_util_1.unpaidCancelAt)(booking.createdAt, cutoffAt)
                : null;
            return {
                ...booking,
                unpaid,
                autoCancelAt: autoCancelAt?.toISOString() ?? null,
                canRetryPayment: unpaid
                    ? (0, system_clock_util_1.systemNowMs)() < (autoCancelAt?.getTime() ?? 0)
                    : false,
            };
        });
    }
    async collectBookingPayment(id, dto, actor) {
        const booking = await this.prisma.booking.findUnique({
            where: { id },
            include: { assignment: { select: { guideId: true, driverId: true } } },
        });
        if (!booking)
            throw new common_1.NotFoundException('Booking not found');
        if (!booking.payLater) {
            throw new common_1.BadRequestException('This booking is not a pay-later booking');
        }
        if (booking.payment === client_1.PaymentStatus.PAID) {
            throw new common_1.ConflictException('Booking payment is already confirmed');
        }
        const isCrew = !!actor?.id &&
            (actor.id === booking.assignment?.guideId ||
                actor.id === booking.assignment?.driverId);
        const canManage = actor.role === client_1.RoleType.ADMIN ||
            actor.role === client_1.RoleType.OFFICE ||
            actor.permissions?.includes('accounting.money.verify') ||
            actor.permissions?.includes('accounting.read');
        if (!isCrew && !canManage) {
            throw new common_1.ForbiddenException('Only the assigned crew or Accounting can record this collection');
        }
        if (dto.method === client_1.PaymentMethod.PAYPAL ||
            dto.method === client_1.PaymentMethod.OTA) {
            throw new common_1.BadRequestException('Cash or bank transfer is required here');
        }
        const updated = await this.prisma.booking.update({
            where: { id },
            data: {
                paymentCollectedAt: (0, system_clock_util_1.systemNow)(),
                paymentCollectedById: actor.id,
                paymentCollectedByName: actor.name ?? actor.email ?? null,
                paymentMethod: dto.method ?? booking.paymentMethod ?? client_1.PaymentMethod.CASH,
                ...(dto.note ? { paymentNote: dto.note } : {}),
            },
        });
        await this.auditService.log({
            entityType: 'Booking',
            entityId: id,
            action: 'COLLECT_PAYMENT',
            beforeData: booking,
            afterData: updated,
            changedBy: actor.id,
        });
        return updated;
    }
    async confirmBookingPayment(id, dto, actor) {
        const canConfirm = actor.role === client_1.RoleType.ADMIN ||
            actor.permissions?.includes('accounting.money.verify');
        if (!canConfirm) {
            throw new common_1.ForbiddenException('Accounting confirmation is required');
        }
        const booking = await this.prisma.booking.findUnique({
            where: { id },
            include: {
                assignment: { select: { guideId: true, driverId: true } },
                payments: { where: { status: client_1.PaymentRecordStatus.PAID }, take: 1 },
            },
        });
        if (!booking)
            throw new common_1.NotFoundException('Booking not found');
        if (!booking.payLater) {
            throw new common_1.BadRequestException('This booking is not a pay-later booking');
        }
        if (booking.payment === client_1.PaymentStatus.PAID) {
            return booking;
        }
        if (dto.method === client_1.PaymentMethod.PAYPAL ||
            dto.method === client_1.PaymentMethod.OTA) {
            throw new common_1.BadRequestException('Cash or bank transfer is required here');
        }
        let amount = Number(booking.totalAmount ?? 0);
        if (!amount && booking.tourId && booking.tourType && booking.totalPax > 0) {
            const quote = await this.quoteWebsite(booking.tourId, booking.tourType, booking.totalPax);
            amount = quote.totalAmount;
        }
        if (!amount || amount <= 0) {
            throw new common_1.BadRequestException('Booking total is missing');
        }
        const collectedById = booking.paymentCollectedById ?? actor.id;
        const payerType = collectedById === booking.assignment?.guideId
            ? client_1.PayerType.GUIDE
            : client_1.PayerType.STAFF;
        const method = dto.method ?? booking.paymentMethod ?? client_1.PaymentMethod.CASH;
        const now = (0, system_clock_util_1.systemNow)();
        const updated = await this.prisma.$transaction(async (tx) => {
            const row = await tx.booking.update({
                where: { id },
                data: {
                    payment: client_1.PaymentStatus.PAID,
                    paymentMethod: method,
                    paymentCollectedAt: booking.paymentCollectedAt ?? now,
                    paymentCollectedById: booking.paymentCollectedById ?? actor.id,
                    paymentCollectedByName: booking.paymentCollectedByName ?? actor.name ?? actor.email ?? null,
                    paymentConfirmedAt: now,
                    paymentConfirmedById: actor.id,
                    paymentConfirmedByName: actor.name ?? actor.email ?? null,
                    ...(dto.note ? { paymentNote: dto.note } : {}),
                },
            });
            if (booking.payments.length === 0) {
                await tx.bookingPayment.create({
                    data: {
                        bookingId: booking.id,
                        amount: new client_1.Prisma.Decimal(amount),
                        currency: booking.currency,
                        method,
                        payerType,
                        status: client_1.PaymentRecordStatus.PAID,
                        paidAt: now,
                        createdById: actor.id,
                        confirmedById: actor.id,
                        confirmedByName: actor.name ?? actor.email ?? null,
                        note: dto.reference
                            ? `${dto.note ?? 'Pay-later collected'}; ref ${dto.reference}`
                            : (dto.note ?? 'Pay-later collected'),
                    },
                });
            }
            return row;
        });
        await this.auditService.log({
            entityType: 'Booking',
            entityId: id,
            action: 'CONFIRM_PAYMENT',
            beforeData: booking,
            afterData: updated,
            changedBy: actor.id,
        });
        void this.mail.sendBookingConfirmation(id);
        return updated;
    }
    async sendLateAcceptedMail(id, actor) {
        const booking = await this.prisma.booking.findUnique({
            where: { id },
            select: {
                id: true,
                bookingRef: true,
                lateBooking: true,
                status: true,
                mail: true,
            },
        });
        if (!booking) {
            throw new common_1.NotFoundException('Booking not found');
        }
        if (!booking.lateBooking) {
            throw new common_1.BadRequestException('Only late bookings can be accepted by mail');
        }
        if (booking.status === client_1.BookingStatus.CANCELED) {
            throw new common_1.BadRequestException('Canceled bookings cannot be accepted');
        }
        const result = await this.mail.sendBookingConfirmation(id, 'lateAccepted');
        await this.auditService.log({
            entityType: 'Booking',
            entityId: id,
            action: 'LATE_ACCEPTED_MAIL',
            afterData: {
                bookingRef: booking.bookingRef,
                to: booking.mail,
                result,
            },
            changedBy: actor.id,
        });
        return {
            bookingRef: booking.bookingRef,
            recipient: booking.mail,
            ...result,
        };
    }
    async resendBookingConfirmation(id, actor) {
        const booking = await this.prisma.booking.findUnique({
            where: { id },
            select: {
                id: true,
                bookingRef: true,
                mail: true,
                confirmationEmailSentAt: true,
                channel: true,
            },
        });
        if (!booking) {
            throw new common_1.NotFoundException('Booking not found');
        }
        const result = await this.mail.sendBookingConfirmation(id);
        await this.auditService.log({
            entityType: 'Booking',
            entityId: id,
            action: 'RESEND_CONFIRMATION',
            afterData: {
                bookingRef: booking.bookingRef,
                to: booking.mail,
                result,
            },
            changedBy: actor.id,
        });
        return {
            bookingRef: booking.bookingRef,
            recipient: booking.mail,
            ...result,
        };
    }
    async findOne(id) {
        const booking = await this.prisma.booking.findUnique({
            where: { id },
            include: {
                tour: true,
                rawData: { select: { payload: true } },
                customerUser: { select: { id: true, name: true, email: true } },
                payments: { orderBy: { createdAt: 'desc' } },
                assignment: {
                    select: {
                        id: true,
                        code: true,
                        status: true,
                        _count: { select: { bookings: true } },
                    },
                },
                parentBooking: { select: { id: true, bookingRef: true } },
                childBookings: {
                    select: {
                        id: true,
                        bookingRef: true,
                        totalPax: true,
                        assignment: {
                            select: { id: true, code: true, status: true, groupRef: true },
                        },
                    },
                    orderBy: { bookingRef: 'asc' },
                },
            },
        });
        if (!booking)
            throw new common_1.NotFoundException('Booking not found');
        return booking;
    }
    async quoteWebsite(tourId, tourType, totalPax, startingDate) {
        this.assertNotPastDeparture(startingDate);
        const tour = await this.prisma.tour.findUnique({
            where: { id: tourId },
            select: {
                id: true,
                name: true,
                currency: true,
                durationDays: true,
                adultPrice: true,
                childPrice: true,
                infantPrice: true,
                privateDiscountPercent: true,
                groupDiscountPercent: true,
                promotionStartsAt: true,
                promotionEndsAt: true,
                typePrices: {
                    where: { type: tourType },
                    select: { adultPrice: true, childPrice: true, infantPrice: true },
                },
                privatePaxPrices: {
                    orderBy: { pax: 'asc' },
                    select: { pax: true, pricePerPerson: true },
                },
            },
        });
        if (!tour)
            throw new common_1.NotFoundException('Tour not found');
        const typePrice = tour.typePrices[0];
        const source = typePrice ??
            (tour.typePrices.length === 0
                ? {
                    adultPrice: tour.adultPrice,
                    childPrice: tour.childPrice,
                    infantPrice: tour.infantPrice,
                }
                : null);
        const privateTier = tourType === client_1.TourType.PRIVATE_TOUR && tour.privatePaxPrices.length > 0
            ? tour.privatePaxPrices.find((tier) => tier.pax === totalPax)
            : undefined;
        let unit = Number(source?.adultPrice ?? 0) ||
            Number(source?.childPrice ?? 0) ||
            Number(source?.infantPrice ?? 0);
        if (privateTier) {
            unit = Number(privateTier.pricePerPerson ?? 0);
        }
        const hasPrivateTiers = tourType === client_1.TourType.PRIVATE_TOUR && tour.privatePaxPrices.length > 0;
        if (hasPrivateTiers) {
            if (!privateTier || unit <= 0) {
                throw new common_1.BadRequestException(`Private price for ${totalPax} people is not configured`);
            }
        }
        else if (!source || unit <= 0) {
            throw new common_1.BadRequestException('This tour type is not available');
        }
        const now = (0, system_clock_util_1.systemNowMs)();
        const startsAt = tour.promotionStartsAt
            ? new Date(tour.promotionStartsAt).getTime()
            : null;
        const endsAt = tour.promotionEndsAt
            ? new Date(tour.promotionEndsAt).getTime()
            : null;
        const inWindow = (startsAt === null || now >= startsAt) &&
            (endsAt === null || now <= endsAt);
        const pct = inWindow
            ? Number(tourType === client_1.TourType.GROUP_TOUR
                ? (tour.groupDiscountPercent ?? 0)
                : (tour.privateDiscountPercent ?? 0))
            : 0;
        const discountPercent = pct > 0 ? pct : 0;
        const unitPrice = Math.round(unit * (1 - discountPercent / 100) * 100) / 100;
        const totalAmount = Math.round(unitPrice * totalPax * 100) / 100;
        const seal = startingDate
            ? await this.dispatchPolicy.getSealInfo(startingDate)
            : null;
        return {
            tourId: tour.id,
            tourName: tour.name,
            tourType,
            totalPax,
            durationDays: Math.max(1, tour.durationDays ?? 1),
            unitPrice,
            discountPercent,
            totalAmount,
            currency: tour.currency || 'VND',
            priceTierPax: privateTier?.pax ?? null,
            privatePaxOptions: tour.privatePaxPrices
                .filter((tier) => Number(tier.pricePerPerson) > 0)
                .map((tier) => tier.pax),
            lateBooking: seal?.sealed ?? false,
            urgentBooking: seal?.urgent ?? false,
            dispatchCutoffAt: seal?.cutoffAt ?? null,
            dispatchCutoffTime: seal?.cutoffTime ?? null,
        };
    }
    websiteQuote(dto) {
        return this.quoteWebsite(dto.tourId, dto.tourType, dto.totalPax, dto.startingDate);
    }
    async createWebsite(dto, actor) {
        const isGuest = !actor?.id;
        if (isGuest && dto.payLater) {
            throw new common_1.ForbiddenException('Please sign in with your account to use pay later. Guest checkout requires PayPal payment.');
        }
        const quote = await this.quoteWebsite(dto.tourId, dto.tourType, dto.totalPax, dto.startingDate);
        const payLater = !!dto.payLater && !isGuest;
        const start = new Date(dto.startingDate);
        if (Number.isNaN(start.getTime())) {
            throw new common_1.BadRequestException('Invalid start date');
        }
        const seal = await this.dispatchPolicy.getSealInfo(start);
        if (seal.sealed && !dto.lateBooking) {
            throw new common_1.BadRequestException(`This departure is closed for normal bookings after ${seal.cutoffTime}. Tick the late-booking option to join the waiting list and get a reply once it is accepted or a seat is confirmed.`);
        }
        const range = this.dispatchPolicy.dayRange(start);
        if (!isGuest) {
            const sameDay = await this.prisma.booking.count({
                where: {
                    customerUserId: actor.id,
                    parentBookingId: null,
                    status: { not: client_1.BookingStatus.CANCELED },
                    startingDate: { gte: range.start, lte: range.end },
                },
            });
            if (sameDay >= 3) {
                throw new common_1.BadRequestException('Each account can book at most 3 tours for the same date.');
            }
        }
        else {
            const guestEmail = (dto.mail ?? '').trim().toLowerCase();
            const recentGuests = await this.prisma.booking.count({
                where: {
                    customerUserId: null,
                    channel: client_1.BookingProvider.WEBSITE,
                    mail: { equals: guestEmail, mode: 'insensitive' },
                    parentBookingId: null,
                    status: { not: client_1.BookingStatus.CANCELED },
                    createdAt: { gte: new Date((0, system_clock_util_1.systemNowMs)() - 24 * 60 * 60 * 1000) },
                },
            });
            if (recentGuests >= 3) {
                throw new common_1.BadRequestException('Too many guest bookings were created for this email in the last 24 hours. Please sign in or try again later.');
            }
        }
        const dueAt = new Date(start.getTime() + quote.durationDays * 24 * 60 * 60 * 1000);
        const payload = {
            ...dto,
            channel: client_1.BookingProvider.WEBSITE,
            source: isGuest ? 'website-guest' : 'website',
            payment: client_1.PaymentStatus.PENDING,
            paymentMethod: payLater ? undefined : client_1.PaymentMethod.PAYPAL,
            payLater,
            paymentDueAt: payLater ? dueAt : undefined,
            paymentNote: payLater
                ? dto.paymentNote?.trim() ||
                    'Collect the remaining payment at the end of the tour.'
                : undefined,
            totalAmount: quote.totalAmount,
            currency: quote.currency,
            customerUserId: actor?.id ?? undefined,
            lateBooking: seal.sealed,
        };
        const booking = await this.create(payload, actor);
        let guestAccessToken;
        if (isGuest) {
            guestAccessToken = await this.issueGuestAccessToken(booking.id);
        }
        if (payLater && !seal.sealed) {
            void this.mail.sendBookingConfirmation(booking.id);
        }
        return { booking, quote, guestAccessToken };
    }
    async issueGuestAccessToken(bookingId) {
        const token = (0, node_crypto_1.randomUUID)().replace(/-/g, '') + (0, node_crypto_1.randomUUID)().replace(/-/g, '');
        const expiresAt = new Date((0, system_clock_util_1.systemNowMs)() + 7 * 24 * 60 * 60 * 1000);
        await this.prisma.booking.update({
            where: { id: bookingId },
            data: { guestAccessToken: token, guestAccessTokenExpiresAt: expiresAt },
        });
        return token;
    }
    async findGuestBooking(token) {
        const normalized = (token ?? '').trim();
        if (!normalized)
            throw new common_1.BadRequestException('Missing guest access token');
        const booking = await this.prisma.booking.findUnique({
            where: { guestAccessToken: normalized },
            include: {
                tour: { select: { id: true, name: true, slug: true, type: true, durationDays: true, thumbnailUrl: true } },
                assignment: { select: { id: true, code: true, status: true } },
                payments: {
                    where: { provider: 'PAYPAL' },
                    orderBy: { createdAt: 'desc' },
                    take: 5,
                    select: { id: true, status: true, providerOrderId: true, providerCaptureId: true, amount: true, currency: true, providerAmount: true, providerCurrency: true, createdAt: true, paidAt: true, note: true },
                },
            },
        });
        if (!booking)
            throw new common_1.NotFoundException('Booking not found');
        if (booking.guestAccessTokenExpiresAt &&
            booking.guestAccessTokenExpiresAt.getTime() < (0, system_clock_util_1.systemNowMs)()) {
            throw new common_1.ForbiddenException('This booking link has expired. Please contact support.');
        }
        const mode = await this.dispatchPolicy.getMode();
        const unpaid = (0, unpaid_booking_util_1.isUnpaidPayPalBooking)(booking);
        const cutoffAt = booking.startingDate
            ? this.dispatchPolicy.cutoffFor(booking.startingDate, mode.cutoffTime)
            : null;
        const autoCancelAt = unpaid ? (0, unpaid_booking_util_1.unpaidCancelAt)(booking.createdAt, cutoffAt) : null;
        return {
            ...booking,
            guestAccessToken: undefined,
            unpaid,
            autoCancelAt: autoCancelAt?.toISOString() ?? null,
            canRetryPayment: unpaid &&
                !!autoCancelAt &&
                (0, system_clock_util_1.systemNowMs)() <= autoCancelAt.getTime(),
        };
    }
    async create(dto, actor) {
        this.assertNotPastDeparture(dto.startingDate);
        this.assertBookingContactFields(dto);
        await this.assertTourTypeOffered(dto.tourId, dto.tourType);
        await this.assertTotalPaxAllowed(dto.tourId, dto.tourType, dto.totalPax);
        if (dto.status === client_1.BookingStatus.ASSIGNED) {
            dto = { ...dto, status: client_1.BookingStatus.PENDING };
        }
        const submitted = dto.bookingRef?.trim();
        let bookingRef = submitted || this.randomBookingRef(dto.tourType);
        let booking = null;
        const seal = dto.startingDate
            ? await this.dispatchPolicy.getSealInfo(dto.startingDate)
            : null;
        const hotel = await this.resolveHotelForBooking(dto.hotelId, dto.hotelName);
        for (let attempt = 0; attempt < 3; attempt++) {
            try {
                const data = {
                    ...dto,
                    bookingRef,
                    lateBooking: !!(seal?.sealed || dto.lateBooking),
                    hotelId: hotel?.id ?? null,
                    hotelCommissionPercent: hotel?.commissionPercent ?? null,
                };
                if (dto.startingDate)
                    data.startingDate = new Date(dto.startingDate);
                if (!data.payment) {
                    data.payment =
                        data.channel === client_1.BookingProvider.WEBSITE
                            ? client_1.PaymentStatus.PENDING
                            : client_1.PaymentStatus.PAID;
                }
                if (data.payLater)
                    data.payment = client_1.PaymentStatus.PENDING;
                if (!data.totalAmount &&
                    data.tourId &&
                    data.tourType &&
                    Number(data.totalPax) > 0) {
                    const quote = await this.quoteWebsite(data.tourId, data.tourType, Number(data.totalPax));
                    data.totalAmount = quote.totalAmount;
                    data.currency = quote.currency;
                }
                data.createdWho = actor?.name ?? actor?.email ?? 'System';
                booking = await this.prisma.booking.create({ data });
                break;
            }
            catch (e) {
                const isUniqueViolation = e?.code === 'P2002';
                if (!isUniqueViolation ||
                    !this.looksGenerated(bookingRef) ||
                    attempt === 2) {
                    throw e;
                }
                this.logger.warn(`Booking ref is duplicated, issuing a new ref (attempt ${attempt + 1})`);
                bookingRef = this.randomBookingRef(dto.tourType);
            }
        }
        if (!booking)
            throw new common_1.ConflictException('Booking reference already exists');
        if (booking.channel === client_1.BookingProvider.MANUAL &&
            booking.payment === client_1.PaymentStatus.PAID) {
            await this.prisma.bookingPayment.create({
                data: {
                    bookingId: booking.id,
                    amount: new client_1.Prisma.Decimal(Number(booking.totalAmount ?? 0)),
                    currency: booking.currency,
                    method: booking.paymentMethod ?? client_1.PaymentMethod.CASH,
                    payerType: client_1.PayerType.CUSTOMER,
                    status: client_1.PaymentRecordStatus.PAID,
                    paidAt: (0, system_clock_util_1.systemNow)(),
                    createdById: actor?.id ?? null,
                    note: 'Manual booking received at creation',
                },
            });
        }
        await this.auditService.log({
            entityType: 'Booking',
            entityId: booking.id,
            action: 'CREATE',
            afterData: booking,
        });
        await this.postWrite(booking);
        if (booking.channel === client_1.BookingProvider.MANUAL &&
            !booking.parentBookingId) {
            void this.mail.sendBookingConfirmation(booking.id);
        }
        return booking;
    }
    looksGenerated(bookingRef) {
        return /^(PRV|GR|MB)-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(bookingRef);
    }
    assertNotPastDeparture(value) {
        if (value == null || value === '')
            return;
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) {
            throw new common_1.BadRequestException('Invalid start date');
        }
        if (this.dispatchPolicy.dayKey(date) < this.dispatchPolicy.dayKey((0, system_clock_util_1.systemNow)())) {
            throw new common_1.BadRequestException('Past departure dates cannot be booked. Please choose today or a future date.');
        }
    }
    async assertTourTypeOffered(tourId, tourType) {
        const typePrices = await this.prisma.tourTypePrice.findMany({
            where: { tourId },
        });
        if (typePrices.length === 0)
            return;
        const match = typePrices.find((price) => price.type === tourType);
        const offered = match != null &&
            [match.adultPrice, match.childPrice, match.infantPrice].some((value) => Number(value) > 0);
        if (!offered) {
            const label = tourType === client_1.TourType.PRIVATE_TOUR ? 'Private tour' : 'Group tour';
            throw new common_1.BadRequestException(`${label} is not available for this tour`);
        }
    }
    async assertTotalPaxAllowed(tourId, tourType, totalPax) {
        const pax = Number(totalPax ?? 0);
        if (!pax || !tourType)
            return;
        let max = 12;
        if (tourType === client_1.TourType.PRIVATE_TOUR && tourId) {
            const tour = await this.prisma.tour.findUnique({
                where: { id: tourId },
                select: {
                    privatePaxPrices: {
                        where: { pricePerPerson: { gt: 0 } },
                        select: { pax: true },
                    },
                },
            });
            const tiers = tour?.privatePaxPrices ?? [];
            if (tiers.length)
                max = Math.max(...tiers.map((t) => t.pax));
        }
        if (pax > max) {
            throw new common_1.BadRequestException(`This booking is limited to ${max} people for the selected tour`);
        }
    }
    assertBookingContactFields(dto) {
        if (!dto.mail?.trim()) {
            throw new common_1.BadRequestException('Email is required');
        }
        if (!dto.paxDetail?.trim()) {
            throw new common_1.BadRequestException('Pax detail is required');
        }
    }
    async createPrivateGroup(id, dto, actor) {
        const parent = await this.prisma.booking.findUnique({
            where: { id },
            include: {
                tour: {
                    select: {
                        id: true,
                        name: true,
                        type: true,
                        durationDays: true,
                        requiresGuide: true,
                    },
                },
                childBookings: { select: { id: true } },
                assignment: {
                    select: {
                        id: true,
                        code: true,
                        status: true,
                        _count: { select: { bookings: true } },
                    },
                },
            },
        });
        if (!parent)
            throw new common_1.NotFoundException('Booking not found');
        const type = parent.tourType ?? parent.tour?.type ?? null;
        if (type !== client_1.TourType.PRIVATE_TOUR) {
            throw new common_1.BadRequestException('Only private tour bookings can be split into buses');
        }
        if (parent.parentBookingId) {
            throw new common_1.BadRequestException('This booking is already a group child');
        }
        if (parent.childBookings.length > 0) {
            throw new common_1.ConflictException('This booking is already split into buses');
        }
        if (!parent.startingDate) {
            throw new common_1.BadRequestException('Start date is required before splitting');
        }
        const totalPax = Number(parent.totalPax ?? 0);
        if (totalPax <= 0) {
            throw new common_1.BadRequestException('Booking total pax must be greater than 0');
        }
        const buses = dto.buses ?? [];
        if (buses.length === 0) {
            throw new common_1.BadRequestException('Add at least one bus');
        }
        const busPaxTotal = buses.reduce((sum, bus) => sum + Number(bus.pax ?? 0), 0);
        if (busPaxTotal !== totalPax) {
            throw new common_1.BadRequestException(`Bus pax total (${busPaxTotal}) must equal the booking total pax (${totalPax})`);
        }
        let detachAssignmentId = null;
        if (parent.assignmentId) {
            const assignment = parent.assignment;
            const removableStatuses = [
                client_1.AssignmentStatus.PENDING,
                client_1.AssignmentStatus.DRAFT_ASSIGNED,
                client_1.AssignmentStatus.TRANSFERRED,
            ];
            if (!assignment ||
                !removableStatuses.includes(assignment.status) ||
                (assignment._count?.bookings ?? 0) > 1) {
                throw new common_1.BadRequestException('This booking is already on a dispatched/shared bus — remove it from that bus first');
            }
            detachAssignmentId = assignment.id;
        }
        const userIds = [
            ...new Set(buses
                .map((bus) => bus.guideId)
                .filter((value) => Boolean(value))),
        ];
        if (userIds.length > 0) {
            const users = await this.prisma.user.findMany({
                where: { id: { in: userIds } },
                select: { id: true, role: true },
            });
            const roleById = new Map(users.map((user) => [user.id, user.role]));
            for (const bus of buses) {
                if (bus.guideId && roleById.get(bus.guideId) !== client_1.RoleType.TOUR_GUIDE) {
                    throw new common_1.BadRequestException('The selected guide is not a tour guide');
                }
            }
        }
        const durationDays = parent.tour?.durationDays ?? 1;
        const startDate = new Date(parent.startingDate);
        const endDate = new Date(startDate);
        endDate.setDate(endDate.getDate() + Math.max(0, durationDays - 1));
        const selectedGuides = new Set();
        for (const bus of buses) {
            const guideId = bus.guideId ?? null;
            if (guideId && selectedGuides.has(guideId)) {
                throw new common_1.BadRequestException('The same guide cannot take two buses on the same tour date');
            }
            if (guideId)
                selectedGuides.add(guideId);
            await (0, crew_availability_util_1.assertCrewAvailableForDates)(this.prisma, guideId, null, startDate, endDate, detachAssignmentId ?? undefined);
        }
        const executionMode = parent.tour?.requiresGuide === false
            ? client_1.AssignmentExecutionMode.COMPANY_DRIVER_ONLY
            : client_1.AssignmentExecutionMode.COMPANY_GUIDED;
        const existing = await this.prisma.assignment.findMany({
            where: { code: { startsWith: 'Priv Bus -' } },
            select: { code: true },
        });
        const numbers = existing
            .map((row) => parseInt((row.code ?? '').split('-')[1]?.trim() ?? '0', 10))
            .filter((value) => !Number.isNaN(value));
        let nextNumber = numbers.length ? Math.max(...numbers) + 1 : 1;
        const actorName = actor?.name ?? actor?.email ?? 'Operator';
        const tourName = parent.tourName ?? parent.tour?.name ?? null;
        const created = await this.prisma.$transaction(async (tx) => {
            if (detachAssignmentId) {
                await tx.booking.update({
                    where: { id: parent.id },
                    data: {
                        assignmentId: null,
                        paxSequence: 0,
                        status: client_1.BookingStatus.PENDING,
                    },
                });
                await tx.assignment.delete({ where: { id: detachAssignmentId } });
            }
            const rows = [];
            for (let index = 0; index < buses.length; index += 1) {
                const bus = buses[index];
                const busPax = Number(bus.pax ?? 0);
                const code = `Priv Bus - ${nextNumber++}`;
                const bookingRef = `${parent.bookingRef}-B${index + 1}`;
                const assignment = await tx.assignment.create({
                    data: {
                        code,
                        startDate,
                        endDate,
                        status: client_1.AssignmentStatus.PENDING,
                        origin: client_1.AssignmentOrigin.MANUAL,
                        executionMode,
                        groupRef: parent.bookingRef,
                        tourType: type,
                        tourName,
                        durationDays,
                        totalPax: busPax,
                        guideId: executionMode === client_1.AssignmentExecutionMode.COMPANY_DRIVER_ONLY
                            ? null
                            : (bus.guideId ?? null),
                        createdWho: actorName,
                        tripNotes: bus.note?.trim() || `Private group bus for ${parent.bookingRef}`,
                    },
                });
                const child = await tx.booking.create({
                    data: {
                        bookingRef,
                        channel: parent.channel,
                        status: client_1.BookingStatus.ASSIGNED,
                        tourId: parent.tourId,
                        source: 'private-group',
                        startingDate: parent.startingDate,
                        departureTime: parent.departureTime,
                        customerName: parent.customerName,
                        hotelName: parent.hotelName,
                        phone: parent.phone,
                        mail: parent.mail,
                        address: parent.address,
                        latitude: parent.latitude,
                        longitude: parent.longitude,
                        totalPax: busPax,
                        paxDetail: parent.paxDetail,
                        tourType: type,
                        tourName,
                        payment: client_1.PaymentStatus.PAID,
                        totalAmount: new client_1.Prisma.Decimal(0),
                        currency: parent.currency,
                        notes: `Group child of ${parent.bookingRef}${bus.note ? ` — ${bus.note}` : ''}`,
                        createdWho: actorName,
                        assignmentId: assignment.id,
                        paxSequence: 1,
                        parentBookingId: parent.id,
                    },
                });
                rows.push({
                    assignmentId: assignment.id,
                    bookingRef: child.bookingRef,
                });
            }
            return rows;
        });
        await this.auditService.log({
            entityType: 'Booking',
            entityId: id,
            action: 'SPLIT_PRIVATE_GROUP',
            afterData: { parentRef: parent.bookingRef, buses: created },
            changedBy: actor?.id,
        });
        return this.findOne(id);
    }
    async update(id, dto, actor) {
        const before = await this.findOne(id);
        if (dto.startingDate != null) {
            this.assertNotPastDeparture(dto.startingDate);
        }
        await this.assertTotalPaxAllowed(dto.tourId ?? before.tourId, dto.tourType ?? before.tourType, dto.totalPax ?? before.totalPax);
        if (before.assignmentId) {
            const assignment = await this.prisma.assignment.findUnique({
                where: { id: before.assignmentId },
                include: { tourReport: true },
            });
            const locked = assignment?.tourReport?.status === 'SUBMITTED' ||
                assignment?.tourReport?.status === 'VERIFIED';
            if (locked && actor?.role !== client_1.RoleType.ADMIN) {
                throw new common_1.BadRequestException('This booking is locked because the tour report has been submitted for verification. Only an administrator can change it; accounting can unlock it by rejecting the report.');
            }
        }
        const { overrideCancelWindow, ...dtoFields } = dto;
        if (dto.status === client_1.BookingStatus.CANCELED &&
            before.status !== client_1.BookingStatus.CANCELED) {
            await this.assertCancelAllowed(before, overrideCancelWindow, actor);
        }
        const data = { ...dtoFields };
        if (dto.hotelId !== undefined) {
            const hotel = await this.resolveHotelForBooking(dto.hotelId, dto.hotelName ?? before.hotelName);
            data.hotelId = hotel?.id ?? null;
            data.hotelCommissionPercent = hotel?.commissionPercent ?? null;
        }
        else if (dto.hotelName !== undefined) {
            const hotel = await this.resolveHotelForBooking(null, dto.hotelName);
            data.hotelId = hotel?.id ?? null;
            data.hotelCommissionPercent = hotel?.commissionPercent ?? null;
        }
        if (dto.startingDate)
            data.startingDate = new Date(dto.startingDate);
        if (data.status === client_1.BookingStatus.ASSIGNED && !before.assignmentId) {
            data.status = client_1.BookingStatus.PENDING;
        }
        const booking = await this.prisma.booking.update({ where: { id }, data });
        await this.auditService.log({
            entityType: 'Booking',
            entityId: id,
            action: 'UPDATE',
            beforeData: before,
            afterData: booking,
        });
        await this.postWrite(booking);
        return booking;
    }
    async resolveHotelForBooking(hotelId, hotelName) {
        const id = (hotelId ?? '').trim();
        if (id) {
            const hotel = await this.prisma.hotel.findFirst({
                where: { id, isActive: true },
            });
            if (!hotel) {
                throw new common_1.BadRequestException('Hotel not found or inactive');
            }
            return hotel;
        }
        const name = (hotelName ?? '').trim();
        if (!name)
            return null;
        return this.prisma.hotel.findFirst({
            where: {
                name: { equals: name, mode: 'insensitive' },
                isActive: true,
            },
        });
    }
    async linkHotelIfMissing(bookingId) {
        const booking = await this.prisma.booking.findUnique({
            where: { id: bookingId },
            select: { id: true, hotelId: true, hotelName: true },
        });
        if (!booking || booking.hotelId)
            return;
        const name = booking.hotelName?.trim();
        if (!name)
            return;
        const hotel = await this.prisma.hotel.findFirst({
            where: {
                name: { equals: name, mode: 'insensitive' },
                isActive: true,
            },
        });
        if (!hotel)
            return;
        await this.prisma.booking.update({
            where: { id: booking.id },
            data: {
                hotelId: hotel.id,
                hotelCommissionPercent: hotel.commissionPercent,
            },
        });
    }
    async assertCancelAllowed(booking, override, actor) {
        const hours = await this.getCancellationWindowHours();
        const deadline = (0, cancellation_1.cancelDeadline)(booking.startingDate, hours);
        if (!deadline)
            return;
        if ((0, system_clock_util_1.systemNowMs)() <= deadline.getTime())
            return;
        if (!override) {
            throw new common_1.BadRequestException(`Cancellation window closed — ${booking.bookingRef} departs on ${booking.startingDate.toISOString()} and can only be cancelled more than ${hours}h before departure (deadline ${deadline.toISOString()}).`);
        }
        if (actor?.role !== client_1.RoleType.ADMIN) {
            throw new common_1.ForbiddenException('Only an administrator can cancel a booking inside the cancellation window');
        }
    }
    async getCancellationWindowHours() {
        const row = await this.prisma.systemSetting.upsert({
            where: { key: BookingService_1.CANCELLATION_WINDOW_KEY },
            update: {},
            create: {
                key: BookingService_1.CANCELLATION_WINDOW_KEY,
                value: String(cancellation_1.CANCEL_WINDOW_HOURS),
            },
        });
        const hours = Number(row.value);
        if (!Number.isFinite(hours) || hours < 0 || hours > 720) {
            return cancellation_1.CANCEL_WINDOW_HOURS;
        }
        return Math.round(hours);
    }
    async updateCancellationWindow(hours, actorId) {
        const before = { hours: await this.getCancellationWindowHours() };
        if (!Number.isFinite(hours) || hours < 0 || hours > 720) {
            throw new common_1.BadRequestException('Cancellation window must be between 0 and 720 hours');
        }
        const value = String(Math.round(hours));
        await this.prisma.systemSetting.upsert({
            where: { key: BookingService_1.CANCELLATION_WINDOW_KEY },
            update: { value },
            create: { key: BookingService_1.CANCELLATION_WINDOW_KEY, value },
        });
        const after = { hours: Number(value) };
        await this.auditService.log({
            entityType: 'SystemSetting',
            entityId: BookingService_1.CANCELLATION_WINDOW_KEY,
            action: 'UPDATE_CANCELLATION_WINDOW',
            beforeData: before,
            afterData: after,
            changedBy: actorId ?? null,
        });
        return after;
    }
    async assertCanPatchBookings(bookingIds, actor) {
        if (actor.permissions?.includes('booking.update'))
            return;
        const bookings = await this.prisma.booking.findMany({
            where: { id: { in: bookingIds } },
            select: { id: true, assignmentId: true },
        });
        if (bookings.length !== bookingIds.length) {
            throw new common_1.NotFoundException('Booking not found');
        }
        const assignmentIds = [
            ...new Set(bookings.map((b) => b.assignmentId).filter((v) => !!v)),
        ];
        if (assignmentIds.length === 0) {
            throw new common_1.ForbiddenException('Booking is not assigned to a bus yet, so it cannot be edited');
        }
        const owned = await this.prisma.assignment.findMany({
            where: {
                id: { in: assignmentIds },
                OR: [{ guideId: actor.id }, { driverId: actor.id }],
            },
            select: { id: true },
        });
        const ownedIds = new Set(owned.map((a) => a.id));
        const blocked = assignmentIds.filter((id) => !ownedIds.has(id));
        if (blocked.length > 0) {
            throw new common_1.ForbiddenException('You can only edit the notes of bookings on trips you are responsible for');
        }
    }
    async updateBatch(items, actor) {
        if (items.length === 0)
            return [];
        await this.assertCanPatchBookings(items.map((i) => i.id), actor);
        const bookings = await this.prisma.booking.findMany({
            where: { id: { in: items.map((i) => i.id) } },
            include: { assignment: { include: { tourReport: true } } },
        });
        for (const booking of bookings) {
            const locked = booking.assignment?.tourReport?.status === 'SUBMITTED' ||
                booking.assignment?.tourReport?.status === 'VERIFIED';
            if (locked && actor?.role !== client_1.RoleType.ADMIN) {
                throw new common_1.BadRequestException(`Booking ${booking.bookingRef} is locked because the tour report has been submitted for verification. Only an administrator can change it; accounting can unlock it by rejecting the report.`);
            }
        }
        const updated = await this.prisma.$transaction(items.map((item) => this.prisma.booking.update({
            where: { id: item.id },
            data: {
                ...(item.notes !== undefined ? { notes: item.notes } : {}),
            },
        })));
        await this.auditService.log({
            entityType: 'Booking',
            entityId: items.map((i) => i.id).join(','),
            action: 'UPDATE_BATCH',
            afterData: { count: items.length },
            changedBy: actor.id,
        });
        for (const b of updated)
            await this.postWrite(b);
        return updated;
    }
    async remove(id, actor) {
        const booking = await this.findOne(id);
        if (booking.assignmentId) {
            const assignment = await this.prisma.assignment.findUnique({
                where: { id: booking.assignmentId },
                select: { tourReport: { select: { status: true } } },
            });
            const locked = assignment?.tourReport?.status === 'SUBMITTED' ||
                assignment?.tourReport?.status === 'VERIFIED';
            if (locked && actor?.role !== client_1.RoleType.ADMIN) {
                throw new common_1.BadRequestException('This booking is locked because the tour report has been submitted for verification. Only an administrator can delete it; accounting can unlock it by rejecting the report.');
            }
        }
        const assignmentId = booking.assignmentId;
        await this.prisma.booking.delete({ where: { id } });
        if (assignmentId) {
            await this.board.cleanupAssignmentIfEmpty(assignmentId);
        }
        await this.auditService.log({
            entityType: 'Booking',
            entityId: id,
            action: 'DELETE',
            beforeData: {
                bookingRef: booking.bookingRef,
                payments: (booking.payments ?? []).map((payment) => ({
                    id: payment.id,
                    method: payment.method,
                    payerType: payment.payerType,
                    status: payment.status,
                    provider: payment.provider,
                    providerOrderId: payment.providerOrderId,
                    providerCaptureId: payment.providerCaptureId,
                    amount: payment.amount,
                    currency: payment.currency,
                    paidAt: payment.paidAt,
                    note: payment.note,
                })),
            },
        });
        return { message: 'Booking deleted' };
    }
};
exports.BookingService = BookingService;
exports.BookingService = BookingService = BookingService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService,
        booking_normalizer_service_1.BookingNormalizerService,
        assignment_board_service_1.AssignmentBoardService,
        assignment_queue_1.AssignmentQueue,
        mail_service_1.MailService,
        dispatch_policy_service_1.DispatchPolicyService])
], BookingService);
//# sourceMappingURL=booking.service.js.map