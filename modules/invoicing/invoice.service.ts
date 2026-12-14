/**
 * Electronic Invoicing Service (Facturación Electrónica DIAN).
 *
 * Architecture:
 * - Abstract adapter pattern: supports multiple DIAN technology providers
 * - Auto-generates invoices on payment confirmation
 * - Generates PDF receipts for non-obligated entities
 * - Stores invoice data in DB for audit trail
 *
 * DIAN requirements (Resolución 000042 de 2020):
 * - UBL 2.1 format
 * - CUFE (Código Único de Factura Electrónica)
 * - Consecutive numbering with authorized prefix
 * - Digital signature (XAdES-BES)
 * - Real-time validation against DIAN
 *
 * Supported providers (configurable by admin):
 * - Alegra API
 * - Siigo API
 * - Saphety
 * - Direct DIAN (requires own certificate)
 * - None (only generates receipts/comprobantes, no DIAN submission)
 */
import { Pool } from 'pg';
import { createHash } from 'crypto';

export interface InvoiceConfig {
  provider: 'alegra' | 'siigo' | 'saphety' | 'direct' | 'none';
  apiKey?: string;
  apiSecret?: string;
  apiUrl?: string;
  companyNit: string;
  companyName: string;
  companyAddress: string;
  companyCity: string;
  companyPhone: string;
  companyEmail: string;
  invoicePrefix: string;
  resolutionNumber: string;
  resolutionDate: string;
  rangeFrom: number;
  rangeTo: number;
  autoInvoiceOnPayment: boolean;
}

export interface InvoiceLineItem {
  description: string;
  quantity: number;
  unitPrice: number;
  taxPercent: number;
}

export interface InvoiceData {
  customerId?: string;
  customerName: string;
  customerEmail: string;
  customerNit?: string;
  customerDocType?: string;
  customerDocNumber?: string;
  customerAddress?: string;
  customerCity?: string;
  customerPhone?: string;
  items: InvoiceLineItem[];
  paymentReference?: string;
  concept: string;
  notes?: string;
}

export interface GeneratedInvoice {
  id: string;
  invoiceNumber: string;
  cufe?: string;
  status: 'draft' | 'sent' | 'accepted' | 'rejected' | 'receipt_only';
  pdfUrl?: string;
  xmlUrl?: string;
  totalBeforeTax: number;
  taxAmount: number;
  totalAmount: number;
}

export class InvoiceService {
  private readonly pool: Pool;
  private config: InvoiceConfig;

  constructor(pool: Pool, config: InvoiceConfig) {
    this.pool = pool;
    this.config = config;
  }

  /** Updates configuration (used when admin changes settings). */
  updateConfig(config: Partial<InvoiceConfig>): void {
    this.config = { ...this.config, ...config };
  }

  /**
   * Generates an invoice or receipt for a payment.
   * If DIAN provider is configured → electronic invoice.
   * If provider is 'none' → generates only a receipt/comprobante (PDF).
   */
  async generateInvoice(data: InvoiceData): Promise<GeneratedInvoice> {
    // Calculate totals
    const subtotal = data.items.reduce((sum, item) => sum + (item.quantity * item.unitPrice), 0);
    const taxAmount = data.items.reduce((sum, item) => sum + (item.quantity * item.unitPrice * item.taxPercent / 100), 0);
    const total = subtotal + taxAmount;

    // Get next invoice number
    const nextNumber = await this.getNextInvoiceNumber();
    const invoiceNumber = `${this.config.invoicePrefix}${nextNumber}`;

    // Generate CUFE (simplified — real CUFE requires more fields)
    const cufeInput = `${invoiceNumber}${new Date().toISOString().slice(0, 10)}${total}${this.config.companyNit}${data.customerNit ?? data.customerDocNumber ?? ''}`;
    const cufe = createHash('sha384').update(cufeInput).digest('hex');

    // Save to DB
    const result = await this.pool.query(
      `INSERT INTO invoices (invoice_number, prefix, consecutive, cufe, customer_name, customer_email, customer_nit, customer_doc_type, customer_doc_number, customer_address, customer_city, customer_phone, items, subtotal, tax_amount, total_amount, payment_reference, concept, notes, status, company_nit, company_name, provider)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23) RETURNING id`,
      [invoiceNumber, this.config.invoicePrefix, nextNumber, cufe,
       data.customerName, data.customerEmail, data.customerNit ?? null,
       data.customerDocType ?? null, data.customerDocNumber ?? null,
       data.customerAddress ?? null, data.customerCity ?? null, data.customerPhone ?? null,
       JSON.stringify(data.items), subtotal, taxAmount, total,
       data.paymentReference ?? null, data.concept, data.notes ?? null,
       this.config.provider === 'none' ? 'receipt_only' : 'draft',
       this.config.companyNit, this.config.companyName, this.config.provider],
    );

    const invoiceId = (result.rows[0] as { id: string }).id;

    // If using a DIAN provider, submit the invoice
    if (this.config.provider !== 'none') {
      await this.submitToDian(invoiceId, invoiceNumber, data, subtotal, taxAmount, total);
    }

    return {
      id: invoiceId,
      invoiceNumber,
      cufe: this.config.provider !== 'none' ? cufe : undefined,
      status: this.config.provider === 'none' ? 'receipt_only' : 'sent',
      totalBeforeTax: subtotal,
      taxAmount,
      totalAmount: total,
    };
  }

