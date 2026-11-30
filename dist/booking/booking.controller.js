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
Object.defineProperty(exports, "__esModule", { value: true });
exports.BookingController = void 0;
const common_1 = require("@nestjs/common");
const throttler_1 = require("@nestjs/throttler");
const booking_service_1 = require("./booking.service");
const booking_dto_1 = require("./dto/booking.dto");
const client_1 = require("@prisma/client");
const permissions_decorator_1 = require("../common/decorators/permissions.decorator");
const current_user_decorator_1 = require("../common/decorators/current-user.decorator");
const public_decorator_1 = require("../common/decorators/public.decorator");
let BookingController = class BookingController {
    bookingService;
    constructor(bookingService) {
        this.bookingService = bookingService;
    }
    findAll(query, actor) {
        return this.bookingService.findAll(query, actor);
    }
    quoteWebsite(dto) {
        return this.bookingService.websiteQuote(dto);
    }
    createWebsite(dto, actor) {
        return this.bookingService.createWebsite(dto, actor);
    }
    guestAccess(dto) {
        return this.bookingService.findGuestBooking(dto.token);
    }
    collectPayment(id, dto, actor) {
        return this.bookingService.collectBookingPayment(id, dto, actor);
    }
    confirmPayment(id, dto, actor) {
        return this.bookingService.confirmBookingPayment(id, dto, actor);
    }
    resendConfirmation(id, actor) {
        return this.bookingService.resendBookingConfirmation(id, actor);
    }
    sendLateAcceptedMail(id, actor) {
        return this.bookingService.sendLateAcceptedMail(id, actor);
    }
    nextRef(tourType) {
        const type = tourType === 'PRIVATE_TOUR'
            ? client_1.TourType.PRIVATE_TOUR
            : tourType === 'GROUP_TOUR'
                ? client_1.TourType.GROUP_TOUR
                : undefined;
        return this.bookingService.previewBookingRef(type);
    }
    createPrivateGroup(id, dto, actor) {
        return this.bookingService.createPrivateGroup(id, dto, actor);
    }
    getCancellationWindow() {
        return this.bookingService
            .getCancellationWindowHours()
            .then((hours) => ({ hours }));
    }
    findMine(actor) {
        return this.bookingService.findMine(actor);
    }
    updateCancellationWindow(dto, actor) {
        return this.bookingService.updateCancellationWindow(dto.hours, actor.id);
    }
    findOne(id) {
        return this.bookingService.findOne(id);
    }
    create(dto, actor) {
        return this.bookingService.create(dto, actor);
    }
    updateBatch(dto, actor) {
        return this.bookingService.updateBatch(dto.items, actor);
    }
    update(id, dto, actor) {
        return this.bookingService.update(id, dto, actor);
    }
    remove(id, actor) {
        return this.bookingService.remove(id, actor);
    }
};
exports.BookingController = BookingController;
__decorate([
    (0, common_1.Get)(),
    (0, permissions_decorator_1.Permissions)('booking.read'),
    __param(0, (0, common_1.Query)()),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [booking_dto_1.QueryBookingDto, Object]),
    __metadata("design:returntype", void 0)
], BookingController.prototype, "findAll", null);
__decorate([
    (0, public_decorator_1.Public)(),
    (0, throttler_1.Throttle)({ default: { limit: 20, ttl: 60000 } }),
    (0, common_1.Post)('website/quote'),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [booking_dto_1.WebsiteQuoteDto]),
    __metadata("design:returntype", void 0)
], BookingController.prototype, "quoteWebsite", null);
__decorate([
    (0, public_decorator_1.Public)(),
    (0, throttler_1.Throttle)({ default: { limit: 8, ttl: 60000 } }),
    (0, common_1.Post)('website'),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [booking_dto_1.CreateWebsiteBookingDto, Object]),
    __metadata("design:returntype", void 0)
], BookingController.prototype, "createWebsite", null);
__decorate([
    (0, public_decorator_1.Public)(),
    (0, throttler_1.Throttle)({ default: { limit: 20, ttl: 60000 } }),
    (0, common_1.Post)('guest/access'),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [booking_dto_1.GuestBookingAccessDto]),
    __metadata("design:returntype", void 0)
], BookingController.prototype, "guestAccess", null);
__decorate([
    (0, common_1.Post)(':id/payment/collect'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __param(2, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, booking_dto_1.CollectBookingPaymentDto, Object]),
    __metadata("design:returntype", void 0)
], BookingController.prototype, "collectPayment", null);
__decorate([
    (0, common_1.Post)(':id/payment/confirm'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __param(2, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, booking_dto_1.ConfirmBookingPaymentDto, Object]),
    __metadata("design:returntype", void 0)
], BookingController.prototype, "confirmPayment", null);
__decorate([
    (0, common_1.Post)(':id/resend-confirmation'),
    (0, permissions_decorator_1.Permissions)('booking.update'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], BookingController.prototype, "resendConfirmation", null);
__decorate([
    (0, common_1.Post)(':id/late-accepted-mail'),
    (0, permissions_decorator_1.Permissions)('booking.update'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], BookingController.prototype, "sendLateAcceptedMail", null);
__decorate([
    (0, common_1.Get)('next-ref'),
    (0, permissions_decorator_1.Permissions)('booking.create'),
    __param(0, (0, common_1.Query)('tourType')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], BookingController.prototype, "nextRef", null);
__decorate([
    (0, common_1.Post)(':id/private-group'),
    (0, permissions_decorator_1.Permissions)('booking.create'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __param(2, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, booking_dto_1.CreatePrivateGroupDto, Object]),
    __metadata("design:returntype", void 0)
], BookingController.prototype, "createPrivateGroup", null);
__decorate([
    (0, common_1.Get)('cancellation-window'),
    (0, permissions_decorator_1.Permissions)('booking.read'),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], BookingController.prototype, "getCancellationWindow", null);
__decorate([
    (0, common_1.Get)('mine'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], BookingController.prototype, "findMine", null);
__decorate([
    (0, common_1.Put)('cancellation-window'),
    (0, permissions_decorator_1.Permissions)('booking.update'),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [booking_dto_1.UpdateCancellationWindowDto, Object]),
    __metadata("design:returntype", void 0)
], BookingController.prototype, "updateCancellationWindow", null);
__decorate([
    (0, common_1.Get)(':id'),
    (0, permissions_decorator_1.Permissions)('booking.read'),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], BookingController.prototype, "findOne", null);
__decorate([
    (0, common_1.Post)(),
    (0, permissions_decorator_1.Permissions)('booking.create'),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [booking_dto_1.CreateBookingDto, Object]),
    __metadata("design:returntype", void 0)
], BookingController.prototype, "create", null);
__decorate([
    (0, common_1.Put)('batch'),
    (0, permissions_decorator_1.AnyPermissions)('booking.update', 'booking.note.update'),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [booking_dto_1.BatchUpdateBookingsDto, Object]),
    __metadata("design:returntype", void 0)
], BookingController.prototype, "updateBatch", null);
__decorate([
    (0, common_1.Put)(':id'),
    (0, permissions_decorator_1.Permissions)('booking.update'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __param(2, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, booking_dto_1.UpdateBookingDto, Object]),
    __metadata("design:returntype", void 0)
], BookingController.prototype, "update", null);
__decorate([
    (0, common_1.Delete)(':id'),
    (0, permissions_decorator_1.Permissions)('booking.delete'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], BookingController.prototype, "remove", null);
exports.BookingController = BookingController = __decorate([
    (0, common_1.Controller)('bookings'),
    __metadata("design:paramtypes", [booking_service_1.BookingService])
], BookingController);
//# sourceMappingURL=booking.controller.js.map