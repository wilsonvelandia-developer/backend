/**
 * Stripe Adapter.
 * Supports: tarjetas internacionales (Visa, Mastercard, Amex).
 * Uses Stripe Checkout Sessions for redirect flow.
 * Ideal for cobros en USD / torneos internacionales.
 *
 * @see https://docs.stripe.com/payments/checkout
 */
import { createHmac } from 'crypto';
import type { PaymentGatewayAdapter, CheckoutRequest, CheckoutResponse, TransactionStatus, WebhookValidationResult } from '../gateway.interface.js';

export interface StripeConfig {
  secretKey: string;
  publishableKey: string;
  webhookSecret: string;
  isSandbox: boolean;
}

export class StripeAdapter implements PaymentGatewayAdapter {
  readonly providerName = 'stripe';
  private readonly baseUrl = 'https://api.stripe.com/v1';

  constructor(private readonly config: StripeConfig) {}

  async createCheckout(request: CheckoutRequest): Promise<CheckoutResponse> {
    // Create a Stripe Checkout Session
    const params = new URLSearchParams();
    params.append('mode', 'payment');
    params.append('success_url', `${request.redirectUrl ?? ''}?reference=${request.reference}&session_id={CHECKOUT_SESSION_ID}`);
    params.append('cancel_url', request.redirectUrl ?? '');
    params.append('client_reference_id', request.reference);
    params.append('customer_email', request.customerEmail);
    params.append('line_items[0][price_data][currency]', request.currency.toLowerCase());
    params.append('line_items[0][price_data][product_data][name]', request.description ?? 'Pago OlimpicApp');
    params.append('line_items[0][price_data][unit_amount]', String(request.amountInCents));
    params.append('line_items[0][quantity]', '1');
    if (request.metadata) {
      for (const [key, value] of Object.entries(request.metadata)) {
        params.append(`metadata[${key}]`, String(value));
      }
    }

    const response = await fetch(`${this.baseUrl}/checkout/sessions`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${this.config.secretKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
    });

    const session = await response.json() as { id: string; url: string };

    return {
      widgetData: { sessionId: session.id, publishableKey: this.config.publishableKey },
      checkoutUrl: session.url,
      reference: request.reference,
      provider: this.providerName,
    };
  }

  async getTransactionStatus(sessionId: string): Promise<TransactionStatus> {
    const response = await fetch(`${this.baseUrl}/checkout/sessions/${sessionId}`, {
      headers: { 'Authorization': `Bearer ${this.config.secretKey}` },
    });
    const session = await response.json() as { id: string; client_reference_id: string; payment_status: string; amount_total: number; currency: string; payment_intent: string; status: string };

    const statusMap: Record<string, TransactionStatus['status']> = {
      paid: 'APPROVED', unpaid: 'PENDING', no_payment_required: 'APPROVED',
      expired: 'EXPIRED',
    };

    return {
      id: session.id,
      reference: session.client_reference_id,
      status: statusMap[session.payment_status] ?? (session.status === 'expired' ? 'EXPIRED' : 'PENDING'),
      amountInCents: session.amount_total,
      currency: session.currency?.toUpperCase() ?? 'USD',
      paymentMethod: 'card',
      providerTransactionId: session.payment_intent,
      statusMessage: session.payment_status,
    };
  }

  async validateWebhook(headers: Record<string, string>, body: unknown): Promise<WebhookValidationResult> {
    const signature = headers['stripe-signature'] ?? '';
    const rawBody = typeof body === 'string' ? body : JSON.stringify(body);

    if (!signature || !this.config.webhookSecret) return { isValid: false };

    // Parse Stripe signature header
    const elements = signature.split(',');
    const tsEntry = elements.find((e) => e.startsWith('t='));
    const sigEntry = elements.find((e) => e.startsWith('v1='));
    const timestamp = tsEntry?.slice(2) ?? '';
    const expectedSig = sigEntry?.slice(3) ?? '';

    // Compute expected signature
    const signedPayload = `${timestamp}.${rawBody}`;
    const computed = createHmac('sha256', this.config.webhookSecret).update(signedPayload).digest('hex');

    if (computed !== expectedSig) return { isValid: false };

    const event = (typeof body === 'string' ? JSON.parse(body) : body) as { type: string; data: { object: { id: string; client_reference_id: string; payment_status: string; amount_total: number } } };

    if (event.type !== 'checkout.session.completed') return { isValid: true, reference: '', status: 'PENDING' };

    const session = event.data.object;
    return {
      isValid: true,
      transactionId: session.id,
      reference: session.client_reference_id,
      status: session.payment_status === 'paid' ? 'APPROVED' : 'PENDING',
      amountInCents: session.amount_total,
    };
  }
}
