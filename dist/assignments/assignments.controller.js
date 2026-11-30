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
exports.AssignmentsController = void 0;
const common_1 = require("@nestjs/common");
const platform_express_1 = require("@nestjs/platform-express");
const multer_1 = require("multer");
const assignments_service_1 = require("./assignments.service");
const auto_dispatch_cron_1 = require("./auto-dispatch.cron");
const pickup_reminder_cron_1 = require("./pickup-reminder.cron");
const accounting_service_1 = require("../accounting/accounting.service");
const guide_confirmation_service_1 = require("../guide-confirmation/guide-confirmation.service");
const accounting_dto_1 = require("../accounting/dto/accounting.dto");
const assignment_dto_1 = require("./dto/assignment.dto");
const permissions_decorator_1 = require("../common/decorators/permissions.decorator");
const roles_decorator_1 = require("../common/decorators/roles.decorator");
const client_1 = require("@prisma/client");
const current_user_decorator_1 = require("../common/decorators/current-user.decorator");
let AssignmentsController = class AssignmentsController {
    assignmentsService;
    autoDispatchCron;
    pickupReminderCron;
    accountingService;
    guideConfirmation;
    constructor(assignmentsService, autoDispatchCron, pickupReminderCron, accountingService, guideConfirmation) {
        this.assignmentsService = assignmentsService;
        this.autoDispatchCron = autoDispatchCron;
        this.pickupReminderCron = pickupReminderCron;
        this.accountingService = accountingService;
        this.guideConfirmation = guideConfirmation;
    }
    findAll(query, actor) {
        return this.assignmentsService.findAll(query, actor);
    }
    findBoard(actor) {
        return this.assignmentsService.findBoard(actor);
    }
    getBoardMode() {
        return this.assignmentsService.getBoardMode();
    }
    setBoardOrigin(dto) {
        return this.assignmentsService.setBoardOrigin(dto.origin);
    }
    dispatchAllBoard(date, providerIds, actor) {
        if (!date) {
            return this.assignmentsService.dispatchAllBoard(undefined, {
                providerIds,
                actor,
            });
        }
        const parsed = new Date(date);
        if (Number.isNaN(parsed.getTime())) {
            throw new common_1.BadRequestException('Invalid dispatch date');
        }
        return this.assignmentsService.dispatchAllBoard(parsed, {
            providerIds,
            actor,
        });
    }
    getBoardSeal(date) {
        if (!date) {
            throw new common_1.BadRequestException('date=YYYY-MM-DD is required');
        }
        const parsed = new Date(date);
        if (Number.isNaN(parsed.getTime())) {
            throw new common_1.BadRequestException('Invalid date');
        }
        return this.assignmentsService.getSealInfo(date);
    }
    getAutoDispatchSettings() {
        return this.autoDispatchCron.getSettings();
    }
    updateAutoDispatchSettings(dto, actor) {
        return this.autoDispatchCron.updateSettings(dto, actor.id);
    }
    getDispatchWindow() {
        return this.assignmentsService.getDispatchOpenTime();
    }
    updateDispatchWindow(dto, actor) {
        return this.assignmentsService.updateDispatchOpenTime(dto, actor.id);
    }
    getRecallCutoff() {
        return this.assignmentsService.getRecallCutoff();
    }
    getPickupReminderSettings() {
        return this.pickupReminderCron.getSettings();
    }
    updatePickupReminderSettings(dto, actor) {
        return this.pickupReminderCron.updateSettings(dto, actor.id);
    }
    updateRecallCutoff(dto, actor) {
        return this.assignmentsService.updateRecallCutoff(dto, actor.id);
    }
    getBoardCrew() {
        return this.assignmentsService.getBoardCrew();
    }
    getCrewAvailability(from, to) {
        return this.assignmentsService.getCrewAvailability(new Date(from ?? Date.now()), new Date(to ?? Date.now()));
    }
    findMyAssignments(actor) {
        return this.assignmentsService.findMyAssignments(actor);
    }
    confirmGuideAssignment(id, actor) {
        return this.guideConfirmation.confirm(id, actor);
    }
    declineGuideAssignment(id, reason, actor) {
        return this.guideConfirmation.decline(id, actor, reason);
    }
    resendGuideConfirmation(id) {
        return this.guideConfirmation.request(id, { reminder: true });
    }
    findMyCalendar(actor, year, month) {
        return this.assignmentsService.findMyCalendar(actor, year ? +year : undefined, month ? +month : undefined);
    }
    confirmPartner(id, dto, actor) {
        return this.assignmentsService.confirmPartnerHandoff(id, dto, actor);
    }
    returnPartner(id, dto, actor) {
        return this.assignmentsService.returnPartnerHandoff(id, dto, actor);
    }
    findOne(id, actor) {
        return this.assignmentsService.findOne(id, actor);
    }
    updatePickupReminderMode(id, dto, actor) {
        return this.assignmentsService.updatePickupReminderMode(id, dto, actor);
    }
    sendPickupReminder(id, actor) {
        return this.assignmentsService.sendPickupReminder(id, actor);
    }
    create(dto, actor) {
        return this.assignmentsService.create(dto, actor);
    }
    update(id, dto, actor) {
        return this.assignmentsService.update(id, dto, actor);
    }
    updateStatus(id, dto, actor) {
        return this.assignmentsService.updateStatus(id, dto, actor);
    }
    reorderBookings(id, dto, actor) {
        return this.assignmentsService.reorderBookings(id, dto.bookingIds, actor);
    }
    moveBooking(id, bookingId, dto, actor) {
        return this.assignmentsService.moveBooking(id, bookingId, dto.toAssignmentId, actor);
    }
    assignBookings(id, dto, actor) {
        return this.assignmentsService.assignBookings(id, dto, actor);
    }
    removeBooking(id, bookingId, actor) {
        return this.assignmentsService.removeBooking(id, bookingId, actor);
    }
    syncDatesFromBookings(id, actor) {
        return this.assignmentsService.syncDatesFromBookings(id, actor);
    }
    remove(id) {
        return this.assignmentsService.remove(id);
    }
    submitTourReport(id, dto, actor) {
        return this.assignmentsService.submitTourReport(id, dto, actor);
    }
    uploadTourReportImage(id, file, actor) {
        return this.assignmentsService.uploadReportImage(id, file, actor);
    }
    verifyTourReport(id, dto, actor) {
        return this.assignmentsService.verifyTourReport(id, dto, actor);
    }
    tourMoney(id, actor) {
        return this.accountingService.tourMoney(actor, id);
    }
    addTourMoney(id, dto, actor) {
        return this.accountingService.addTourMoney(actor, id, dto);
    }
    deleteTourMoney(id, settlementId, actor) {
        return this.accountingService.deleteTourMoney(actor, id, settlementId);
    }
    finalize(id, dto, actor) {
        return this.assignmentsService.finalize(id, dto, actor);
    }
};
exports.AssignmentsController = AssignmentsController;
__decorate([
    (0, common_1.Get)(),
    (0, permissions_decorator_1.Permissions)('assignment.read'),
    __param(0, (0, common_1.Query)()),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [assignment_dto_1.QueryAssignmentDto, Object]),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "findAll", null);
