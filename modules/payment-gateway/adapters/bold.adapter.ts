/**
 * Bold Adapter.
 * Supports: Tarjetas crédito/débito, Nequi, Daviplata, PSE.
 * Uses Bold's Payment Link API for checkout flow.
 *
 * @see https://developers.bold.co/
 */
import { createHmac } from 'crypto';
import type { PaymentGatewayAdapter, CheckoutRequest, CheckoutResponse, TransactionStatus, WebhookValidationResult } from '../gateway.interface.js';

export interface BoldConfig {
  apiKey: string;
  secretKey: string;
  isSandbox: boolean;
}

export class BoldAdapter implements PaymentGatewayAdapter {
  readonly providerName = 'bold';
  private readonly baseUrl: string;

  constructor(private readonly config: BoldConfig) {
    this.baseUrl = config.isSandbox
      ? 'https://api.sandbox.bold.co'
      : 'https://api.bold.co';
  }

  async createCheckout(request: CheckoutRequest): Promise<CheckoutResponse> {
    // Bold Payment Link API
    const payload = {
      amount: {
        currency: request.currency,
        total_amount: request.amountInCents / 100,
      },
      payment_method: ['CARD', 'PSE', 'NEQUI', 'DAVIPLATA'],
      description: request.description ?? 'Pago OlimpicApp',
      order_reference: request.reference,
      payer: {
        email: request.customerEmail,
        name: request.customerName ?? undefined,
        phone: request.customerPhone ?? undefined,
        document_number: request.customerDocId ?? undefined,
      },
      redirect_url: request.redirectUrl ?? '',
    };

    const response = await fetch(`${this.baseUrl}/online/link/v1`, {
      method: 'POST',
      headers: {
        'Authorization': `Basic ${Buffer.from(`${this.config.apiKey}:${this.config.secretKey}`).toString('base64')}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    const result = await response.json() as { payment_link: string; id: string };

    return {
      widgetData: { paymentLinkId: result.id, paymentUrl: result.payment_link },
      checkoutUrl: result.payment_link,
      reference: request.reference,
      provider: this.providerName,
    };
  }

  async getTransactionStatus(transactionId: string): Promise<TransactionStatus> {
    const response = await fetch(`${this.baseUrl}/online/transaction/v1/${transactionId}`, {
      headers: {
        'Authorization': `Basic ${Buffer.from(`${this.config.apiKey}:${this.config.secretKey}`).toString('base64')}`,
      },
    });
    const data = await response.json() as { id: string; order_reference: string; status: string; amount: { total_amount: number; currency: string }; payment_method: string; status_message: string };

    const statusMap: Record<string, TransactionStatus['status']> = {
      APPROVED: 'APPROVED', REJECTED: 'DECLINED', PENDING: 'PENDING',
      FAILED: 'ERROR', VOIDED: 'VOIDED', EXPIRED: 'EXPIRED',
    };

    return {
      id: data.id,
      reference: data.order_reference,
      status: statusMap[data.status] ?? 'PENDING',
      amountInCents: Math.round(data.amount.total_amount * 100),
      currency: data.amount.currency,
      paymentMethod: data.payment_method,
      providerTransactionId: data.id,
      statusMessage: data.status_message,
    };
  }

  async validateWebhook(headers: Record<string, string>, body: unknown): Promise<WebhookValidationResult> {
    const payload = body as { id: string; order_reference: string; status: string; amount: { total_amount: number } };
    if (!payload?.id) return { isValid: false };

    // Bold webhook signature validation (HMAC-SHA256 of body with secret)
    const signature = headers['x-bold-signature'] ?? headers['bold-signature'] ?? '';
    if (this.config.secretKey && signature) {
      const computed = createHmac('sha256', this.config.secretKey).update(JSON.stringify(body)).digest('hex');
      if (computed !== signature) return { isValid: false };
    }

    return {
      isValid: true,
      transactionId: payload.id,
      reference: payload.order_reference,
      status: payload.status === 'APPROVED' ? 'APPROVED' : payload.status === 'REJECTED' ? 'DECLINED' : 'PENDING',
      amountInCents: Math.round((payload.amount?.total_amount ?? 0) * 100),
    };
  }
}
