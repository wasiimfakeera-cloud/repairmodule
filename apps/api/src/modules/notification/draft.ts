/**
 * On-demand notification drafts — one auto-generated, editable message per key
 * workflow step. Complements the automatic Note_01..06 engine: here a CX/Store/HO
 * agent composes, edits and sends manually (SMS / Email / both) at any moment.
 */
import { getPool, sql } from '../../db/pool.js';
import { RO_STATUS_LABELS } from '@rms/shared';
import type { RoStatus } from '@rms/shared';

export interface RoDraftInfo {
  repair_order_id: number;
  ro_number: string;
  status: RoStatus;
  brand: string;
  model: string;
  store_name: string;
  center_name: string | null;
  full_name: string;
  msisdn: string | null;
  email: string | null;
  customer_type: 'INDIVIDUAL' | 'CORPORATE';
  account_manager_email: string | null;
  /** Repair contact = the channel the repair module communicates on. */
  contact_name: string | null;
  contact_msisdn: string | null;
  contact_email: string | null;
}

export async function loadRoForDraft(id: number): Promise<RoDraftInfo | null> {
  const pool = await getPool();
  const req = pool.request();
  req.input('id', sql.BigInt, id);
  const res = await req.query(`
    SELECT ro.repair_order_id, ro.ro_number, ro.status, d.brand, d.model,
           s.name AS store_name, rc.name AS center_name,
           c.full_name, c.msisdn, c.email, c.customer_type, c.account_manager_email,
           ro.repair_contact_name AS contact_name, ro.repair_contact_msisdn AS contact_msisdn,
           ro.repair_contact_email AS contact_email
    FROM rms.Repair_Order ro
    JOIN rms.Customer c ON c.customer_id = ro.customer_id
    JOIN rms.Device_Master d ON d.device_id = ro.device_id
    JOIN rms.Store s ON s.store_id = ro.store_id
    LEFT JOIN rms.Repair_Center rc ON rc.repair_center_id = ro.repair_center_id
    WHERE ro.repair_order_id = @id`);
  return (res.recordset[0] as RoDraftInfo) ?? null;
}

/** A composer intent is a workflow status, or a special non-status intent. */
export type DraftIntent = RoStatus | 'SC_QUOTATION';

/** Key steps offered in the composer's intent dropdown (label + the intent it represents). */
export const KEY_STEPS: { intent: DraftIntent; label: string }[] = [
  { intent: 'REPAIR_CAPTURED', label: 'Repair request logged' },
  { intent: 'DISPATCHED_TO_HO', label: 'Dispatched to head office' },
  { intent: 'HO_RECEIVED', label: 'Received at head office' },
  { intent: 'UNDER_DIAGNOSIS', label: 'Under diagnostic' },
  { intent: 'UNDER_REPAIR', label: 'Being repaired in-house' },
  { intent: 'REFERRED_TO_SC', label: 'Referred to service centre' },
  { intent: 'AT_SERVICE_CENTER', label: 'At service centre' },
  { intent: 'SC_QUOTATION', label: 'Service centre quotation (attach & email)' },
  { intent: 'QUOTE_SENT', label: 'Quote ready for approval' },
  { intent: 'REPAIRED', label: 'Repaired' },
  { intent: 'EXCHANGE_COMPLETED', label: 'Device replaced (exchange)' },
  { intent: 'AWAITING_CUSTOMER_PICKUP', label: 'Ready for collection' },
  { intent: 'NOT_REPAIRED', label: 'Could not be repaired' },
  { intent: 'CREDIT_NOTE_ISSUED', label: 'Credit note issued' },
  { intent: 'REPAIR_CLOSED', label: 'Repair closed' },
];

/** All valid composer intents (statuses + special intents). */
export const SPECIAL_INTENTS = ['SC_QUOTATION'] as const;

export interface Draft {
  sms: string;
  emailSubject: string;
  emailBody: string;
}

