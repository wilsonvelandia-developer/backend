/**
 * MercadoPago Adapter.
 * Supports: PSE, tarjetas, Nequi, puntos de pago, cuotas sin interés.
 * Uses Checkout Pro (preference API) for redirect flow.
 *
 * @see https://www.mercadopago.com.co/developers/es/docs/checkout-pro
 */
import { createHmac } from 'crypto';
import type { PaymentGatewayAdapter, CheckoutRequest, CheckoutResponse, TransactionStatus, WebhookValidationResult } from '../gateway.interface.js';

export interface MercadoPagoConfig {
  accessToken: string;
  publicKey: string;
  webhookSecret: string;
  isSandbox: boolean;
}

export class MercadoPagoAdapter implements PaymentGatewayAdapter {
  readonly providerName = 'mercadopago';
  private readonly baseUrl = 'https://api.mercadopago.com';

  constructor(private readonly config: MercadoPagoConfig) {}

  async createCheckout(request: CheckoutRequest): Promise<CheckoutResponse> {
    // Create a Checkout Pro preference
    const preference = {
      items: [{
        title: request.description ?? 'Pago OlimpicApp',
        quantity: 1,
        unit_price: request.amountInCents / 100,
        currency_id: request.currency,
      }],
      payer: {
        email: request.customerEmail,
        name: request.customerName ?? undefined,
      },
      external_reference: request.reference,
      back_urls: {
        success: request.redirectUrl ?? '',
        failure: request.redirectUrl ?? '',
        pending: request.redirectUrl ?? '',
      },
      auto_return: 'approved',
      notification_url: request.metadata?.['webhookUrl'] as string ?? undefined,
    };

    const response = await fetch(`${this.baseUrl}/checkout/preferences`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${this.config.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(preference),
    });

    const result = await response.json() as { id: string; init_point: string; sandbox_init_point: string };
    const checkoutUrl = this.config.isSandbox ? result.sandbox_init_point : result.init_point;

    return {
      widgetData: {
        preferenceId: result.id,
        publicKey: this.config.publicKey,
        checkoutUrl,
      },
      checkoutUrl,
      reference: request.reference,
      provider: this.providerName,
    };
  }

  async getTransactionStatus(paymentId: string): Promise<TransactionStatus> {
    const response = await fetch(`${this.baseUrl}/v1/payments/${paymentId}`, {
      headers: { 'Authorization': `Bearer ${this.config.accessToken}` },
    });
    const data = await response.json() as { id: number; external_reference: string; status: string; transaction_amount: number; currency_id: string; payment_method_id: string; status_detail: string };

    const statusMap: Record<string, TransactionStatus['status']> = {
      approved: 'APPROVED', rejected: 'DECLINED', pending: 'PENDING',
      in_process: 'PENDING', cancelled: 'VOIDED', refunded: 'VOIDED',
    };

    return {
      id: String(data.id),
      reference: data.external_reference,
      status: statusMap[data.status] ?? 'PENDING',
      amountInCents: Math.round(data.transaction_amount * 100),
      currency: data.currency_id,
      paymentMethod: data.payment_method_id,
      providerTransactionId: String(data.id),
      statusMessage: data.status_detail,
    };
  }

  async validateWebhook(headers: Record<string, string>, body: unknown): Promise<WebhookValidationResult> {
    const data = body as { type: string; data: { id: string }; action: string };
    if (!data?.data?.id || data.type !== 'payment') return { isValid: false };

    // Validate HMAC signature (x-signature header)
    const xSignature = headers['x-signature'] ?? '';
    const xRequestId = headers['x-request-id'] ?? '';

    if (this.config.webhookSecret && xSignature) {
      // MercadoPago v2 signature: HMAC-SHA256
      const parts = xSignature.split(',');
      const tsEntry = parts.find((p) => p.trim().startsWith('ts='));
      const hashEntry = parts.find((p) => p.trim().startsWith('v1='));
      const ts = tsEntry?.split('=')?.[1] ?? '';
      const hash = hashEntry?.split('=')?.[1] ?? '';

      const manifest = `id:${data.data.id};request-id:${xRequestId};ts:${ts};`;
      const computed = createHmac('sha256', this.config.webhookSecret).update(manifest).digest('hex');
      if (computed !== hash) return { isValid: false };
    }

    // Fetch payment details to get full info
    try {
      const tx = await this.getTransactionStatus(data.data.id);
      return { isValid: true, transactionId: tx.id, reference: tx.reference, status: tx.status, amountInCents: tx.amountInCents };
    } catch {
      return { isValid: true, transactionId: data.data.id, reference: '', status: 'PENDING', amountInCents: 0 };
    }
  }
}
