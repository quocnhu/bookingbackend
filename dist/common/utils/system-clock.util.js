"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.systemNow = systemNow;
exports.systemNowMs = systemNowMs;
exports.setSystemClock = setSystemClock;
exports.getSystemClockOffsetMs = getSystemClockOffsetMs;
const OFFSET_MS_KEY = 'SYSTEM_CLOCK_OFFSET_MS';
let offsetMs = 0;
const envNow = process.env.FAKE_NOW?.trim();
if (envNow) {
    const parsed = Date.parse(envNow);
    if (Number.isFinite(parsed)) {
        offsetMs = parsed - Date.now();
    }
}
function systemNow() {
    return new Date(Date.now() + offsetMs);
}
function systemNowMs() {
    return Date.now() + offsetMs;
}
function setSystemClock(iso) {
    if (!iso) {
        offsetMs = 0;
        return systemNow();
    }
    const parsed = Date.parse(iso);
    if (!Number.isFinite(parsed)) {
        throw new Error(`Invalid date: ${iso}`);
    }
    offsetMs = parsed - Date.now();
    return systemNow();
}
function getSystemClockOffsetMs() {
    return offsetMs;
}
//# sourceMappingURL=system-clock.util.js.map