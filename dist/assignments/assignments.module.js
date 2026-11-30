"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.AssignmentsModule = void 0;
const common_1 = require("@nestjs/common");
const assignments_controller_1 = require("./assignments.controller");
const assignments_service_1 = require("./assignments.service");
const auto_dispatch_cron_1 = require("./auto-dispatch.cron");
const tour_reminder_cron_1 = require("./tour-reminder.cron");
const pickup_reminder_cron_1 = require("./pickup-reminder.cron");
const waiting_list_cron_1 = require("./waiting-list.cron");
const dispatch_readiness_cron_1 = require("./dispatch-readiness.cron");
const audit_module_1 = require("../audit/audit.module");
const leaves_module_1 = require("../leaves/leaves.module");
const accounting_module_1 = require("../accounting/accounting.module");
const drive_module_1 = require("../drive/drive.module");
const mail_module_1 = require("../mail/mail.module");
const transport_requests_module_1 = require("../transport-requests/transport-requests.module");
let AssignmentsModule = class AssignmentsModule {
};
exports.AssignmentsModule = AssignmentsModule;
exports.AssignmentsModule = AssignmentsModule = __decorate([
    (0, common_1.Module)({
        imports: [
            audit_module_1.AuditModule,
            leaves_module_1.LeavesModule,
            accounting_module_1.AccountingModule,
            drive_module_1.DriveModule,
            mail_module_1.MailModule,
            transport_requests_module_1.TransportRequestsModule,
        ],
        controllers: [assignments_controller_1.AssignmentsController],
        providers: [
            assignments_service_1.AssignmentsService,
            auto_dispatch_cron_1.AutoDispatchCron,
            tour_reminder_cron_1.TourReminderCron,
            pickup_reminder_cron_1.PickupReminderCron,
            waiting_list_cron_1.WaitingListCron,
            dispatch_readiness_cron_1.DispatchReadinessCron,
        ],
        exports: [assignments_service_1.AssignmentsService],
    })
], AssignmentsModule);
//# sourceMappingURL=assignments.module.js.map