/** Build SMS + email draft text for a given step from RO data. Pure + deterministic. */
export function buildDraft(intent: DraftIntent, ro: RoDraftInfo): Draft {
  // address the repair contact person where one was captured, else the account holder
  const name = ro.contact_name ?? ro.full_name;
  const device = `${ro.brand} ${ro.model}`;
  const refLine = `ref ${ro.ro_number}`;
  const centre = ro.center_name ?? 'our partner service centre';
  const sign = '- Emtel';

  let sms: string;
  let subject: string;
  let lead: string;

  switch (intent) {
    case 'SC_QUOTATION':
      sms = `Dear ${name}, a repair quotation for your ${device} (${refLine}) from ${centre} is ready — please check your email. Payment is made directly to the service centre. ${sign}`;
      subject = `Repair quotation for your ${device} (${ro.ro_number})`;
      lead = `Please find attached the repair quotation for your ${device} from ${centre}.\n\n` +
        `Should you wish to proceed, kindly note that payment is to be made **directly to ${centre}** — not to Emtel. ` +
        `Once the service centre confirms your payment, the repair will proceed and we will keep you updated until your device is ready for collection at our head office.`;
      break;
    case 'REPAIR_CAPTURED':
      sms = `Dear ${name}, your repair request (${refLine}) for your ${device} has been logged at ${ro.store_name}. We will keep you updated. ${sign}`;
      subject = `Repair request ${ro.ro_number} logged`;
      lead = `Your repair request for your ${device} has been logged at ${ro.store_name}. The unit will be sent to our head office for diagnostic.`;
      break;
    case 'DISPATCHED_TO_HO':
      sms = `Dear ${name}, your ${device} (${refLine}) has been dispatched to our head office for diagnostic. ${sign}`;
      subject = `Your device is on its way to our head office (${ro.ro_number})`;
      lead = `Your ${device} has been dispatched from ${ro.store_name} to our head office, where our team will carry out the first diagnostic.`;
      break;
    case 'HO_RECEIVED':
      sms = `Dear ${name}, we have received your ${device} (${refLine}) at our head office. Diagnostic will begin shortly. ${sign}`;
      subject = `Device received at head office (${ro.ro_number})`;
      lead = `We have received your ${device} at our head office. Our team will begin the diagnostic shortly.`;
      break;
    case 'UNDER_DIAGNOSIS':
      sms = `Dear ${name}, your ${device} (${refLine}) is now being diagnosed by our team. ${sign}`;
      subject = `Diagnostic in progress (${ro.ro_number})`;
      lead = `Our team is now diagnosing your ${device}. We will let you know the outcome and next steps as soon as the check is complete.`;
      break;
    case 'UNDER_REPAIR':
      sms = `Dear ${name}, good news — your ${device} (${refLine}) is being repaired by our team. ${sign}`;
      subject = `Repair in progress (${ro.ro_number})`;
      lead = `Good news — your ${device} is being repaired in-house by our team.`;
      break;
    case 'REFERRED_TO_SC':
    case 'AT_SERVICE_CENTER':
      sms = `Dear ${name}, your ${device} (${refLine}) has been referred to ${centre} for specialised repair. We will follow up and keep you posted. ${sign}`;
      subject = `Your device has been referred to a service centre (${ro.ro_number})`;
      lead = `Following our diagnostic, your ${device} has been referred to ${centre} for specialised repair. Our team will coordinate with them and keep you updated until the unit is returned.`;
      break;
    case 'QUOTE_SENT':
      sms = `Dear ${name}, a repair quote for your ${device} (${refLine}) is ready. Please contact us to approve or decline. ${sign}`;
      subject = `Repair quote ready for your approval (${ro.ro_number})`;
      lead = `A repair quote for your ${device} is ready. Please contact us to approve or decline so we can proceed.`;
      break;
    case 'REPAIRED':
      sms = `Dear ${name}, your ${device} (${refLine}) has been repaired and passed our quality check. We will let you know when it is ready to collect. ${sign}`;
      subject = `Your device has been repaired (${ro.ro_number})`;
      lead = `Your ${device} has been repaired and passed our quality check.`;
      break;
    case 'EXCHANGE_COMPLETED':
      sms = `Dear ${name}, your ${device} (${refLine}) has been replaced with a new unit. It will be ready to collect shortly. ${sign}`;
      subject = `Your device has been replaced (${ro.ro_number})`;
      lead = `Your ${device} has been replaced with a new unit under our exchange process.`;
      break;
    case 'AWAITING_CUSTOMER_PICKUP':
      sms = `Dear ${name}, your ${device} (${refLine}) is ready for collection at our head office. Please bring your ID and receipt. ${sign}`;
      subject = `Ready for collection (${ro.ro_number})`;
      lead = `Your ${device} is ready for collection at our head office. Please bring a valid ID and your receipt when you come to collect it.`;
      break;
    case 'NOT_REPAIRED':
      sms = `Dear ${name}, regarding ${ro.ro_number}: unfortunately your ${device} could not be repaired. Please contact us to discuss the available options. ${sign}`;
      subject = `Update on your repair (${ro.ro_number})`;
      lead = `Unfortunately, after assessment your ${device} could not be repaired. Please contact us so we can discuss the available options (exchange, credit note or return).`;
      break;
    case 'CREDIT_NOTE_ISSUED':
      sms = `Dear ${name}, a credit note has been issued for ${ro.ro_number}. Please contact us for details. ${sign}`;
      subject = `Credit note issued (${ro.ro_number})`;
      lead = `A credit note has been issued for your repair ${ro.ro_number}. Please contact us for the details and next steps.`;
      break;
    case 'REPAIR_CLOSED':
      sms = `Dear ${name}, your repair ${ro.ro_number} is now closed. Thank you for choosing Emtel. ${sign}`;
      subject = `Repair ${ro.ro_number} closed`;
      lead = `Your repair ${ro.ro_number} is now closed. Thank you for choosing Emtel.`;
      break;
    default:
      sms = `Dear ${name}, update on your repair ${ro.ro_number}: ${RO_STATUS_LABELS[intent]}. ${sign}`;
      subject = `Update on your repair (${ro.ro_number})`;
      lead = `Update on your repair ${ro.ro_number}: ${RO_STATUS_LABELS[intent]}.`;
  }

  const corporate =
    ro.customer_type === 'CORPORATE' && ro.account_manager_email
      ? `\n\nYour account manager (${ro.account_manager_email}) has been copied on this message.`
      : '';

  const emailBody =
    `Dear ${name},\n\n${lead}\n\nReference: ${ro.ro_number}\nDevice: ${device}${corporate}\n\n` +
    `Kind regards,\nEmtel Repair Services`;

  return { sms, emailSubject: subject, emailBody };
}
