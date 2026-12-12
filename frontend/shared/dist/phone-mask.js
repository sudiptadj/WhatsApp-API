"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.maskMiddleFourDigits = maskMiddleFourDigits;
/**
 * Masks the exact middle 4 digits of a phone number while keeping any
 * leading '+' prefix and surrounding digits intact.
 *
 * Examples:
 *  - "+919876543210" -> "+9198****3210"  (12 digits: 4 visible + 4 masked + 4 visible)
 *  - "9876543210"    -> "987****210"     (10 digits: 3 visible + 4 masked + 3 visible)
 *  - "+8801712345678"-> "+8801****5678"  (13 digits: 4 visible + 4 masked + 5 visible)
 */
function maskMiddleFourDigits(rawPhone) {
    if (!rawPhone)
        return '';
    const trimmed = rawPhone.trim();
    if (!trimmed)
        return '';
    const digitIndices = [];
    for (let i = 0; i < trimmed.length; i += 1) {
        if (trimmed[i] >= '0' && trimmed[i] <= '9') {
            digitIndices.push(i);
        }
    }
    const totalDigits = digitIndices.length;
    if (totalDigits === 0)
        return trimmed;
    const maskCount = Math.min(4, totalDigits);
    const startDigitIndex = Math.floor((totalDigits - maskCount) / 2);
    const endDigitIndex = startDigitIndex + maskCount; // exclusive
    const chars = trimmed.split('');
    for (let d = startDigitIndex; d < endDigitIndex; d += 1) {
        chars[digitIndices[d]] = '*';
    }
    return chars.join('');
}
