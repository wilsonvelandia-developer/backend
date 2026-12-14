/**
 * Wompi Payment Gateway Service.
 *
 * Integrates with Wompi Colombia for processing payments via:
 * - Widget Checkout (frontend-side, generates integrity signature server-side)
 * - Transactions API (server-side, for advanced flows)
 * - Webhook events (to confirm final transaction status)
 *
 * Supports: PSE, credit/debit cards, Nequi, Bancolombia.
 *
 * @see https://docs.wompi.co/en/docs/colombia/
 */
import { Pool } from 'pg';
import { createHash } from 'crypto';

export interface WompiConfig {
  publicKey: string;
  privateKey: string;
  integritySecret: string;
  eventsSecret: string;
  isSandbox: boolean;
}

export interface CreateTransactionPayload {
  reference: string;
  amountInCents: number;
  currency: string;
  customerEmail: string;
  redirectUrl?: string;
  description?: string;
}

export interface WompiTransaction {
  id: string;
  reference: string;
  status: 'PENDING' | 'APPROVED' | 'DECLINED' | 'VOIDED' | 'ERROR';
  amount_in_cents: number;
  currency: string;
  payment_method_type: string;
  status_message: string;
}

export class WompiService {
  private readonly baseUrl: string;
  private readonly config: WompiConfig;
  private readonly pool: Pool;

  constructor(pool: Pool, config: WompiConfig) {
    this.pool = pool;
    this.config = config;
    this.baseUrl = config.isSandbox
      ? 'https://sandbox.wompi.co/v1'
      : 'https://production.wompi.co/v1';
  }

  /**
   * Generates the integrity signature (SHA-256) for a transaction.
   * Formula: SHA256(reference + amountInCents + currency + integritySecret)
   */
  generateIntegritySignature(reference: string, amountInCents: number, currency: string, expirationTime?: string): string {
    let concatenated = `${reference}${amountInCents}${currency}`;
    if (expirationTime) concatenated += expirationTime;
    concatenated += this.config.integritySecret;
    return createHash('sha256').update(concatenated).digest('hex');
  }

  /**
   * Generates checkout data for the frontend Widget/Web Checkout.
   * The frontend uses this to render the Wompi payment button.
   */
  generateCheckoutData(payload: CreateTransactionPayload): {
    publicKey: string;
    reference: string;
    amountInCents: number;
    currency: string;
    signature: string;
    redirectUrl: string;
    customerEmail: string;
  } {
    const signature = this.generateIntegritySignature(
      payload.reference,
      payload.amountInCents,
      payload.currency,
    );

    return {
      publicKey: this.config.publicKey,
      reference: payload.reference,
      amountInCents: payload.amountInCents,
      currency: payload.currency,
      signature,
      redirectUrl: payload.redirectUrl ?? '',
      customerEmail: payload.customerEmail,
    };
  }

  /**
   * Gets the acceptance token required for API transactions.
   */
  async getAcceptanceToken(): Promise<string> {
    const response = await fetch(`${this.baseUrl}/merchants/${this.config.publicKey}`);
    const data = await response.json() as { data: { presigned_acceptance: { acceptance_token: string } } };
    return data.data.presigned_acceptance.acceptance_token;
  }

  /**
   * Creates a transaction via API (server-side).
   * Used for advanced flows where the merchant controls the payment method.
   */
  async createTransaction(payload: {
    reference: string;
    amountInCents: number;
    currency: string;
    customerEmail: string;
    paymentMethod: Record<string, unknown>;
    acceptanceToken: string;
    ip?: string;
  }): Promise<WompiTransaction> {
    const signature = this.generateIntegritySignature(payload.reference, payload.amountInCents, payload.currency);

    const response = await fetch(`${this.baseUrl}/transactions`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${this.config.privateKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount_in_cents: payload.amountInCents,
        currency: payload.currency,
        customer_email: payload.customerEmail,
        payment_method: payload.paymentMethod,
        reference: payload.reference,
        acceptance_token: payload.acceptanceToken,
        signature,
        ip: payload.ip ?? null,
      }),
    });

    const result = await response.json() as { data: WompiTransaction };
    return result.data;
  }

  /**
   * Checks the status of a transaction by ID.
   */
  async getTransactionStatus(transactionId: string): Promise<WompiTransaction> {
    const response = await fetch(`${this.baseUrl}/transactions/${transactionId}`, {
      headers: { 'Authorization': `Bearer ${this.config.publicKey}` },
    });
    const result = await response.json() as { data: WompiTransaction };
    return result.data;
  }

  /**
   * Validates a Wompi webhook event signature.
   * Wompi sends events with a checksum in the header.
   */
  validateWebhookSignature(eventBody: { signature: { checksum: string; properties: string[] }; data: { transaction: Record<string, unknown> }; event: string; timestamp: number }): boolean {
    // Wompi webhook signature: SHA256(properties values concatenated + timestamp + eventsSecret)
    const properties = eventBody.signature.properties;
    const transaction = eventBody.data.transaction;
    let concatenated = '';
    for (const prop of properties) {
      const parts = prop.split('.');
      let value: unknown = transaction;
      for (const p of parts.slice(1)) { // skip 'transaction' prefix
        value = (value as Record<string, unknown>)?.[p];
      }
      concatenated += String(value ?? '');
    }
    concatenated += String(eventBody.timestamp);
    concatenated += this.config.eventsSecret;

    const computed = createHash('sha256').update(concatenated).digest('hex');
    return computed === eventBody.signature.checksum;
  }

  /**
   * Processes a confirmed payment — updates payment record in DB.
   */
  async processPaymentConfirmation(_transactionId: string, reference: string, status: string, _amountInCents: number): Promise<void> {
    // Update the payment record
    await this.pool.query(
      `UPDATE wompi_transactions SET status = $1, wompi_status = $1, updated_at = NOW() WHERE reference = $2`,
      [status, reference],
    );

    // If APPROVED, also update the related entity (enrollment payment, shop order, etc.)
    if (status === 'APPROVED') {
      // Check if it's a tournament enrollment payment
      if (reference.startsWith('ENROLL-')) {
        const parts = reference.split('-');
        const paymentId = parts.slice(1, -1).join('-'); // Extract payment ID
        await this.pool.query(
          `UPDATE payments SET status = 'confirmed', payment_date = NOW() WHERE id = $1`,
          [paymentId],
        );
      }
      // Check if it's a shop order
      if (reference.startsWith('SHOP-')) {
        const orderId = reference.replace('SHOP-', '').split('-')[0];
        await this.pool.query(
          `UPDATE shop_orders SET status = 'paid' WHERE id = $1`,
          [orderId],
        );
      }
      // Check if it's a subscription payment
      if (reference.startsWith('SUB-')) {
        const userId = reference.replace('SUB-', '').split('-')[0];
        // Extend subscription by 30 days
        await this.pool.query(
          `UPDATE users SET subscription_expires_at = GREATEST(subscription_expires_at, NOW()) + INTERVAL '30 days' WHERE id = $1`,
          [userId],
        );
      }
    }
  }
}
