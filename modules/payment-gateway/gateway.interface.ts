/**
 * Payment Gateway Adapter Interface.
 * All payment providers implement this contract.
 * The system uses the Strategy pattern: the admin configures which gateway is active.
 */

export interface CheckoutRequest {
  reference: string;
  amountInCents: number;
  currency: string;
  customerEmail: string;
  customerName?: string;
  customerPhone?: string;
  customerDocId?: string;
  description?: string;
  redirectUrl?: string;
  metadata?: Record<string, unknown>;
}

export interface CheckoutResponse {
  /** Provider-specific checkout URL or widget data */
  checkoutUrl?: string;
  /** Data the frontend needs to render the widget */
  widgetData?: Record<string, unknown>;
  /** Unique reference used for this transaction */
  reference: string;
  /** Provider name */
  provider: string;
}

export interface TransactionStatus {
  id: string;
  reference: string;
  status: 'PENDING' | 'APPROVED' | 'DECLINED' | 'VOIDED' | 'ERROR' | 'EXPIRED';
  amountInCents: number;
  currency: string;
  paymentMethod?: string;
  providerTransactionId?: string;
  statusMessage?: string;
}

export interface WebhookValidationResult {
  isValid: boolean;
  transactionId?: string;
  reference?: string;
  status?: string;
  amountInCents?: number;
}

export interface PaymentGatewayAdapter {
  readonly providerName: string;

  /** Generates checkout data/URL for the frontend. */
  createCheckout(request: CheckoutRequest): Promise<CheckoutResponse>;

  /** Checks the current status of a transaction. */
  getTransactionStatus(transactionIdOrReference: string): Promise<TransactionStatus>;

  /** Validates webhook/event signature and extracts transaction info. */
  validateWebhook(headers: Record<string, string>, body: unknown): Promise<WebhookValidationResult>;
}
