/**
 * Wompi Adapter — wraps WompiService into the PaymentGatewayAdapter interface.
 */
import { createHash } from 'crypto';
import type { PaymentGatewayAdapter, CheckoutRequest, CheckoutResponse, TransactionStatus, WebhookValidationResult } from '../gateway.interface.js';

export interface WompiConfig {
  publicKey: string;
  privateKey: string;
  integritySecret: string;
  eventsSecret: string;
  isSandbox: boolean;
}

export class WompiAdapter implements PaymentGatewayAdapter {
  readonly providerName = 'wompi';
  private readonly baseUrl: string;

  constructor(private readonly config: WompiConfig) {
    this.baseUrl = config.isSandbox
      ? 'https://sandbox.wompi.co/v1'
      : 'https://production.wompi.co/v1';
  }

  async createCheckout(request: CheckoutRequest): Promise<CheckoutResponse> {
    const signature = this.generateSignature(request.reference, request.amountInCents, request.currency);
    return {
      widgetData: {
        publicKey: this.config.publicKey,
        currency: request.currency,
        amountInCents: request.amountInCents,
        reference: request.reference,
        signature,
        redirectUrl: request.redirectUrl ?? '',
        customerEmail: request.customerEmail,
        widgetScriptUrl: 'https://checkout.wompi.co/widget.js',
      },
      checkoutUrl: `https://checkout.wompi.co/p/?public-key=${this.config.publicKey}&currency=${request.currency}&amount-in-cents=${request.amountInCents}&reference=${request.reference}&signature:integrity=${signature}`,
      reference: request.reference,
      provider: this.providerName,
    };
  }

  async getTransactionStatus(transactionId: string): Promise<TransactionStatus> {
    const response = await fetch(`${this.baseUrl}/transactions/${transactionId}`, {
      headers: { 'Authorization': `Bearer ${this.config.publicKey}` },
    });
    const result = await response.json() as { data: { id: string; reference: string; status: string; amount_in_cents: number; currency: string; payment_method_type: string; status_message: string } };
    const tx = result.data;
    return {
      id: tx.id,
      reference: tx.reference,
      status: tx.status as TransactionStatus['status'],
      amountInCents: tx.amount_in_cents,
      currency: tx.currency,
      paymentMethod: tx.payment_method_type,
      providerTransactionId: tx.id,
      statusMessage: tx.status_message,
    };
  }

  async validateWebhook(_headers: Record<string, string>, body: unknown): Promise<WebhookValidationResult> {
    const event = body as { signature: { checksum: string; properties: string[] }; data: { transaction: Record<string, unknown> }; timestamp: number };
    if (!event?.signature?.checksum || !event?.data?.transaction) return { isValid: false };

    const properties = event.signature.properties;
    const transaction = event.data.transaction;
    let concatenated = '';
    for (const prop of properties) {
      const parts = prop.split('.');
      let value: unknown = transaction;
      for (const p of parts.slice(1)) { value = (value as Record<string, unknown>)?.[p]; }
      concatenated += String(value ?? '');
    }
    concatenated += String(event.timestamp) + this.config.eventsSecret;
    const computed = createHash('sha256').update(concatenated).digest('hex');

    return {
      isValid: computed === event.signature.checksum,
      transactionId: String(transaction['id'] ?? ''),
      reference: String(transaction['reference'] ?? ''),
      status: String(transaction['status'] ?? ''),
      amountInCents: Number(transaction['amount_in_cents'] ?? 0),
    };
  }

  private generateSignature(reference: string, amountInCents: number, currency: string): string {
    return createHash('sha256').update(`${reference}${amountInCents}${currency}${this.config.integritySecret}`).digest('hex');
  }
}