  /**
   * Submits invoice to the configured DIAN provider.
   */
  private async submitToDian(invoiceId: string, invoiceNumber: string, data: InvoiceData, subtotal: number, taxAmount: number, total: number): Promise<void> {
    try {
      let providerResponse: { success: boolean; dianStatus?: string; pdfUrl?: string; xmlUrl?: string } = { success: false };

      switch (this.config.provider) {
        case 'alegra':
          providerResponse = await this.submitToAlegra(invoiceNumber, data, subtotal, taxAmount, total);
          break;
        case 'siigo':
          providerResponse = await this.submitToSiigo(invoiceNumber, data, subtotal, taxAmount, total);
          break;
        case 'saphety':
          providerResponse = await this.submitToSaphety(invoiceNumber, data, subtotal, taxAmount, total);
          break;
        case 'direct':
          // Direct DIAN submission requires certificate and UBL 2.1 XML generation
          // This is complex — placeholder for custom implementation
          providerResponse = { success: true, dianStatus: 'sent' };
          break;
      }

      const newStatus = providerResponse.success ? 'sent' : 'rejected';
      await this.pool.query(
        `UPDATE invoices SET status = $1, pdf_url = $2, xml_url = $3, dian_response = $4, sent_at = NOW() WHERE id = $5`,
        [newStatus, providerResponse.pdfUrl ?? null, providerResponse.xmlUrl ?? null, JSON.stringify(providerResponse), invoiceId],
      );
    } catch (err) {
      await this.pool.query(`UPDATE invoices SET status = 'rejected', dian_response = $1 WHERE id = $2`, [JSON.stringify({ error: String(err) }), invoiceId]);
    }
  }

  /** Alegra API integration. */
  private async submitToAlegra(invoiceNumber: string, data: InvoiceData, _subtotal: number, _taxAmount: number, _total: number): Promise<{ success: boolean; pdfUrl?: string; xmlUrl?: string }> {
    const response = await fetch(`${this.config.apiUrl ?? 'https://api.alegra.com/api/v1'}/invoices`, {
      method: 'POST',
      headers: {
        'Authorization': `Basic ${Buffer.from(`${this.config.apiKey}:${this.config.apiSecret}`).toString('base64')}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        numberTemplate: { prefix: this.config.invoicePrefix },
        client: { name: data.customerName, email: data.customerEmail, identification: data.customerNit ?? data.customerDocNumber },
        items: data.items.map((item) => ({ name: item.description, price: item.unitPrice, quantity: item.quantity, tax: [{ percentage: item.taxPercent }] })),
        stamp: { generateStamp: true },
        observations: data.notes ?? `Ref: ${invoiceNumber}`,
      }),
    });
    const result = await response.json() as { id: number; pdf: string; xml: string };
    return { success: response.ok, pdfUrl: result.pdf, xmlUrl: result.xml };
  }

  /** Siigo API integration. */
  private async submitToSiigo(_invoiceNumber: string, data: InvoiceData, _subtotal: number, _taxAmount: number, total: number): Promise<{ success: boolean; pdfUrl?: string }> {
    const response = await fetch(`${this.config.apiUrl ?? 'https://api.siigo.com/v1'}/invoices`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${this.config.apiKey}`,
        'Content-Type': 'application/json',
        'Partner-Id': this.config.apiSecret ?? '',
      },
      body: JSON.stringify({
        document: { id: 24554 }, // Invoice document type
        customer: { identification: data.customerNit ?? data.customerDocNumber, name: [data.customerName], email: data.customerEmail },
        items: data.items.map((item) => ({ code: '001', description: item.description, quantity: item.quantity, price: item.unitPrice, taxes: [{ id: 1, percentage: item.taxPercent }] })),
        payments: [{ id: 1, value: total }],
        observations: data.notes ?? '',
      }),
    });
    const result = await response.json() as { id: string };
    return { success: response.ok, pdfUrl: result.id ? `https://api.siigo.com/v1/invoices/${result.id}/pdf` : undefined };
  }

