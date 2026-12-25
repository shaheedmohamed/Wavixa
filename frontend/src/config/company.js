export const COMPANY_WHATSAPP_NUMBER = '201035649873';
export const COMPANY_WHATSAPP_DISPLAY = '+20 103 564 9873';
export const COMPANY_WHATSAPP_LOCAL_DISPLAY = '01035649873';

export function companyWhatsAppUrl(message = '') {
  const base = `https://wa.me/${COMPANY_WHATSAPP_NUMBER}`;
  return message ? `${base}?text=${encodeURIComponent(message)}` : base;
}
