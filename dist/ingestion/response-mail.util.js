"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isResponseEmail = isResponseEmail;
exports.isSentMailOnly = isSentMailOnly;
const REPLY_SUBJECT = /^\s*(re|aw|sv|res|odp)\s*:/i;
const FWD_SUBJECT = /^\s*(fwd?|fw)\s*:/i;
function strippedForwardSubject(subject) {
    let s = subject ?? '';
    while (FWD_SUBJECT.test(s))
        s = s.replace(FWD_SUBJECT, '');
    return s.trim();
}
function isForwardedOriginal(subject) {
    if (!FWD_SUBJECT.test(subject ?? ''))
        return false;
    return !REPLY_SUBJECT.test(strippedForwardSubject(subject ?? ''));
}
function isResponseEmail(mail) {
    const autoSubmitted = (mail.autoSubmitted ?? '').trim().toLowerCase();
    if (autoSubmitted.startsWith('auto-replied'))
        return true;
    if ((mail.xAutoreply ?? '').trim())
        return true;
    if ((mail.xAutorespond ?? '').trim())
        return true;
    if (REPLY_SUBJECT.test(mail.subject ?? ''))
        return true;
    if ((mail.inReplyTo ?? '').trim() && !isForwardedOriginal(mail.subject ?? '')) {
        return true;
    }
    return false;
}
function isSentMailOnly(mail) {
    const labels = mail.labelIds ?? [];
    return labels.includes('SENT') && !labels.includes('INBOX');
}
//# sourceMappingURL=response-mail.util.js.map