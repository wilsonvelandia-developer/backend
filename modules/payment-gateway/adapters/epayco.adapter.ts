/**
 * ePayco Adapter.
 * Supports: PSE, tarjetas, Nequi, Daviplata, Efecty, Baloto.
 * Uses ePayco's Standard Checkout (redirect) and REST API.
 *
 * @see https://docs.epayco.co/
 */
import { createHash } from 'crypto';
import type { PaymentGatewayAdapter, CheckoutRequest, CheckoutResponse, TransactionStatus, WebhookValidationResult } from '../gateway.interface.js';

export interface EPaycoConfig {
  publicKey: string;
  privateKey: string;
  customerId: string;
  secretKey: string;
  isSandbox: boolean;
}

export class EPaycoAdapter implements PaymentGatewayAdapter {
  readonly providerName = 'epayco';
  private readonly baseUrl: string;

  constructor(private readonly config: EPaycoConfig) {
    this.baseUrl = config.isSandbox
      ? 'https://apify.epayco.co'
      : 'https://apify.epayco.co';
  }

  async createCheckout(request: CheckoutRequest): Promise<CheckoutResponse> {
    // ePayco Standard Checkout uses a JS widget with these params
    const checkoutData = {
      key: this.config.publicKey,
      amount: String(request.amountInCents / 100),
      currency: request.currency.toLowerCase(),
      name: request.description ?? 'Pago OlimpicApp',
      description: request.description ?? 'Pago de torneo',
      invoice: request.reference,
      tax: '0',
      taxBase: String(request.amountInCents / 100),
      country: 'CO',
      lang: 'es',
      external: 'false',
      response: request.redirectUrl ?? '',
      confirmation: '', // webhook URL set at provider dashboard
      email: request.customerEmail,
      nameClient: request.customerName ?? '',
      test: this.config.isSandbox ? '1' : '0',
      // ePayco opens its own modal/redirect
      widgetScriptUrl: 'https://checkout.epayco.co/checkout.js',
    };

    return {
      widgetData: checkoutData,
      checkoutUrl: undefined, // ePayco uses in-page widget
      reference: request.reference,
      provider: this.providerName,
    };
  }

  async getTransactionStatus(reference: string): Promise<TransactionStatus> {
    // ePayco transaction query by reference
    const response = await fetch(`${this.baseUrl}/transaction/detail`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Basic ${Buffer.from(`${this.config.customerId}:${this.config.secretKey}`).toString('base64')}`,
      },
      body: JSON.stringify({ filter: { referencePayco: reference } }),
    });
    const result = await response.json() as { data: { x_transaction_id: string; x_ref_payco: string; x_response: string; x_amount: string; x_currency_code: string; x_franchise: string; x_response_reason_text: string } };
    const tx = result.data;

    const statusMap: Record<string, TransactionStatus['status']> = {
      Aceptada: 'APPROVED', Rechazada: 'DECLINED', Pendiente: 'PENDING',
      Fallida: 'ERROR', Reversada: 'VOIDED', Expirada: 'EXPIRED',
    };

    return {
      id: tx.x_ref_payco,
      reference: tx.x_transaction_id,
      status: statusMap[tx.x_response] ?? 'PENDING',
      amountInCents: Math.round(parseFloat(tx.x_amount) * 100),
      currency: tx.x_currency_code?.toUpperCase() ?? 'COP',
      paymentMethod: tx.x_franchise,
      providerTransactionId: tx.x_ref_payco,
      statusMessage: tx.x_response_reason_text,
    };
  }

  async validateWebhook(_headers: Record<string, string>, body: unknown): Promise<WebhookValidationResult> {
    const data = body as Record<string, string>;
    if (!data?.['x_ref_payco']) return { isValid: false };

    // ePayco signature: SHA-256(p_cust_id_cliente + p_key + x_ref_payco + x_transaction_id + x_amount + x_currency_code)
    const signatureStr = `${this.config.customerId}^${this.config.secretKey}^${data['x_ref_payco']}^${data['x_transaction_id']}^${data['x_amount']}^${data['x_currency_code']}`;
    const computed = createHash('sha256').update(signatureStr).digest('hex');
    const isValid = computed === data['x_signature'];

    const statusMap: Record<string, string> = { '1': 'APPROVED', '2': 'DECLINED', '3': 'PENDING', '4': 'ERROR', '6': 'VOIDED', '7': 'PENDING' };

    return {
      isValid,
      transactionId: data['x_ref_payco'],
      reference: data['x_id_invoice'] ?? data['x_transaction_id'],
      status: statusMap[data['x_cod_transaction_state']] ?? 'PENDING',
      amountInCents: Math.round(parseFloat(data['x_amount'] ?? '0') * 100),
    };
  }
}
