/**
 * Masks the exact middle 4 digits of a phone number while keeping any
 * leading '+' prefix and surrounding digits intact.
 *
 * Examples:
 *  - "+919876543210" -> "+9198****3210"  (12 digits: 4 visible + 4 masked + 4 visible)
 *  - "9876543210"    -> "987****210"     (10 digits: 3 visible + 4 masked + 3 visible)
 *  - "+8801712345678"-> "+8801****5678"  (13 digits: 4 visible + 4 masked + 5 visible)
 */
export declare function maskMiddleFourDigits(rawPhone: string | null | undefined): string;