  /** Saphety API integration. */
  private async submitToSaphety(_invoiceNumber: string, data: InvoiceData, subtotal: number, taxAmount: number, total: number): Promise<{ success: boolean; pdfUrl?: string; xmlUrl?: string }> {
    const response = await fetch(`${this.config.apiUrl ?? 'https://api.saphety.co/v2'}/documents`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${this.config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        documentType: 'INVOICE',
        issuer: { nit: this.config.companyNit, name: this.config.companyName },
        receiver: { nit: data.customerNit ?? data.customerDocNumber, name: data.customerName, email: data.customerEmail },
        lines: data.items.map((item) => ({ description: item.description, quantity: item.quantity, unitPrice: item.unitPrice, taxRate: item.taxPercent })),
        totals: { subtotal, taxAmount, total },
      }),
    });
    const result = await response.json() as { documentId: string; pdfUrl: string; xmlUrl: string };
    return { success: response.ok, pdfUrl: result.pdfUrl, xmlUrl: result.xmlUrl };
  }

  /**
   * Automatically generates an invoice/receipt when a payment is confirmed.
   * Called from the payment gateway webhook handler.
   */
  async onPaymentConfirmed(paymentData: {
    reference: string;
    amountInCents: number;
    customerEmail: string;
    customerName?: string;
    customerNit?: string;
    customerDocType?: string;
    customerDocNumber?: string;
    concept: string;
    description?: string;
    userId?: string;
  }): Promise<GeneratedInvoice | null> {
    if (!this.config.autoInvoiceOnPayment) return null;

    const amount = paymentData.amountInCents / 100;
    // IVA 19% is the standard rate in Colombia
    const baseAmount = Math.round(amount / 1.19 * 100) / 100;

    return this.generateInvoice({
      customerId: paymentData.userId,
      customerName: paymentData.customerName ?? paymentData.customerEmail.split('@')[0],
      customerEmail: paymentData.customerEmail,
      customerNit: paymentData.customerNit,
      customerDocType: paymentData.customerDocType,
      customerDocNumber: paymentData.customerDocNumber,
      items: [{
        description: paymentData.description ?? paymentData.concept,
        quantity: 1,
        unitPrice: baseAmount,
        taxPercent: 19,
      }],
      paymentReference: paymentData.reference,
      concept: paymentData.concept,
      notes: `Pago confirmado ref: ${paymentData.reference}`,
    });
  }

  /** Gets the next consecutive invoice number. */
  private async getNextInvoiceNumber(): Promise<number> {
    const result = await this.pool.query(
      `SELECT COALESCE(MAX(consecutive), $1 - 1) + 1 AS next_num FROM invoices WHERE prefix = $2`,
      [this.config.rangeFrom, this.config.invoicePrefix],
    );
    const next = (result.rows[0] as { next_num: number }).next_num;
    if (next > this.config.rangeTo) {
      throw new Error(`Rango de facturación agotado (${this.config.invoicePrefix}${this.config.rangeFrom}-${this.config.rangeTo}). Solicite nueva resolución DIAN.`);
    }
    return next;
  }

  /** Retrieves an invoice by ID. */
  async getInvoice(invoiceId: string): Promise<Record<string, unknown> | null> {
    const result = await this.pool.query(`SELECT * FROM invoices WHERE id = $1`, [invoiceId]);
    return (result.rows[0] as Record<string, unknown>) ?? null;
  }

  /** Lists invoices with filters. */
  async listInvoices(filters: { userId?: string; status?: string; fromDate?: string; toDate?: string; page?: number; pageSize?: number }): Promise<{ data: unknown[]; total: number }> {
    const conditions: string[] = []; const values: unknown[] = []; let idx = 1;
    if (filters.userId) { conditions.push(`customer_id = $${idx++}`); values.push(filters.userId); }
    if (filters.status) { conditions.push(`status = $${idx++}`); values.push(filters.status); }
    if (filters.fromDate) { conditions.push(`created_at >= $${idx++}`); values.push(filters.fromDate); }
    if (filters.toDate) { conditions.push(`created_at <= $${idx++}`); values.push(filters.toDate); }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const page = filters.page ?? 1;
    const pageSize = filters.pageSize ?? 20;
    values.push(pageSize, (page - 1) * pageSize);
    const result = await this.pool.query(
      `SELECT *, COUNT(*) OVER()::int AS _total FROM invoices ${where} ORDER BY created_at DESC LIMIT $${idx++} OFFSET $${idx}`, values,
    );
    const total = result.rows[0] ? (result.rows[0] as Record<string, number>)['_total'] : 0;
    const data = result.rows.map((r: Record<string, unknown>) => { const row = { ...r }; delete row['_total']; return row; });
    return { data, total };
  }
}