__decorate([
    (0, common_1.Get)('board'),
    (0, permissions_decorator_1.Permissions)('assignment.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "findBoard", null);
__decorate([
    (0, common_1.Get)('board/mode'),
    (0, permissions_decorator_1.Permissions)('assignment.read'),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "getBoardMode", null);
__decorate([
    (0, common_1.Put)('board/origin'),
    (0, permissions_decorator_1.Permissions)('assignment.update'),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [assignment_dto_1.SetBoardOriginDto]),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "setBoardOrigin", null);
__decorate([
    (0, common_1.Post)('board/dispatch-all'),
    (0, permissions_decorator_1.Permissions)('assignment.update'),
    __param(0, (0, common_1.Body)('date')),
    __param(1, (0, common_1.Body)('providerIds')),
    __param(2, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object, Object]),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "dispatchAllBoard", null);
__decorate([
    (0, common_1.Get)('board/seal'),
    (0, permissions_decorator_1.Permissions)('assignment.read'),
    __param(0, (0, common_1.Query)('date')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "getBoardSeal", null);
__decorate([
    (0, common_1.Get)('board/auto-dispatch'),
    (0, permissions_decorator_1.Permissions)('assignment.read'),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "getAutoDispatchSettings", null);
__decorate([
    (0, common_1.Put)('board/auto-dispatch'),
    (0, permissions_decorator_1.Permissions)('assignment.update'),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [assignment_dto_1.UpdateAutoDispatchDto, Object]),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "updateAutoDispatchSettings", null);
__decorate([
    (0, common_1.Get)('board/dispatch-window'),
    (0, permissions_decorator_1.Permissions)('assignment.read'),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "getDispatchWindow", null);
__decorate([
    (0, common_1.Put)('board/dispatch-window'),
    (0, permissions_decorator_1.Permissions)('assignment.update'),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [assignment_dto_1.UpdateDispatchWindowDto, Object]),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "updateDispatchWindow", null);
__decorate([
    (0, common_1.Get)('board/recall-cutoff'),
    (0, permissions_decorator_1.Permissions)('assignment.read'),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "getRecallCutoff", null);
__decorate([
    (0, common_1.Get)('board/pickup-reminder'),
    (0, permissions_decorator_1.Permissions)('assignment.read'),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "getPickupReminderSettings", null);
__decorate([
    (0, common_1.Put)('board/pickup-reminder'),
    (0, permissions_decorator_1.Permissions)('assignment.update'),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [assignment_dto_1.UpdatePickupReminderSettingsDto, Object]),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "updatePickupReminderSettings", null);
__decorate([
    (0, common_1.Put)('board/recall-cutoff'),
    (0, permissions_decorator_1.Permissions)('assignment.update'),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [assignment_dto_1.UpdateRecallCutoffDto, Object]),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "updateRecallCutoff", null);
__decorate([
    (0, common_1.Get)('board/crew'),
    (0, roles_decorator_1.Roles)(client_1.RoleType.ADMIN, client_1.RoleType.OFFICE),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "getBoardCrew", null);
__decorate([
    (0, common_1.Get)('board/crew/availability'),
    (0, roles_decorator_1.Roles)(client_1.RoleType.ADMIN, client_1.RoleType.OFFICE),
    __param(0, (0, common_1.Query)('from')),
    __param(1, (0, common_1.Query)('to')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String]),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "getCrewAvailability", null);
__decorate([
    (0, common_1.Get)('my-assignments'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "findMyAssignments", null);
__decorate([
    (0, common_1.Post)(':id/guide-confirm'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "confirmGuideAssignment", null);
__decorate([
    (0, common_1.Post)(':id/guide-decline'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)('reason')),
    __param(2, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object, Object]),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "declineGuideAssignment", null);
__decorate([
    (0, common_1.Post)(':id/guide-confirmation/resend'),
    (0, permissions_decorator_1.Permissions)('assignment.update'),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "resendGuideConfirmation", null);
__decorate([
    (0, common_1.Get)('my-calendar'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('year')),
    __param(2, (0, common_1.Query)('month')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String]),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "findMyCalendar", null);
__decorate([
    (0, common_1.Post)(':id/partner-confirm'),
    (0, permissions_decorator_1.Permissions)('assignment.update'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __param(2, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, assignment_dto_1.ConfirmPartnerHandoffDto, Object]),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "confirmPartner", null);
__decorate([
    (0, common_1.Post)(':id/partner-return'),
    (0, permissions_decorator_1.Permissions)('assignment.update'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __param(2, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, assignment_dto_1.ReturnPartnerHandoffDto, Object]),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "returnPartner", null);
__decorate([
    (0, common_1.Get)(':id'),
    (0, permissions_decorator_1.Permissions)('assignment.read'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "findOne", null);
__decorate([
    (0, common_1.Put)(':id/pickup-reminder-mode'),
    (0, permissions_decorator_1.Permissions)('assignment.update'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __param(2, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, assignment_dto_1.UpdatePickupReminderModeDto, Object]),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "updatePickupReminderMode", null);
__decorate([
    (0, common_1.Post)(':id/pickup-reminder'),
    (0, permissions_decorator_1.Permissions)('assignment.update'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "sendPickupReminder", null);
__decorate([
    (0, common_1.Post)(),
    (0, permissions_decorator_1.Permissions)('assignment.create'),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [assignment_dto_1.CreateAssignmentDto, Object]),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "create", null);
__decorate([
    (0, common_1.Put)(':id'),
    (0, permissions_decorator_1.Permissions)('assignment.update'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __param(2, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, assignment_dto_1.UpdateAssignmentDto, Object]),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "update", null);
__decorate([
    (0, common_1.Put)(':id/status'),
    (0, permissions_decorator_1.Permissions)('assignment.update'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __param(2, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, assignment_dto_1.UpdateAssignmentStatusDto, Object]),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "updateStatus", null);
__decorate([
    (0, common_1.Post)(':id/bookings/reorder'),
    (0, permissions_decorator_1.Permissions)('assignment.update'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __param(2, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, assignment_dto_1.ReorderBookingsDto, Object]),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "reorderBookings", null);
__decorate([
    (0, common_1.Put)(':id/bookings/:bookingId/move'),
    (0, permissions_decorator_1.Permissions)('assignment.update'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Param)('bookingId')),
    __param(2, (0, common_1.Body)()),
    __param(3, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String, assignment_dto_1.MoveBookingDto, Object]),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "moveBooking", null);
__decorate([
    (0, common_1.Post)(':id/bookings'),
    (0, permissions_decorator_1.Permissions)('assignment.update'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __param(2, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, assignment_dto_1.AssignBookingsDto, Object]),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "assignBookings", null);
__decorate([
    (0, common_1.Delete)(':id/bookings/:bookingId'),
    (0, permissions_decorator_1.Permissions)('assignment.update'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Param)('bookingId')),
    __param(2, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String, Object]),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "removeBooking", null);
__decorate([
    (0, common_1.Post)(':id/sync-dates'),
    (0, permissions_decorator_1.Permissions)('assignment.update'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "syncDatesFromBookings", null);
__decorate([
    (0, common_1.Delete)(':id'),
    (0, permissions_decorator_1.Permissions)('assignment.delete'),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "remove", null);
__decorate([
    (0, common_1.Post)(':id/tour-report'),
    (0, permissions_decorator_1.AnyPermissions)('assignment.update', 'assignment.tour-report.submit'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __param(2, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, assignment_dto_1.SubmitTourReportDto, Object]),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "submitTourReport", null);
__decorate([
    (0, common_1.Post)(':id/tour-report/images'),
    (0, permissions_decorator_1.AnyPermissions)('assignment.update', 'assignment.tour-report.submit'),
    (0, common_1.UseInterceptors)((0, platform_express_1.FileInterceptor)('file', {
        storage: (0, multer_1.memoryStorage)(),
        limits: { fileSize: 20 * 1024 * 1024 },
    })),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.UploadedFile)()),
    __param(2, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object, Object]),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "uploadTourReportImage", null);
__decorate([
    (0, common_1.Put)(':id/tour-report/verify'),
    (0, permissions_decorator_1.Permissions)('assignment.update'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __param(2, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, assignment_dto_1.VerifyTourReportDto, Object]),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "verifyTourReport", null);
__decorate([
    (0, common_1.Get)(':id/money'),
    (0, permissions_decorator_1.AnyPermissions)('assignment.read', 'assignment.tour-report.submit'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "tourMoney", null);
__decorate([
    (0, common_1.Post)(':id/money'),
    (0, permissions_decorator_1.AnyPermissions)('assignment.read', 'assignment.tour-report.submit'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __param(2, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, accounting_dto_1.CreateSettlementDto, Object]),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "addTourMoney", null);
__decorate([
    (0, common_1.Delete)(':id/money/:settlementId'),
    (0, permissions_decorator_1.AnyPermissions)('assignment.read', 'assignment.tour-report.submit'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Param)('settlementId')),
    __param(2, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String, Object]),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "deleteTourMoney", null);
__decorate([
    (0, common_1.Put)(':id/finalize'),
    (0, permissions_decorator_1.Permissions)('assignment.update'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __param(2, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, assignment_dto_1.FinalizeAssignmentDto, Object]),
    __metadata("design:returntype", void 0)
], AssignmentsController.prototype, "finalize", null);
exports.AssignmentsController = AssignmentsController = __decorate([
    (0, common_1.Controller)('assignments'),
    __metadata("design:paramtypes", [assignments_service_1.AssignmentsService,
        auto_dispatch_cron_1.AutoDispatchCron,
        pickup_reminder_cron_1.PickupReminderCron,
        accounting_service_1.AccountingService,
        guide_confirmation_service_1.GuideConfirmationService])
], AssignmentsController);
//# sourceMappingURL=assignments.controller.js.map