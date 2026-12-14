/**
 * Receipt/Invoice PDF Generator.
 * Generates downloadable PDF receipts (comprobantes de pago) and invoices.
 * Uses a text-based approach compatible with Node.js (no browser dependencies).
 *
 * For production, consider using PDFKit or Puppeteer for richer PDFs.
 * This implementation generates HTML receipts that can be rendered as PDF.
 */

export interface ReceiptData {
  invoiceNumber: string;
  date: string;
  companyName: string;
  companyNit: string;
  companyAddress: string;
  companyPhone: string;
  companyEmail: string;
  customerName: string;
  customerEmail: string;
  customerNit?: string;
  customerDocNumber?: string;
  items: Array<{ description: string; quantity: number; unitPrice: number; taxPercent: number }>;
  subtotal: number;
  taxAmount: number;
  total: number;
  paymentReference?: string;
  paymentMethod?: string;
  notes?: string;
  cufe?: string;
  resolutionInfo?: string;
  isElectronic: boolean;
}

/**
 * Generates an HTML receipt that can be served as a page or converted to PDF.
 */
export function generateReceiptHtml(data: ReceiptData): string {
  const formatCurrency = (amount: number): string =>
    new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(amount);

  const itemRows = data.items.map((item) => {
    const lineTotal = item.quantity * item.unitPrice;
    const lineTax = lineTotal * item.taxPercent / 100;
    return `<tr>
      <td>${item.description}</td>
      <td class="center">${item.quantity}</td>
      <td class="right">${formatCurrency(item.unitPrice)}</td>
      <td class="center">${item.taxPercent}%</td>
      <td class="right">${formatCurrency(lineTotal + lineTax)}</td>
    </tr>`;
  }).join('');

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <title>${data.isElectronic ? 'Factura Electrónica' : 'Comprobante de Pago'} ${data.invoiceNumber}</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: 'Segoe UI', Arial, sans-serif; font-size: 12px; color: #1a1a1a; padding: 20px; max-width: 800px; margin: 0 auto; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 24px; padding-bottom: 16px; border-bottom: 2px solid #2563eb; }
    .company { max-width: 60%; }
    .company h1 { font-size: 18px; color: #2563eb; margin-bottom: 4px; }
    .company p { font-size: 11px; color: #666; line-height: 1.4; }
    .invoice-info { text-align: right; }
    .invoice-info h2 { font-size: 14px; color: #2563eb; margin-bottom: 4px; }
    .invoice-info p { font-size: 11px; color: #333; }
    .invoice-number { font-size: 16px; font-weight: bold; color: #1a1a1a; }
    .section { margin-bottom: 16px; }
    .section-title { font-size: 11px; font-weight: bold; text-transform: uppercase; color: #666; margin-bottom: 4px; letter-spacing: 0.5px; }
    .customer-info { background: #f8fafc; padding: 12px; border-radius: 6px; }
    .customer-info p { font-size: 11px; line-height: 1.5; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 16px; }
    thead th { background: #2563eb; color: #fff; padding: 8px 12px; font-size: 11px; text-align: left; }
    tbody td { padding: 8px 12px; border-bottom: 1px solid #e2e8f0; font-size: 11px; }
    .center { text-align: center; }
    .right { text-align: right; }
    .totals { display: flex; justify-content: flex-end; }
    .totals-table { width: 250px; }
    .totals-table tr td { padding: 4px 8px; font-size: 11px; }
    .totals-table .total-row { font-weight: bold; font-size: 14px; border-top: 2px solid #2563eb; }
    .footer { margin-top: 24px; padding-top: 12px; border-top: 1px solid #e2e8f0; font-size: 10px; color: #666; text-align: center; }
    .cufe { font-family: monospace; font-size: 8px; word-break: break-all; color: #999; margin-top: 8px; }
    .resolution { font-size: 9px; color: #666; margin-top: 4px; }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 4px; font-size: 10px; font-weight: bold; }
    .badge-electronic { background: #d1fae5; color: #065f46; }
    .badge-receipt { background: #dbeafe; color: #1e40af; }
    @media print { body { padding: 0; } .no-print { display: none; } }
  </style>
</head>
<body>
  <div class="header">
    <div class="company">
      <h1>${data.companyName}</h1>
      <p>NIT: ${data.companyNit}</p>
      <p>${data.companyAddress}</p>
      <p>Tel: ${data.companyPhone} | ${data.companyEmail}</p>
    </div>
    <div class="invoice-info">
      <span class="badge ${data.isElectronic ? 'badge-electronic' : 'badge-receipt'}">${data.isElectronic ? 'FACTURA ELECTRÓNICA' : 'COMPROBANTE DE PAGO'}</span>
      <p class="invoice-number">${data.invoiceNumber}</p>
      <p>Fecha: ${data.date}</p>
      ${data.paymentReference ? `<p>Ref. pago: ${data.paymentReference}</p>` : ''}
      ${data.paymentMethod ? `<p>Método: ${data.paymentMethod}</p>` : ''}
    </div>
  </div>

  <div class="section">
    <div class="section-title">Datos del cliente</div>
    <div class="customer-info">
      <p><strong>${data.customerName}</strong></p>
      ${data.customerNit ? `<p>NIT/CC: ${data.customerNit}</p>` : (data.customerDocNumber ? `<p>Doc: ${data.customerDocNumber}</p>` : '')}
      <p>Email: ${data.customerEmail}</p>
    </div>
  </div>

  <div class="section">
    <table>
      <thead><tr><th>Descripción</th><th class="center">Cant.</th><th class="right">Valor Unit.</th><th class="center">IVA</th><th class="right">Total</th></tr></thead>
      <tbody>${itemRows}</tbody>
    </table>
  </div>

  <div class="totals">
    <table class="totals-table">
      <tr><td>Subtotal:</td><td class="right">${formatCurrency(data.subtotal)}</td></tr>
      <tr><td>IVA (19%):</td><td class="right">${formatCurrency(data.taxAmount)}</td></tr>
      <tr class="total-row"><td>TOTAL:</td><td class="right">${formatCurrency(data.total)}</td></tr>
    </table>
  </div>

  ${data.notes ? `<div class="section"><div class="section-title">Observaciones</div><p>${data.notes}</p></div>` : ''}

  <div class="footer">
    ${data.isElectronic && data.cufe ? `<p class="cufe">CUFE: ${data.cufe}</p>` : ''}
    ${data.resolutionInfo ? `<p class="resolution">${data.resolutionInfo}</p>` : ''}
    <p>Documento generado por OlimpicApp — ${new Date().toISOString()}</p>
  </div>
</body>
</html>`;
}
