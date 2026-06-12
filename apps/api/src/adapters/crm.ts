/**
 * Emtel CRM (Huawei CBS) customer lookup over SOAP — QueryCustomerInfo by MSISDN.
 * Returns a normalized, repair-relevant subset; never throws on "not found".
 */
import { config } from '../config.js';
import { logger } from '../logger.js';
import { maskMsisdn } from '@rms/shared';

export interface CrmCustomer {
  found: boolean;
  msisdn: string;
  fullName: string | null;
  email: string | null;
  customerType: 'INDIVIDUAL' | 'CORPORATE';
  corporateName: string | null;
  brn: string | null;
  crmCustId: string | null;
  subscriberKey: string | null;
  address: string | null;
  accountType: string | null; // Prepaid / Postpaid
  status: string | null; // Active / Inactive / ...
  resultDesc?: string;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .trim();
}

/** First value of <ns:Tag>…</ns:Tag> (namespace-agnostic). */
function tag(xml: string, name: string): string | null {
  const m = xml.match(new RegExp(`<(?:\\w+:)?${name}>([^<]*)</(?:\\w+:)?${name}>`));
  return m ? decodeEntities(m[1]!) : null;
}

/** Value of a Code/Value property pair (CustProperty / SubProperty / IndividualProperty). */
function prop(xml: string, code: string): string | null {
  const m = xml.match(
    new RegExp(`<(?:\\w+:)?Code>${code}</(?:\\w+:)?Code>\\s*<(?:\\w+:)?Value>([^<]*)</(?:\\w+:)?Value>`),
  );
  return m ? decodeEntities(m[1]!) : null;
}

const PAYMENT_MODE: Record<string, string> = { '0': 'Prepaid', '1': 'Postpaid' };
const SUB_STATUS: Record<string, string> = { '1': 'Idle', '2': 'Active', '3': 'Suspended', '4': 'Pre-active', '6': 'Deactivated' };

function buildRequest(primaryIdentity: string): string {
  const seq = `${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}${Math.floor(Math.random() * 1000)}`;
  return `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:bcs="http://www.huawei.com/bme/cbsinterface/bcservices" xmlns:cbs="http://www.huawei.com/bme/cbsinterface/cbscommon" xmlns:bcc="http://www.huawei.com/bme/cbsinterface/bccommon">
<soapenv:Header/><soapenv:Body>
<bcs:QueryCustomerInfoRequestMsg><RequestHeader>
<cbs:Version>1</cbs:Version><cbs:BusinessCode>QueryCustInfo</cbs:BusinessCode>
<cbs:MessageSeq>${seq}</cbs:MessageSeq>
<cbs:OwnershipInfo><cbs:BEID>${config.crm.beid}</cbs:BEID></cbs:OwnershipInfo>
<cbs:AccessSecurity><cbs:LoginSystemCode>${config.crm.login}</cbs:LoginSystemCode>
<cbs:Password>${config.crm.password}</cbs:Password>
<cbs:RemoteIP>${config.crm.remoteIp}</cbs:RemoteIP></cbs:AccessSecurity></RequestHeader>
<QueryCustomerInfoRequest><bcs:QueryObj><bcs:SubAccessCode>
<bcc:PrimaryIdentity>${primaryIdentity}</bcc:PrimaryIdentity>
</bcs:SubAccessCode></bcs:QueryObj><bcs:QueryMode>2</bcs:QueryMode>
<bcs:CustomerMask>0000</bcs:CustomerMask><bcs:AccountMask>00</bcs:AccountMask>
<bcs:SubscriberMask>111111111010</bcs:SubscriberMask><bcs:GroupMask>00000</bcs:GroupMask>
</QueryCustomerInfoRequest></bcs:QueryCustomerInfoRequestMsg></soapenv:Body></soapenv:Envelope>`;
}

/** Strip a Mauritius country code so the CRM sees the bare local number. */
export function normalizeMsisdn(input: string): string {
  const digits = input.replace(/\D/g, '');
  return digits.startsWith('230') && digits.length > 8 ? digits.slice(3) : digits;
}

export async function queryCustomerByMsisdn(rawMsisdn: string): Promise<CrmCustomer> {
  const local = normalizeMsisdn(rawMsisdn);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), config.crm.timeoutMs);
  try {
    const res = await fetch(config.crm.url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: '' },
      body: buildRequest(local),
      signal: ctrl.signal,
    });
    const xml = await res.text();
    const resultCode = tag(xml, 'ResultCode');
    const resultDesc = tag(xml, 'ResultDesc') ?? undefined;

    if (resultCode !== '0') {
      logger.info({ msisdn: maskMsisdn(local), resultCode }, 'CRM lookup: not found');
      return {
        found: false,
        msisdn: local,
        fullName: null, email: null, customerType: 'INDIVIDUAL', corporateName: null,
        brn: null, crmCustId: null, subscriberKey: null, address: null, accountType: null, status: null,
        resultDesc,
      };
    }

    const brn = prop(xml, 'CN_ET_BRNNo');
    const masterName = prop(xml, 'CN_ET_MasterFIRSTNAME');
    const firstName = tag(xml, 'FirstName');
    const isCorporate = Boolean(brn);
    const name = masterName || firstName;

    const addr = [tag(xml, 'Address1'), tag(xml, 'Address3'), tag(xml, 'Address4'), tag(xml, 'Address5')]
      .filter(Boolean)
      .join(', ') || null;

    // Subscriber status sits right after NetworkType; fall back to first Status tag.
    const subStatus = xml.match(/<(?:\w+:)?NetworkType>\d+<\/(?:\w+:)?NetworkType>\s*<(?:\w+:)?Status>(\d+)<\/(?:\w+:)?Status>/);
    const statusCode = subStatus?.[1] ?? tag(xml, 'Status');

    logger.info({ msisdn: maskMsisdn(local), corporate: isCorporate }, 'CRM lookup: found');
    return {
      found: true,
      msisdn: local,
      fullName: name,
      email: tag(xml, 'Email'),
      customerType: isCorporate ? 'CORPORATE' : 'INDIVIDUAL',
      corporateName: isCorporate ? name : null,
      brn,
      crmCustId: prop(xml, 'CN_EmtelCRMcustid'),
      subscriberKey: tag(xml, 'SubscriberKey'),
      address: addr,
      accountType: PAYMENT_MODE[tag(xml, 'PaymentMode') ?? ''] ?? null,
      status: statusCode ? (SUB_STATUS[statusCode] ?? `Code ${statusCode}`) : null,
      resultDesc,
    };
  } finally {
    clearTimeout(timer);
  }
}
