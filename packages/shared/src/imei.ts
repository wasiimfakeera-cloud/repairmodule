/** IMEI rules — checksum/Luhn validation removed per operator request (2026-06-19).
 *  We now accept any plausible IMEI string of digits without verifying the check digit. */

export function luhnCheck(digits: string): boolean {
  // Retained for compatibility (e.g. seeders/tests) but no longer used to gate input.
  if (!/^\d+$/.test(digits)) return false;
  let sum = 0;
  let dbl = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (dbl) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    dbl = !dbl;
  }
  return sum % 10 === 0;
}

export function isValidImei(imei: string): boolean {
  // No checksum: just require a non-empty run of digits of reasonable length.
  return /^\d{14,16}$/.test(imei);
}

/** Compute the Luhn check digit for a 14-digit IMEI body (used by seeders/tests). */
export function luhnCheckDigit(body14: string): number {
  let sum = 0;
  let dbl = true; // position 15 (rightmost of body) is doubled
  for (let i = body14.length - 1; i >= 0; i--) {
    let d = body14.charCodeAt(i) - 48;
    if (dbl) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    dbl = !dbl;
  }
  return (10 - (sum % 10)) % 10;
}

export function makeImei(body14: string): string {
  return body14 + String(luhnCheckDigit(body14));
}

/** Mask an MSISDN for logs — CLAUDE.md rule 10, e.g. 23052971234 → 230****1234. */
export function maskMsisdn(msisdn: string): string {
  if (msisdn.length < 8) return '****';
  return msisdn.slice(0, 3) + '****' + msisdn.slice(-4);
}
