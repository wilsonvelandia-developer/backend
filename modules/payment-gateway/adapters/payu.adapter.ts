/**
 * PayU Latam Adapter.
 * Supports: PSE, tarjetas, Efecty, Baloto, Banco de Bogotá.
 * Multi-country: Colombia, México, Perú, Ecuador, Argentina, Chile, Panamá.
 * Uses PayU WebCheckout (redirect flow).
 *
 * @see https://developers.payulatam.com/
 */
import { createHash } from 'crypto';
import type { PaymentGatewayAdapter, CheckoutRequest, CheckoutResponse, TransactionStatus, WebhookValidationResult } from '../gateway.interface.js';

export interface PayUConfig {
  merchantId: string;
  accountId: string;
  apiKey: string;
  apiLogin: string;
  isSandbox: boolean;
}

export class PayUAdapter implements PaymentGatewayAdapter {
  readonly providerName = 'payu';
  private readonly checkoutUrl: string;
  private readonly apiUrl: string;

  constructor(private readonly config: PayUConfig) {
    this.checkoutUrl = config.isSandbox
      ? 'https://sandbox.checkout.payulatam.com/ppp-web-gateway-payu'
      : 'https://checkout.payulatam.com/ppp-web-gateway-payu';
    this.apiUrl = config.isSandbox
      ? 'https://sandbox.api.payulatam.com/reports-api/4.0/service.cgi'
      : 'https://api.payulatam.com/reports-api/4.0/service.cgi';
  }

  async createCheckout(request: CheckoutRequest): Promise<CheckoutResponse> {
    const amount = (request.amountInCents / 100).toFixed(2);
    // PayU signature: MD5(apiKey~merchantId~reference~amount~currency)
    const signatureStr = `${this.config.apiKey}~${this.config.merchantId}~${request.reference}~${amount}~${request.currency}`;
    const signature = createHash('md5').update(signatureStr).digest('hex');

    const formData = {
      merchantId: this.config.merchantId,
      accountId: this.config.accountId,
      description: request.description ?? 'Pago OlimpicApp',
      referenceCode: request.reference,
      amount,
      currency: request.currency,
      signature,
      buyerEmail: request.customerEmail,
      buyerFullName: request.customerName ?? '',
      responseUrl: request.redirectUrl ?? '',
      confirmationUrl: request.metadata?.['webhookUrl'] as string ?? '',
      test: this.config.isSandbox ? '1' : '0',
    };

    // PayU uses form POST to their checkout page
    const params = new URLSearchParams(formData as Record<string, string>);

    return {
      widgetData: formData,
      checkoutUrl: `${this.checkoutUrl}?${params.toString()}`,
      reference: request.reference,
      provider: this.providerName,
    };
  }

  async getTransactionStatus(reference: string): Promise<TransactionStatus> {
    const response = await fetch(this.apiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        test: this.config.isSandbox,
        language: 'es',
        command: 'ORDER_DETAIL_BY_REFERENCE_CODE',
        merchant: { apiLogin: this.config.apiLogin, apiKey: this.config.apiKey },
        details: { referenceCode: reference },
      }),
    });
    const result = await response.json() as { result: { payload: Array<{ id: number; referenceCode: string; status: string; additionalValues: { TX_VALUE: { value: number; currency: string } }; transactions: Array<{ id: string; paymentMethod: string; transactionResponse: { state: string; responseMessage: string } }> }> } };
    const order = result.result?.payload?.[0];
    if (!order) return { id: '', reference, status: 'PENDING', amountInCents: 0, currency: 'COP' };

    const tx = order.transactions?.[0];
    const statusMap: Record<string, TransactionStatus['status']> = {
      APPROVED: 'APPROVED', DECLINED: 'DECLINED', PENDING: 'PENDING',
      ERROR: 'ERROR', EXPIRED: 'EXPIRED', VOIDED: 'VOIDED',
    };

    return {
      id: String(order.id),
      reference: order.referenceCode,
      status: statusMap[tx?.transactionResponse?.state ?? ''] ?? 'PENDING',
      amountInCents: Math.round((order.additionalValues?.TX_VALUE?.value ?? 0) * 100),
      currency: order.additionalValues?.TX_VALUE?.currency ?? 'COP',
      paymentMethod: tx?.paymentMethod,
      providerTransactionId: tx?.id,
      statusMessage: tx?.transactionResponse?.responseMessage,
    };
  }

  async validateWebhook(_headers: Record<string, string>, body: unknown): Promise<WebhookValidationResult> {
    const data = body as Record<string, string>;
    if (!data?.['reference_sale']) return { isValid: false };

    // PayU confirmation signature: MD5(apiKey~merchantId~reference~amount~currency~state)
    const signatureStr = `${this.config.apiKey}~${data['merchant_id']}~${data['reference_sale']}~${data['value']}~${data['currency']}~${data['state_pol']}`;
    const computed = createHash('md5').update(signatureStr).digest('hex');
    const isValid = computed === data['sign'];

    const stateMap: Record<string, string> = { '4': 'APPROVED', '6': 'DECLINED', '7': 'PENDING', '5': 'EXPIRED', '104': 'ERROR' };

    return {
      isValid,
      transactionId: data['transaction_id'],
      reference: data['reference_sale'],
      status: stateMap[data['state_pol']] ?? 'PENDING',
      amountInCents: Math.round(parseFloat(data['value'] ?? '0') * 100),
    };
  }
}
